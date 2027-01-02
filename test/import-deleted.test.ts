import { describe, expect, test } from 'vitest'
import { runImport } from '../src/cli/import.ts'
import { EXIT } from '../src/cli/problems.ts'
import { aCompany, aTrueJob, aTrueRun, steadyRuns } from './github/company.ts'
import type { Request } from './github/server.ts'
import { API, isAboutJobs, NOW, savedOf, SHOP } from './truth.ts'
import { aWorld, contentOf, type TestOptions, type TestWorld } from './world.ts'

const HOUR = 3_600_000
const DAY = 24 * HOUR

/** One run every two hours, from 5 days before NOW until 40 days after it. */
const company = aCompany(steadyRuns(SHOP, NOW - 5 * DAY + HOUR, NOW + 40 * DAY, 2 * HOUR))
/** GitHub deletes its runs after 5 days. */
const world = (now: number, options: Partial<TestOptions> = {}) =>
  aWorld(company, { now, retentionDays: 5, ...options })
const run = (one: TestWorld, options = {}) => runImport(one, ['acme/shop'], options)

/** Between two imports with 30 days between them GitHub deletes the runs of 25 days. */
const LOST =
  'At least 300 runs of acme/shop were deleted on GitHub before this import could save them. GitHub deletes old runs, so ' +
  'import often, best every day. If one of your workflows deletes runs, let it keep them for at least a week.\n'

