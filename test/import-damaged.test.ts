import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'
import { describe, expect, test } from 'vitest'
import { save } from '../src/archive/archive.ts'
import { runImport } from '../src/cli/import.ts'
import { EXIT } from '../src/cli/problems.ts'
import { diskError, onEvery } from './disk.ts'
import { aCompany, steadyRuns } from './github/company.ts'
import type { Request } from './github/server.ts'
import { aJob, aRead, aRun } from './rows.ts'
import { API, company, isAboutJobs, NOW, savedOf, SHOP, truthOf } from './truth.ts'
import { aWorld, contentOf, type TestOptions, type TestWorld } from './world.ts'

const HOUR = 3_600_000
const MINUTE = 60_000
const DAY = 24 * HOUR

const folderOf = (world: Pick<TestWorld, 'archive'>, repository: number, month: string) =>
  path.join(world.archive, 'v1/github/github.com', String(repository), month)
/** Breaks the largest file of a month and returns its path. */
function breakOne(folder: string): string {
  const files = readdirSync(folder).map((name) => path.join(folder, name))
  const largest = files.toSorted((a, b) => statSync(b).size - statSync(a).size)[0] ?? ''
  writeFileSync(largest, 'broken')
  return largest
}
/** An archive that has everything until now, with one broken file in each of these months. */
async function broken(...months: string[]) {
  const first = aWorld(company, { now: NOW })
  await runImport(first, ['acme/api'], {})
  return { first, files: months.map((month) => breakOne(folderOf(first, API, month))) }
}
const LATER = NOW + 5 * HOUR
const next = (like: TestWorld, options: Partial<TestOptions> = {}) => aWorld(company, { now: LATER, like, ...options })

const FOUND = (file: string) => `Damaged:\n  ${file}\n`
const NOW_READ = 'Its runs are read again now, as far as GitHub still has them.\n'
const ASIDE = (file: string) =>
  'The runs of the damaged file are read again, as far as GitHub still has them. It is now called ' +
  `${path.basename(file)}.damaged and is not used any more.\n`
const NEEDED = 'Do not delete the damaged file before an import has read its runs again.\n'

describe('a damaged file whose runs are read again', () => {
  test('is told once and put aside', async () => {
    const { first, files } = await broken('2026-11')
    const [file = ''] = files
    const second = next(first)
    expect(await runImport(second, ['acme/api'], {})).toBe(EXIT.done)
    expect(second.printed.err).toBe(FOUND(file) + NOW_READ + ASIDE(file))
    expect(savedOf(second, API)).toEqual(truthOf(API, LATER))
    expect(contentOf(second.archive).get(API)?.damaged).toEqual([])
    expect([existsSync(file), readFileSync(`${file}.damaged`, 'utf8')]).toEqual([false, 'broken'])
    const third = next(first)
    expect(await runImport(third, ['acme/api'], {})).toBe(EXIT.done)
    expect(third.printed.err).toBe('')
  })
  test('also if the disk cannot read it any more', async () => {
    const { first, files } = await broken('2026-11')
    const [file = ''] = files
    onEvery('readFileSync', (name) => {
      if (name === file) throw diskError('EIO')
    })
    const second = next(first)
    expect(await runImport(second, ['acme/api'], {})).toBe(EXIT.done)
    expect(second.printed.err).toBe(FOUND(file) + NOW_READ + ASIDE(file))
    expect(savedOf(second, API)).toEqual(truthOf(API, LATER))
  })
  test('also if it is so old that GitHub has none of them', async () => {
    const world = aWorld(company, { now: NOW })
    const [run, job] = [aRun({ created_at: '2025-06-07T09:00:00Z' }), aJob({})]
    const read = aRead({ from: '2025-06-07T00:00:00Z', to: '2025-06-08T00:00:00Z', at: '2025-06-09T00:00:00Z' })
    save(
      world.archive,
      { provider: 'github', host: 'github.com', repository: API },
      [{ run, jobs: [job] }],
      [read],
      '0.1.0',
    )
    const file = breakOne(folderOf(world, API, '2025-06'))
    expect(await runImport(world, ['acme/api'], {})).toBe(EXIT.done)
    expect(world.printed.err).toBe(FOUND(file) + NOW_READ + ASIDE(file))
  })
  test('may have had the runs that GitHub has deleted since, so nobody says that they are lost', async () => {
    const [november, end] = [Date.UTC(2026, 10, 1), Date.UTC(2026, 10, 12)]
    const busy = aCompany(steadyRuns(SHOP, november - 10 * DAY, end, 2 * HOUR))
    const importOf = async (now: number, like?: TestWorld) => {
      const world = aWorld(busy, { now, retentionDays: 7, ...(like && { like }) })
      expect(await runImport(world, ['acme/shop'], {})).toBe(EXIT.done)
      return world
    }
    // the first one before the month of the file: what was deleted before it is never told
    const first = await importOf(november - 4 * DAY)
    for (const days of [2, 8]) expect((await importOf(november + days * DAY, first)).printed.err).toBe('')
    const file = breakOne(folderOf(first, SHOP, '2026-11'))
    expect((await importOf(end, first)).printed.err).toBe(FOUND(file) + NOW_READ + ASIDE(file))
  })
  test('is not put aside if the same runs have made the same file again, and that one is whole', async () => {
    // more than 200 runs of one day: the first file has only runs, and its name comes from its content
    const busy = aCompany(steadyRuns(SHOP, NOW - 10 * HOUR, NOW, MINUTE))
    const first = aWorld(busy, { now: NOW, perRequest: 10 })
    await runImport(first, ['acme/shop'], {})
    const folder = folderOf(first, SHOP, '2026-12')
    const file = path.join(folder, readdirSync(folder).find((name) => hasOnlyRuns(path.join(folder, name))) ?? '')
    const whole = readFileSync(file)
    writeFileSync(file, 'broken')
    const second = aWorld(busy, { now: NOW + HOUR, perRequest: 10, like: first })
    expect(await runImport(second, ['acme/shop'], {})).toBe(EXIT.done)
    expect(readFileSync(file)).toEqual(whole)
    expect(readdirSync(folder).filter((name) => name.endsWith('.damaged'))).toEqual([])
    expect(savedOf(second, SHOP).runs.size).toBe(600)
    expect(second.printed.err).toBe(
      `${FOUND(file)}${NOW_READ}The runs of the damaged file are read again, as far as GitHub still has them.\n`,
    )
  })
})

