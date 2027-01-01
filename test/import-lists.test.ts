import { describe, expect, test } from 'vitest'
import { runImport } from '../src/cli/import.ts'
import { EXIT } from '../src/cli/problems.ts'
import { aCompany, aTrueJob, aTrueRun, steadyRuns, type TrueRun } from './github/company.ts'
import { isAboutJobs, NOW, SHOP } from './truth.ts'
import { aWorld, contentOf, type TestOptions, type TestWorld } from './world.ts'

// GitHub sometimes counts runs that it does not show. An import saves how many, and the next one lists this time once
// more. If many are missing, it does not note the time as read at all, because then its days would look like quiet ones.

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** 500 runs, one every two hours, the last one an hour ago. */
const company = aCompany(steadyRuns(SHOP, NOW - 999 * HOUR, NOW, 2 * HOUR))
const all = company.runs.map(({ id }) => id)
const world = (options: Partial<TestOptions> = {}) => aWorld(company, { now: NOW, ...options })
const without = (runs: readonly number[]): Partial<TestOptions> => {
  const hidden = new Set<unknown>(runs)
  return { hides: ({ id }) => hidden.has(id) }
}
const saved = (archive: string) => contentOf(archive).get(SHOP) ?? { runs: [], jobs: [], reads: [] }
const idsIn = (archive: string) => saved(archive).runs.map(({ id }) => id)

describe('1.7: GitHub does not show five of 500 runs', () => {
  // 40 days old, and the last 32 days are listed at every import
  const hidden = all.slice(10, 15)
  const first = async () => {
    const one = world(without(hidden))
    return { one, exit: await runImport(one, ['acme/shop'], {}) }
  }
  /** From when on an import has asked for lists. */
  const listed = ({ requests }: TestWorld) => [
    ...new Set(requests.flatMap(({ url }) => url.searchParams.get('created')?.split('..').slice(0, 1) ?? [])),
  ]

  test('that is usual, so nothing is said, but it is saved how many are missing', async () => {
    const { one, exit } = await first()
    expect([exit, one.printed.err]).toEqual([EXIT.done, ''])
    expect(one.printed.out).not.toContain('GitHub counts')
    expect(idsIn(one.archive)).toEqual(all.filter((id) => !hidden.includes(id)))
    const { reads } = saved(one.archive)
    expect(reads.map((read) => read.hidden)).toEqual(reads.map(() => 5))
    expect([reads[0]?.from, reads.at(-1)?.to]).toEqual(['2025-11-25T00:00:00Z', '2026-12-30T14:00:00Z'])
  })
  test('the next import lists their time once more, and can find them', async () => {
    const { one } = await first()
    const next = world({ like: one, now: NOW + HOUR })
    expect(await runImport(next, ['acme/shop'], {})).toBe(EXIT.done)
    expect(idsIn(one.archive)).toEqual(all)
    expect(next.requests.filter(isAboutJobs)).toHaveLength(5)
  })
  test('if they are still missing half a day later, it is the last time', async () => {
    const { one } = await first()
    const others = []
    for (const hours of [1, 12, 13]) {
      const next = world({ like: one, now: NOW + hours * HOUR, ...without(hidden) })
      expect(await runImport(next, ['acme/shop'], {})).toBe(EXIT.done)
      others.push(listed(next))
    }
    // the second one came too soon after the first, so the third lists all 400 days again
    expect(others).toEqual([['2025-11-24T23:00:00Z'], ['2025-11-25T23:00:00Z'], ['2026-11-28T13:00:00Z']])
  })
})

test('1.7: a repeated attempt that GitHub hides when its run is looked at for the last time is found by the next import', async () => {
  const [created, again] = [NOW - 3 * DAY, NOW + 27 * DAY]
  const attempts = [created, again].map((started, i) => ({ started, jobs: [aTrueJob({ id: i + 1, ready: started })] }))
  const team = aCompany([...company.runs, aTrueRun({ created, attempts })])
  const jobsAfter = async (days: number, options: Partial<TestOptions> = {}) => {
    const next = aWorld(team, { now: NOW + days * DAY, like: first, ...options })
    expect(await runImport(next, ['acme/shop'], {})).toBe(EXIT.done)
    return saved(first.archive).jobs.filter((job) => job.run_id === 900_001).length
  }
  const first = aWorld(team, { now: NOW })
  expect(await runImport(first, ['acme/shop'], {})).toBe(EXIT.done)
  expect(await jobsAfter(30, without([900_001]))).toBe(1)
  expect(await jobsAfter(31)).toBe(2)
})