describe('runs that GitHub deleted between two imports', () => {
  const later = async (options: Partial<TestOptions> = {}) => {
    const first = world(NOW)
    expect(await run(first)).toBe(EXIT.done)
    return world(NOW + 30 * DAY, { like: first, ...options })
  }
  test('are counted, before anything else is read', async () => {
    let told = ''
    const second = await later({
      fault: (request) => {
        if (isAboutJobs(request)) told ||= second.printed.err
        return undefined
      },
    })
    expect(await run(second)).toBe(EXIT.lost)
    expect([told, second.printed.err]).toEqual([LOST, LOST])
  })
  test.each([
    ['', () => []],
    // GitHub still has the first one after the gap, and never shows its jobs
    [', also if a run beside them has no jobs', () => company.runs.filter(({ created }) => created > NOW + 25 * DAY)],
  ])('are told once%s', async (_, refused) => {
    const [bad] = refused()
    const fault = ({ url }: Request) =>
      bad && url.pathname.includes(`/${bad.id}/`) ? new Response('', { status: 502 }) : undefined
    const second = await later({ fault })
    await run(second)
    expect(second.printed.err).toContain(LOST)
    for (const hours of [1, 24, 48]) {
      const next = world(NOW + 30 * DAY + hours * HOUR, { like: second, fault })
      expect([await run(next), next.printed.err]).toEqual([EXIT.done, ''])
    }
  })
  test('are told also if the import is stopped then', async () => {
    const second: TestWorld = await later({
      fault: (request) => {
        if (isAboutJobs(request)) second.stop()
        return undefined
      },
    })
    expect(await run(second)).toBe(EXIT.stopped)
    expect(second.printed.err).toContain(LOST)
  })
  test('are told also if a run cannot be read, but that is worse', async () => {
    const last = company.runs.findLast(({ created }) => created < NOW + 30 * DAY)?.id
    const second = await later({
      fault: ({ url }) => (url.pathname.includes(`/${last}/`) ? new Response('', { status: 500 }) : undefined),
    })
    expect(await run(second)).toBe(EXIT.failed)
    expect(second.printed.err).toContain(LOST)
    expect(second.printed.err).toContain('GitHub did not show the jobs of 1 run.')
  })
  test('are not told of a time that nobody has read', async () => {
    const first = world(NOW, { retentionDays: 90 })
    await run(first)
    const second = world(NOW + 30 * DAY, { like: first, retentionDays: 90 })
    expect(await run(second, { from: '2027-01-20' })).toBe(EXIT.done)
    expect(second.printed.err).toBe('')
  })
  test('are told also if the last saved run of their workflow is older than all that is listed again', async () => {
    const seldom = (number: number, created: number) => aTrueRun({ id: 900_000 + number, number, created })
    const releases = aCompany([seldom(1, NOW - 40 * DAY), seldom(5, NOW + 29 * DAY)])
    const first = aWorld(releases, { now: NOW })
    await run(first)
    const second = aWorld(releases, { now: NOW + 30 * DAY, like: first })
    expect(await run(second)).toBe(EXIT.lost)
    expect(second.printed.err).toContain('At least 3 runs of acme/shop were deleted on GitHub')
  })
  test.each([
    ['30 days', 30, 20, 35],
    ['90 days', 90, 60, 100],
  ])(
    'are told also if the import between was stopped after the newest days: GitHub keeps them for %s',
    async (_, retentionDays, second, third) => {
      const team = aCompany(steadyRuns(SHOP, NOW - 20 * DAY, NOW + 100 * DAY, 2 * HOUR))
      const first = aWorld(team, { now: NOW, retentionDays })
      await run(first)
      let jobs = 0
      const stopped: TestWorld = aWorld(team, {
        now: NOW + second * DAY,
        retentionDays,
        like: first,
        fault: (request) => {
          if (isAboutJobs(request) && ++jobs > 60) stopped.stop()
          return undefined
        },
      })
      expect(await run(stopped)).toBe(EXIT.stopped)
      const last = aWorld(team, { now: NOW + third * DAY, retentionDays, like: first })
      expect(await run(last)).toBe(EXIT.lost)
      const saved = savedOf(last, SHOP).runs
      const lost = team.runs.filter(({ id, created }) => created < NOW + third * DAY && !saved.has(id))
      expect(lost.length).toBeGreaterThan(50)
      expect(last.printed.err).toBe(LOST.replace('300', String(lost.length)))
    },
  )
  test('are not told if they were deleted before the first import, and that one was stopped', async () => {
    // GitHub sometimes leaves over a single old run
    const old = aTrueRun({ id: 1, number: 1, created: NOW - 300 * DAY, workflow: { id: SHOP * 10, path: 'x.yml' } })
    const newer = steadyRuns(SHOP, NOW - 60 * DAY, NOW, 6 * HOUR).map((one) => ({ ...one, number: one.number + 3000 }))
    const team = aCompany([old, ...newer])
    let jobs = 0
    const first: TestWorld = aWorld(team, {
      now: NOW,
      fault: (request) => {
        if (isAboutJobs(request) && ++jobs > 60) first.stop()
        return undefined
      },
    })
    expect(await run(first)).toBe(EXIT.stopped)
    const second = aWorld(team, { now: NOW + HOUR, like: first })
    expect(await run(second)).toBe(EXIT.done)
    expect([second.printed.err, savedOf(second, SHOP).runs.size]).toEqual(['', 241])
  })
  test('are told also if only one of several repositories has lost some', async () => {
    const seldom = (number: number, created: number) => aTrueRun({ id: 900_000 + number, number, created })
    const busy = steadyRuns(API, NOW - DAY, NOW + 2 * DAY, HOUR)
    const both = aCompany([seldom(1, NOW - DAY), seldom(5, NOW + DAY), ...busy])
    const names = ['acme/shop', 'acme/api']
    const first = aWorld(both, { now: NOW })
    await runImport(first, names, {})
    const second = aWorld(both, { now: NOW + 2 * DAY, like: first })
    expect(await runImport(second, names, {})).toBe(EXIT.lost)
    expect(second.printed.err).toBe(LOST.replace('300', '3'))
  })
  test('are not told if they are missing since a quiet time before the last import', async () => {
    const workflow = { id: 9, path: '.github/workflows/release.yml' }
    const seldom = (number: number, created: number) => aTrueRun({ id: 900_000 + number, number, created, workflow })
    const busy = steadyRuns(SHOP, NOW - 60 * DAY, NOW + 12 * DAY, 12 * HOUR)
      .filter(({ created }) => created < NOW - 28 * DAY || created > NOW - 20 * DAY)
      .map((one, i) => ({ ...one, number: i + 1 }))
    const team = aCompany([seldom(1, NOW - 50 * DAY), ...busy, seldom(5, NOW + 11 * DAY)])
    const first = aWorld(team, { now: NOW })
    await run(first)
    const second = aWorld(team, { now: NOW + 12 * DAY, like: first })
    expect(await run(second)).toBe(EXIT.done)
    expect(second.printed.err).toBe('')
  })
  test('are not told if they are two of more than a hundred, also if all others were repeated', async () => {
    const repeated = company.runs.map((one) => {
      const started = one.created + HOUR
      const again = { started, jobs: [aTrueJob({ id: 1_000_000 + one.id, ready: started })] }
      return { ...one, attempts: [...one.attempts, again] }
    })
    const team = aCompany(repeated.filter(({ number }) => number !== 80 && number !== 90))
    const first = aWorld(team, { now: NOW })
    await run(first)
    const second = aWorld(team, { now: NOW + 10 * DAY, like: first })
    expect(await run(second)).toBe(EXIT.done)
    expect(second.printed.err).toBe('')
  })
  test('are not told if they had been saved without their jobs and are still there', async () => {
    const noJobs = (request: Request) =>
      isAboutJobs(request) ? Response.json({ total_count: 0, jobs: [] }) : undefined
    const first = world(NOW, { fault: noJobs })
    await run(first)
    expect(savedOf(first, SHOP).jobs.size).toBe(0)
    const second = world(NOW + HOUR, { like: first })
    expect(await run(second)).toBe(EXIT.done)
    expect(second.printed.err).toBe('')
  })
})

