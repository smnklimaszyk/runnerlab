import { describe, expect, test } from 'vitest'
import { runImport } from '../src/cli/import.ts'
import { EXIT } from '../src/cli/problems.ts'
import { aCompany, aTrueJob, aTrueRun, type Company } from './github/company.ts'
import { rawJob, rawRun, type Request } from './github/server.ts'
import { API, company, isAboutJobs, NOW, savedOf, SHOP } from './truth.ts'
import { aWorld, contentOf, type TestOptions, type TestWorld } from './world.ts'

// Single runs that are made by hand, each with something that must not be lost.

const HOUR = 3_600_000
const DAY = 24 * HOUR
const importOf = async (team: Company, options: Partial<TestOptions> = {}): Promise<TestWorld> => {
  const world = aWorld(team, { now: NOW, ...options })
  expect(await runImport(world, ['acme/shop'], {})).toBe(EXIT.done)
  return world
}
const idsOfJobs = (world: TestWorld) => [...savedOf(world, SHOP).jobs.keys()]

test('a cancelled run is saved with its jobs', async () => {
  const created = NOW - DAY
  const jobs = [
    aTrueJob({ ready: created }),
    aTrueJob({ id: 2, ready: created, end: created + 30_000, conclusion: 'cancelled' }),
  ]
  const world = await importOf(aCompany([aTrueRun({ created, attempts: [{ started: created, jobs }] })]))
  expect(savedOf(world, SHOP).runs.get(900_001)?.conclusion).toBe('cancelled')
  expect(idsOfJobs(world)).toEqual([1, 2])
})

test('a run is 300 days old', async () => {
  const world = await importOf(aCompany([aTrueRun({ created: NOW - 300 * DAY })]))
  expect(savedOf(world, SHOP).runs.size).toBe(1)
})

