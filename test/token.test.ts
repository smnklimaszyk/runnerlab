import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, test } from 'vitest'
import { EXIT } from '../src/cli/problems.ts'
import { textsIn } from './world.ts'

// The whole program in a process of its own, with a token. Afterwards everything that it printed and wrote is searched.

const PROGRAM = path.join(import.meta.dirname, '../src/cli/runnerlab.ts')
const PRELOAD = path.join(import.meta.dirname, 'github/preload.ts')
const TOKEN = 'github_pat_11AQZXSWE0u7Tq3mVbK9pL_xY2rNcD4sFgH5jWe6RtZ8iUoP1aSdFgHjKlQwErTyUiOp'
const PART = 8

const roots: string[] = []
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true })
})

interface Case {
  args?: string[]
  token?: string
  fault?: string
  /** Presses Ctrl+C when this is printed. */
  stopAt?: RegExp
  like?: string
}

async function run({ args = ['import', 'acme/shop'], token = TOKEN, fault = '', stopAt, like }: Case) {
  const root = like ?? mkdtempSync(path.join(tmpdir(), 'runnerlab-token-'))
  roots.push(root)
  const folder = path.join(root, 'work')
  mkdirSync(folder, { recursive: true })
  const child = spawn(process.execPath, ['--import', PRELOAD, PROGRAM, ...args], {
    cwd: folder,
    env: {
      PATH: process.env['PATH'],
      HOME: root,
      RUNNERLAB_ARCHIVE: path.join(root, 'archive'),
      GH_TOKEN: token,
      TEST_FAULT: fault,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let printed = ''
  let stopped = false
  const add = (data: Buffer) => {
    printed += data.toString()
    if (stopAt?.test(printed) && !stopped) {
      stopped = true
      child.kill('SIGINT')
    }
  }
  child.stdout.on('data', add)
  child.stderr.on('data', add)
  const exit = await new Promise<number | null>((resolve) => child.once('close', resolve))
  const files = textsIn(root)
  return { exit, printed, files, root }
}

/** The places in which a part of the token is. */
function found({ printed, files }: { printed: string; files: { file: string; text: string }[] }): string[] {
  const parts = Array.from({ length: TOKEN.length - PART + 1 }, (_, i) => TOKEN.slice(i, i + PART))
  const texts = [{ file: 'output', text: printed }, ...files]
  return texts
    .filter(({ file, text }) => parts.some((part) => `${file}\n${text}`.includes(part)))
    .map(({ file }) => file)
}

describe.concurrent('the token appears nowhere', () => {
  test('the search finds a token that is there', () => {
    expect(found({ printed: `x${TOKEN.slice(10, 18)}x`, files: [{ file: 'a', text: 'b' }] })).toEqual(['output'])
  })
  test('a good import, and a report after it', async () => {
    const first = await run({})
    expect([first.exit, found(first)]).toEqual([EXIT.done, []])
    expect(first.files.length).toBeGreaterThan(2)
    const second = await run({ args: ['report', '--all'], like: first.root })
    expect([second.exit, found(second)]).toEqual([EXIT.done, []])
    expect(second.printed).toContain('acme/shop')
  })
  test.each([
    ['refused', /does not accept this token/],
    ['forbidden', /Actions/],
  ])('GitHub says no: %s', async (fault, message) => {
    const result = await run({ fault })
    expect([result.exit, found(result)]).toEqual([EXIT.failed, []])
    expect(result.printed).toMatch(message)
  })
  test('no network, and then Ctrl+C', async () => {
    const result = await run({ fault: 'no network', stopAt: /requests, one for every run/ })
    expect([result.exit, found(result)]).toEqual([EXIT.stopped, []])
    expect(result.printed).toContain('Stopped. What was read is saved.')
  })
  test('a crash', async () => {
    const result = await run({ fault: 'crash' })
    expect([result.exit, found(result)]).toEqual([EXIT.failed, []])
    expect(result.printed).toMatch(/cannot send .*Bearer \*\*\*.*This is a mistake in Runner Lab/s)
  })
  test.each(['', 'refused', 'no network', 'crash'])('a token with a line break, and the fault "%s"', async (fault) => {
    const result = await run({ fault, token: `${TOKEN.slice(0, 40)}\n${TOKEN.slice(40)}` })
    expect([result.exit, found(result)]).toEqual([EXIT.usage, []])
    expect(result.printed).toMatch(/GH_TOKEN cannot be a token\. It contains a line break\./)
  })
})