/** Whether a file has no line that something was read. */
const hasOnlyRuns = (file: string) => !gunzipSync(readFileSync(file)).toString().includes('{"read":')

describe('a damaged file whose runs are not all read again is still needed', () => {
  const runOf = (month: string) =>
    company.runs.find(
      (run) =>
        run.repository === API &&
        new Date(run.created).toISOString().startsWith(month) &&
        run.workflow.path.endsWith('ci.yml'),
    )

  test('--from begins behind its month', async () => {
    const { first, files } = await broken('2026-11')
    const [file = ''] = files
    const second = next(first)
    expect(await runImport(second, ['acme/api'], { from: '2026-12-10' })).toBe(EXIT.done)
    expect(second.printed.err).toBe(FOUND(file) + NEEDED)
    expect(existsSync(file)).toBe(true)
  })
  test('that an earlier import has read its month does not count', async () => {
    // more than 200 runs on the first day: one file has only runs, and the others say that every day was read
    const start = Date.UTC(2026, 10, 1, 8)
    const busy = aCompany(steadyRuns(SHOP, start, start + 5 * HOUR, MINUTE))
    const first = aWorld(busy, { now: NOW, perRequest: 10 })
    await runImport(first, ['acme/shop'], {})
    const folder = folderOf(first, SHOP, '2026-11')
    const file = path.join(folder, readdirSync(folder).find((name) => hasOnlyRuns(path.join(folder, name))) ?? '')
    writeFileSync(file, 'broken')
    const second = aWorld(busy, { now: LATER, like: first })
    expect(await runImport(second, ['acme/shop'], { from: '2026-12-10' })).toBe(EXIT.done)
    expect(second.printed.err).toBe(FOUND(file) + NEEDED)
    expect(existsSync(file)).toBe(true)
    const third = aWorld(busy, { now: LATER, like: first })
    expect(await runImport(third, ['acme/shop'], {})).toBe(EXIT.done)
    expect(savedOf(third, SHOP).runs.size).toBe(300)
  })
  test('but not because of a single run whose jobs GitHub does not show: its row says that they are missing', async () => {
    const { first, files } = await broken('2026-11')
    const [file = ''] = files
    const id = runOf('2026-11')?.id
    const second = next(first, {
      fault: ({ url }) => (url.pathname.includes(`/${id}/`) ? new Response('', { status: 500 }) : undefined),
    })
    expect(await runImport(second, ['acme/api'], {})).toBe(EXIT.failed)
    expect(second.printed.err).toMatch(/ the jobs of 1 run\. /)
    expect(second.printed.err.endsWith(ASIDE(file))).toBe(true)
    expect([existsSync(file), savedOf(second, API).runs.get(id ?? 0)?.jobs]).toEqual([false, null])
    const third = next(first)
    expect(await runImport(third, ['acme/api'], {})).toBe(EXIT.done)
    expect([third.printed.err, savedOf(third, API)]).toEqual(['', truthOf(API, LATER)])
  })
  test.each([
    ['its list', (request: Request) => !isAboutJobs(request)],
    ['its runs', isAboutJobs],
  ])('Ctrl+C while it reads %s', async (_, isNow) => {
    const { first, files } = await broken('2026-11')
    const [file = ''] = files
    const second: TestWorld = next(first, {
      fault: (request, count) => {
        if (count < 3 || !isNow(request)) return undefined
        second.stop()
        return new Error('aborted')
      },
    })
    await runImport(second, ['acme/api'], {}).catch(() => {})
    expect(second.printed.err).toContain(FOUND(file) + NOW_READ)
    expect(second.printed.err).toContain(NEEDED)
    expect(existsSync(file)).toBe(true)
  })
  test('of two files one is finished', async () => {
    const { first, files } = await broken('2026-10', '2026-11')
    const [october = '', november = ''] = files
    const second = next(first)
    await runImport(second, ['acme/api'], { from: '2026-11-01' })
    expect(second.printed.err).toBe(FOUND(october) + FOUND(november) + NOW_READ + ASIDE(november) + NEEDED)
  })
  test('two files', async () => {
    const { first, files } = await broken('2026-10', '2026-11')
    const second = next(first)
    await runImport(second, ['acme/api'], { from: '2026-12-10' })
    expect(second.printed.err).toBe(
      `${files.map(FOUND).join('')}Do not delete the damaged files before an import has read their runs again.\n`,
    )
  })
})