describe('the next import reads a run again', () => {
  test('if it was repeated and fails again', async () => {
    const created = NOW - DAY
    const attempts = [created, NOW + HOUR].map((started, i) => ({
      started,
      jobs: [aTrueJob({ id: i + 1, ready: started, conclusion: 'failure' })],
    }))
    const team = aCompany([aTrueRun({ created, attempts })])
    const first = await importOf(team)
    expect(idsOfJobs(first)).toEqual([1])
    expect(idsOfJobs(await importOf(team, { now: NOW + DAY, like: first }))).toEqual([1, 2])
  })
  test('if the same attempt has another end: somebody has approved the run of a fork', async () => {
    const created = NOW - DAY
    const run = aTrueRun({
      created,
      attempts: [{ started: created, jobs: [aTrueJob({ ready: created, conclusion: 'failure' })] }],
    })
    const team = aCompany([run])
    const waits = ({ url }: Request) => {
      if (url.pathname.endsWith('/jobs')) return Response.json({ total_count: 0, jobs: [] })
      if (!url.searchParams.has('created')) return undefined
      const row = { ...rawRun(team, run, NOW), conclusion: 'action_required' }
      return Response.json({ total_count: 1, workflow_runs: [row] })
    }
    const first = await importOf(team, { fault: waits })
    expect([savedOf(first, SHOP).runs.size, idsOfJobs(first)]).toEqual([1, []])
    // after two empty lists nobody asks again because GitHub perhaps did not show all of its jobs
    const second = await importOf(team, { now: NOW + DAY, like: first, fault: waits })
    expect(idsOfJobs(await importOf(team, { now: NOW + 2 * DAY, like: second }))).toEqual([1])
  })
  test('1.10: if GitHub had hidden the first run of its push: then both are one push', async () => {
    const created = NOW - DAY
    const workflow = { id: 2, path: '.github/workflows/lint.yml' }
    const team = aCompany([aTrueRun({ created, workflow }), aTrueRun({ id: 900_002, created: created + 3000 })])
    const pushes = (world: TestWorld) => [...savedOf(world, SHOP).runs.values()].map(({ id, push }) => [id, push])
    const withoutFirst = { hides: ({ id }: Record<string, unknown>) => id === 900_001 }
    const first = await importOf(team, withoutFirst)
    expect(pushes(first)).toEqual([[900_002, 900_002]])
    const both = [
      [900_001, 900_001],
      [900_002, 900_001],
    ]
    expect(pushes(await importOf(team, { now: NOW + DAY, like: first }))).toEqual(both)
    // and then it stays so, also if GitHub deletes the first one
    for (const [i, options] of [{}, withoutFirst].entries()) {
      const next = await importOf(team, { now: NOW + (i + 2) * DAY, like: first, ...options })
      expect([next.requests.filter(isAboutJobs), pushes(next)]).toEqual([[], both])
    }
  })
  test('if GitHub showed only the jobs of the attempt before', async () => {
    const attempts = [NOW - 2 * DAY, NOW - DAY].map((started, i) => ({
      started,
      jobs: [aTrueJob({ id: i + 1, ready: started, conclusion: i === 0 ? 'failure' : 'success' })],
    }))
    const run = aTrueRun({ created: NOW - 2 * DAY, attempts })
    const team = aCompany([run])
    const jobs = [rawJob(run, 0, attempts[0]?.jobs[0], NOW)]
    const first = await importOf(team, {
      fault: (request) => (isAboutJobs(request) ? Response.json({ total_count: 1, jobs }) : undefined),
    })
    expect(idsOfJobs(first)).toEqual([1])
    expect(idsOfJobs(await importOf(team, { now: NOW + DAY, like: first }))).toEqual([1, 2])
  })
  // both are so old that their day would not be listed again if everything had ended
  test('if it had not ended, although all its jobs so far had', async () => {
    const created = NOW - 40 * DAY
    const jobs = [
      aTrueJob({ ready: NOW - 2 * DAY, end: NOW - HOUR }),
      aTrueJob({ id: 2, ready: NOW + HOUR, end: NOW + 2 * HOUR }),
    ]
    const team = aCompany([aTrueRun({ created, attempts: [{ started: created, jobs }] })])
    const first = await importOf(team)
    expect(idsOfJobs(first)).toEqual([1])
    expect(idsOfJobs(await importOf(team, { now: NOW + DAY, like: first }))).toEqual([1, 2])
  })
  test('if a job of it had not ended, although the run had', async () => {
    const run = aTrueRun({ created: NOW - 40 * DAY })
    const team = aCompany([run])
    const open = { ...rawJob(run, 0, run.attempts[0]?.jobs[0], NOW), status: 'in_progress', conclusion: null }
    const first = await importOf(team, {
      fault: (request) => (isAboutJobs(request) ? Response.json({ total_count: 1, jobs: [open] }) : undefined),
    })
    const states = (world: TestWorld) => [...savedOf(world, SHOP).jobs.values()].map(({ status }) => status)
    expect(states(first)).toEqual(['in_progress'])
    expect(states(await importOf(team, { now: NOW + HOUR, like: first }))).toEqual(['completed'])
  })
})

test('a run was repeated: the next import but one reads nothing again, neither it nor the runs after it', async () => {
  const created = NOW - DAY
  const attempts = [created, NOW + HOUR].map((started, i) => ({
    started,
    jobs: [aTrueJob({ id: i + 1, ready: started, conclusion: 'failure' })],
  }))
  const after = aTrueRun({ id: 900_002, number: 2, created: created + HOUR })
  const team = aCompany([aTrueRun({ created, attempts }), after])
  const first = await importOf(team)
  const asked = [first]
  for (const hours of [2, 3]) asked.push(await importOf(team, { now: NOW + hours * HOUR, like: first }))
  // the archive has a row for each of its attempts
  expect(contentOf(first.archive).get(SHOP)?.runs).toHaveLength(3)
  expect(asked.map(({ requests }) => requests.filter(isAboutJobs).length)).toEqual([2, 1, 0])
})

test('the next import does not read a skipped run again, although it has no jobs', async () => {
  const created = NOW - DAY
  const attempts = [{ started: created, jobs: [aTrueJob({ ready: created, conclusion: 'skipped' })] }]
  const team = aCompany([aTrueRun({ created, attempts })])
  const second = await importOf(team, { now: NOW + HOUR, like: await importOf(team) })
  expect(second.printed.out).toMatch(/^acme\/shop: 1 run since 29 December, all saved already\n/)
})