test('the first import of a repository says nothing about holes in the numbers', async () => {
  const holes = aCompany(company.runs.filter(({ number }) => number % 10 < 5))
  const first = aWorld(holes, { now: NOW })
  expect(await run(first)).toBe(EXIT.done)
  expect(first.printed.err).toBe('')
  // and the next one does not catch up on it
  const second = aWorld(holes, { now: NOW + 9 * HOUR, like: first })
  expect(await run(second)).toBe(EXIT.done)
})

describe('GitHub counts runs that it does not show', () => {
  /** An import that sees no run with a number between these two. */
  const hiding = async (from: number, to: number, first: TestWorld, now: number, retentionDays = 90) => {
    const isHidden = (row: Record<string, unknown>) =>
      Number(row['run_number']) >= from && Number(row['run_number']) <= to
    const second = world(now, { like: first, retentionDays, hides: isHidden })
    return { exit: await run(second), err: second.printed.err }
  }
  /** An import at NOW, with the runs 1 to 60. */
  const before = async () => {
    const first = world(NOW)
    await run(first)
    return first
  }
  const shown = (counted: number, showed: number) =>
    `GitHub counts ${counted} runs of acme/shop, but showed only ${showed} of them. The next import reads the list ` +
    'again.\n'

  test.each([
    ['one', 71],
    ['five', 75],
  ])('%s of 60: they are not said to be deleted', async (_, to) => {
    expect(await hiding(71, to, await before(), NOW + 5 * DAY)).toEqual({ exit: EXIT.done, err: '' })
  })
  test('many: that is what the import says, and not that they are deleted', async () => {
    const result = await hiding(71, 100, await before(), NOW + 5 * DAY)
    expect(result).toEqual({ exit: EXIT.failed, err: shown(120, 90) })
  })
  test('many, and others are deleted: nobody can tell them apart, so only the first is said', async () => {
    const result = await hiding(371, 400, await before(), NOW + 30 * DAY, 5)
    expect(result).toEqual({ exit: EXIT.failed, err: shown(60, 30) })
  })
  test('many in one part of the list: runs that were deleted in another part are told all the same', async () => {
    const first = await before()
    // an import of a single day, so late that the next one only has to list the time before it and the time after it
    const day = { from: '2027-01-05', to: '2027-01-05' }
    await run(world(NOW + 40 * DAY, { like: first, retentionDays: 90 }), day)
    // GitHub has deleted 50 runs that came before this day, and does not show 30 that came after it
    const left = aCompany(company.runs.filter(({ number }) => number < 65 || number >= 115))
    const hides = (row: Record<string, unknown>) => Number(row['run_number']) >= 400 && Number(row['run_number']) < 430
    const last = aWorld(left, { now: NOW + 40 * DAY, like: first, hides })
    expect(await run(last)).toBe(EXIT.failed)
    // 540 runs without these 50, and without the 12 of this day
    expect(last.printed.err).toBe(LOST.replace('300', '50') + shown(478, 448))
  })
  test('the numbers are those of all parts of the time that are listed', async () => {
    const first = world(NOW + 40 * DAY, { retentionDays: 90 })
    // so long afterwards that it is final: 24 runs
    await run(first, { from: '2027-01-02', to: '2027-01-03' })
    const result = await hiding(400, 429, first, NOW + 40 * DAY)
    expect(result).toEqual({ exit: EXIT.failed, err: shown(516, 486) })
  })
})

test('a run that waits 30 days for an approval and then takes 4 days is saved with its end', async () => {
  const created = NOW - 20 * DAY
  const ready = created + 30 * DAY
  const jobs = [aTrueJob({ ready, start: ready + HOUR, end: ready + 4 * DAY })]
  const late = aCompany([aTrueRun({ created, attempts: [{ started: created, jobs }] })])
  const first = aWorld(late, { now: NOW })
  await run(first)
  const states = [savedOf(first, SHOP).runs.get(900_001)?.status]
  for (const days of [33, 40, 66, 70]) {
    const next = aWorld(late, { now: created + days * DAY, like: first })
    expect(await run(next)).toBe(EXIT.done)
    states.push(savedOf(first, SHOP).runs.get(900_001)?.status)
  }
  expect(states).toEqual(['queued', 'in_progress', 'completed', 'completed', 'completed'])
  expect(
    contentOf(first.archive)
      .get(SHOP)
      ?.jobs.map(({ conclusion }) => conclusion),
  ).toEqual(['success'])
})
