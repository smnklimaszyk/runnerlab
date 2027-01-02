import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { EXIT } from '../src/cli/problems.ts'
import { SHOP } from './truth.ts'
import { contentOf } from './world.ts'

// The whole program in a process of its own, whose output nobody reads: `runnerlab … | head`, or a logger that crashed.

const PROGRAM = path.join(import.meta.dirname, '../src/cli/runnerlab.ts')
const PRELOAD = path.join(import.meta.dirname, 'github/preload.ts')
type Output = 'stdout' | 'stderr'

/** Runs the program. `closed`: the outputs whose reader has gone before the first line. */
async function run(root: string, args: string[], ...closed: Output[]) {
  const child = spawn(process.execPath, ['--import', PRELOAD, PROGRAM, ...args], {
    cwd: path.join(root, 'work'),
    env: {
      PATH: process.env['PATH'],
      HOME: root,
      RUNNERLAB_ARCHIVE: path.join(root, 'archive'),
      GH_TOKEN: 'invented',
      // Node tells only between two requests that nobody reads
      TEST_SLOW: 'yes',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const printed = { stdout: '', stderr: '' }
  for (const name of ['stdout', 'stderr'] as const) {
    if (closed.includes(name)) child[name].destroy()
    else child[name].on('data', (data: Buffer) => (printed[name] += data.toString()))
  }
  const exit = await new Promise<number | null>((resolve) => child.once('close', resolve))
  return { exit, ...printed }
}
/** Whether an import of the last minute has come to its end. */
const isComplete = (root: string) => {
  const { reads = [] } = contentOf(path.join(root, 'archive')).get(SHOP) ?? {}
  return Date.now() - Date.parse(reads.at(-1)?.to ?? '') < 60_000
}

test('an import without its readers goes on and ends as always, a report has nothing left to do', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'runnerlab-pipe-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  const folder = path.join(root, 'work')
  mkdirSync(folder)

  expect(await run(root, ['import', 'acme/shop', 'acme/none'], 'stdout', 'stderr')).toMatchObject({ exit: EXIT.failed })
  expect(isComplete(root)).toBe(true)
  rmSync(path.join(root, 'archive'), { recursive: true })
  expect(await run(root, ['import', 'acme/shop'], 'stdout')).toMatchObject({ exit: EXIT.done, stderr: '' })
  expect(isComplete(root)).toBe(true)

  // nothing is saved of the second one, so a report also prints a problem
  const entries = ['acme/shop', 'acme/none'].map((name) => `  - name: ${name}\n    doneWhen: [build]\n`)
  writeFileSync(path.join(folder, 'runnerlab.yml'), `version: 1\nrepositories:\n${entries.join('')}`)
  const first = await run(root, ['report'], 'stdout')
  expect([first.exit, first.stderr.includes('acme/none')]).toEqual([EXIT.done, true])
  const second = await run(root, ['report'], 'stderr')
  expect([second.exit, second.stdout.includes('acme/shop')]).toEqual([EXIT.done, true])
}, 60_000)