describe('the borders of the time that is read', () => {
  test('a push over the beginning: the run in it knows the first run of its push', async () => {
    const midnight = Date.parse('2026-12-01T00:00:00+01:00')
    const workflow = { id: 2, path: '.github/workflows/lint.yml' }
    const runs = [
      aTrueRun({ created: midnight - 30_000 }),
      aTrueRun({ id: 900_002, workflow, created: midnight + 30_000 }),
    ]
    const world = aWorld(aCompany(runs), { now: NOW })
    await runImport(world, ['acme/shop'], { from: '2026-12-01' })
    const saved = contentOf(world.archive)
      .get(SHOP)
      ?.runs.map(({ id, push }) => [id, push])
    expect(saved).toEqual([[900_002, 900_001]])
    expect(world.printed.out).toMatch(/^acme\/shop: 1 run since 1 December, all of them to be read\n/)
  })
  test('the first and the last second of a day, and of the time that is read', async () => {
    const times = ['2026-12-01T00:00:00Z', '2026-12-01T23:59:59Z', '2026-12-02T00:00:00Z', '2026-12-30T13:59:59Z']
    const runs = times.map((time, i) => aTrueRun({ id: i + 1, created: Date.parse(time) }))
    const world = { ...aWorld(aCompany(runs), { now: NOW }), timeZone: 'UTC' }
    await runImport(world, ['acme/shop'], { from: '2026-12-01' })
    expect(new Set(savedOf(world, SHOP).runs.keys())).toEqual(new Set([1, 2, 3, 4]))
  })
  test('a day of which only the middle is final: each run is read once', async () => {
    const team = aCompany([
      aTrueRun({ created: Date.parse('2026-11-28T03:00:00Z') }),
      aTrueRun({ id: 900_002, created: Date.parse('2026-11-28T15:00:00Z') }),
    ])
    const inNewYork = (options: Partial<TestOptions> = {}) => ({
      ...aWorld(team, { now: NOW, ...options }),
      timeZone: 'America/New_York',
    })
    const first = inNewYork()
    // from 5 o'clock in UTC, and 32 days before NOW it was 14 o'clock
    await runImport(first, ['acme/shop'], { from: '2026-11-28' })
    const second = inNewYork({ like: first })
    await runImport(second, ['acme/shop'], {})
    expect([first, second].map(({ requests }) => requests.filter(isAboutJobs).length)).toEqual([1, 1])
    expect(savedOf(second, SHOP).runs.size).toBe(2)
  })
  test('the second in which the import begins does not count as read, because its runs can still come', async () => {
    const asked: number[] = []
    const world = aWorld(company, {
      now: NOW + 100,
      perRequest: 300,
      fault: ({ url }) => {
        if (url.searchParams.has('created')) asked.push(world.clock.now)
        return undefined
      },
    })
    let looks = 0
    // here time passes between two answers too
    const passing = { ...world, now: () => world.now() + looks++ }
    await runImport(passing, ['acme/api'], { from: '2026-12-29' })
    const reads = contentOf(world.archive).get(API)?.reads ?? []
    const last = Math.max(...reads.map(({ to }) => Date.parse(to)))
    expect(last).toBeGreaterThan((asked[0] ?? 0) - 1000)
    expect(last).toBeLessThanOrEqual(asked[0] ?? 0)
  })
  test('--to in the future: only the time until now counts as read', async () => {
    const world = aWorld(company, { now: NOW })
    await runImport(world, ['acme/api'], { from: '2026-12-29', to: '2027-01-10' })
    const ends = contentOf(world.archive)
      .get(API)
      ?.reads.map(({ to }) => to)
    expect(ends?.toSorted().at(-1)).toBe('2026-12-30T14:00:00Z')
  })
})

describe('what is read is saved in between', () => {
  test.each([
    // the runs that were skipped count too, so 200 runs need fewer than 200 requests
    ['after 200 runs, although GitHub answers quickly', 1, 201, 200],
    ['after a minute, although GitHub answers slowly', 10_000, 8, 6],
  ])('%s', async (_, perRequest, request, atLeast) => {
    let jobs = 0
    let saved = 0
    const world = aWorld(company, {
      now: NOW,
      perRequest,
      fault: (one) => {
        if (isAboutJobs(one) && ++jobs === request) saved = savedOf(world, SHOP).runs.size
        return undefined
      },
    })
    await runImport(world, ['acme/shop'], {})
    expect(saved).toBeGreaterThanOrEqual(atLeast)
  })
})
