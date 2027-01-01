import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { availableParallelism, tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import type { StoredRead } from '../src/core/contract.ts'
import { valueAt } from '../src/core/evidence/values.ts'
import { randomFrom } from './github/company.ts'
import { contentOf } from './world.ts'

// An import can end at any moment: the computer is switched off, the system kills it. Then nothing that was saved may be
// lost or broken, and the next import must come to the same archive as one that nobody disturbed. It must not have to
// begin anew either, so an import saves what it has read while it runs.

const KILLS = 200
const AT_ONCE = Math.min(10, availableParallelism())
let root = ''
beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), 'runnerlab-kill-'))
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

/** Runs an import. `kill`: so many ms after its beginning it is killed. Returns how long it ran, or null if it was killed. */
function importInto(name: string, kill: number | null): Promise<number | null> {
  const folder = path.join(root, name)
  mkdirSync(folder, { recursive: true })
  const child = spawn(
    process.execPath,
    [path.join(import.meta.dirname, 'github/child.ts'), path.join(folder, 'archive'), folder],
    {
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )
  let errors = ''
  child.stderr.on('data', (data: Buffer) => (errors += data.toString()))
  let begin = 0
  child.stdout.once('data', () => {
    begin = performance.now()
    if (kill !== null) setTimeout(() => child.kill('SIGKILL'), kill)
  })
  return new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('close', (code, signal) => {
      // Node itself can crash too. For the archive that is the same as being killed.
      if (signal !== null) resolve(null)
      else if (code === 0) resolve(performance.now() - begin)
      else reject(new Error(`exit code ${code}\n${errors}`))
    })
  })
}

/** Everything that an archive says, without the times at which it was read. */
function stateOf(name: string) {
  const content = contentOf(path.join(root, name, 'archive'))
  return [...content].map(([id, { runs, jobs, reads, damaged }]) => ({ id, runs, jobs, damaged, read: covered(reads) }))
}
function covered(reads: readonly StoredRead[]): string[][] {
  const joined: string[][] = []
  for (const { from, to } of reads.toSorted((a, b) => (a.from < b.from ? -1 : 1))) {
    const last = joined.at(-1)
    if (last?.[1] !== undefined && from <= last[1]) last[1] = to > last[1] ? to : last[1]
    else joined.push([from, to])
  }
  return joined
}

test(`killed at ${KILLS} random moments, the archive equals an undisturbed import`, { timeout: 900_000 }, async () => {
  const calm = await Promise.all(Array.from({ length: AT_ONCE }, (_, i) => importInto(`calm ${i}`, null)))
  const times = calm.filter((time) => time !== null)
  const expected = JSON.stringify(stateOf('calm 0'))
  expect(stateOf('calm 0').map(({ runs, damaged, read }) => [runs.length > 40, damaged, read.length])).toEqual([
    [true, [], 1],
    [true, [], 1],
  ])

  const random = randomFrom(2026)
  let killed = 0
  let begun = 0
  const wrong: string[] = []
  /** How many runs the archives had directly after a kill. */
  const amounts = new Set<number>()
  const worker = async () => {
    while (killed < KILLS) {
      const name = `round ${begun++}`
      const moment = random() * valueAt(times.slice(-AT_ONCE), 50)
      const time = await importInto(name, moment)
      if (time === null) {
        killed++
        amounts.add(stateOf(name).reduce((sum, { runs }) => sum + runs.length, 0))
        // every second one is killed again while it goes on
        if (random() < 0.5) await importInto(name, random() * moment)
        while ((await importInto(name, null)) === null);
      } else times.push(time) // it had ended before, so it was not disturbed
      if (JSON.stringify(stateOf(name)) !== expected) wrong.push(`${name}, killed after ${Math.round(moment)} ms`)
      rmSync(path.join(root, name), { recursive: true, force: true })
    }
  }
  await Promise.all(Array.from({ length: AT_ONCE }, worker))
  expect(wrong).toEqual([])
  // saved only at the end and after the newest 35 days there would be at most 7
  expect(amounts.size).toBeGreaterThan(10)
})