describe('1.7: GitHub does not show many of a few runs', () => {
  const few = aCompany(steadyRuns(SHOP, NOW - 22 * DAY, NOW, DAY))
  const ids = few.runs.map(({ id }) => id)
  const importOf = async (options: Partial<TestOptions>) => {
    const one = aWorld(few, { now: NOW, ...options })
    return { one, exit: await runImport(one, ['acme/shop'], {}), ...one.printed }
  }
  test('ten of 22: it is said, but it is no error', async () => {
    const { one, exit, out, err } = await importOf(without(ids.slice(0, 10)))
    expect([exit, err, idsIn(one.archive).length]).toEqual([EXIT.done, '', 12])
    expect(out).toContain(
      '\nGitHub counts 22 runs of acme/shop, but showed only 12 of them. Reports leave out the days on which too many ' +
        'are missing.\n',
    )
    const next = await importOf({ like: one, now: NOW + HOUR })
    expect([next.exit, idsIn(one.archive).length]).toEqual([EXIT.done, 22])
    expect(next.out).not.toContain('GitHub counts')
  })
  test('all of ten: it does not say that there are none', async () => {
    const one = aWorld(aCompany(few.runs.slice(-10)), { now: NOW, ...without(ids) })
    expect(await runImport(one, ['acme/shop'], {})).toBe(EXIT.done)
    expect(one.printed.out).toBe(
      'acme/shop: GitHub shows no runs in this time\n' +
        'GitHub counts 10 runs of acme/shop, but showed none. Reports leave out the days on which too many are missing.\n',
    )
  })
})

describe('1.7: GitHub shows only the newest 100 of 500 runs', () => {
  const first = async () => {
    const one = world(without(all.slice(0, 400)))
    return { one, exit: await runImport(one, ['acme/shop'], {}) }
  }
  test('they are saved, the import says it once, and nothing is noted as read', async () => {
    const { one, exit } = await first()
    expect(exit).toBe(EXIT.failed)
    expect(one.printed.err).toBe(
      'GitHub counts 500 runs of acme/shop, but showed only 100 of them. The next import reads the list again.\n',
    )
    expect(idsIn(one.archive)).toEqual(all.slice(400))
    expect(saved(one.archive).reads).toEqual([])
  })
  test('the next import reads the rest, and only the rest', async () => {
    const { one } = await first()
    const next = world({ like: one })
    expect(await runImport(next, ['acme/shop'], {})).toBe(EXIT.done)
    expect(next.printed.err).toBe('')
    expect(idsIn(one.archive)).toEqual(all)
    expect(next.requests.filter(isAboutJobs)).toHaveLength(400)
  })
})

test('1.7: of a list that is read in parts, only the days of the part with missing runs are not noted', async () => {
  const many = aCompany(steadyRuns(SHOP, NOW - 50 * DAY, NOW, 36 * MINUTE))
  const hidden = many.runs.filter(({ created }) => created < NOW - 45 * DAY).map(({ id }) => id)
  expect([many.runs.length, hidden.length]).toEqual([2000, 200])
  const one = aWorld(many, { now: NOW, ...without(hidden) })
  expect(await runImport(one, ['acme/shop'], {})).toBe(EXIT.failed)
  expect(one.printed.err.match(/GitHub counts .*/g)).toEqual([
    expect.stringContaining('GitHub counts 2,000 runs of acme/shop, but showed only 1,800 of them.'),
  ])
  const { reads } = saved(one.archive)
  const isRead = ({ created }: TrueRun) =>
    reads.some(({ from, to }) => Date.parse(from) <= created && created < Date.parse(to))
  const read = many.runs.filter(isRead).map(({ id }) => id)
  expect(read.filter((id) => hidden.includes(id))).toEqual([])
  expect(read.length).toBeGreaterThan(900)
  expect(read.at(-1)).toBe(many.runs.at(-1)?.id)
})
