import { describe, expect, test } from 'vitest'
import {
  aHistory,
  aPool,
  aReading,
  at,
  DAY,
  type JobFields,
  MINUTE,
  type ReadFields,
  type RunFields,
  SECOND,
} from '../../../test/history.ts'
import { counts, NONE as none, recorded } from '../../../test/result.ts'
import { calendar } from '../../cli/calendar.ts'
import type { Result } from '../contract.ts'
import { type FactsInput, recordedFacts } from './facts.ts'

const ALWAYS = [{ from: at('01T00:00') - 400 * DAY, to: at('31T00:00') }]

type Input = Partial<Omit<FactsInput, 'read'>> & { read?: ReadFields }

/** The facts of the working days from the first to the last run, unless the test says otherwise. */
function facts(runs: readonly RunFields[], input: Input = {}, repositories = ['acme/shop']): Result {
  const { read, ...others } = input
  const history = input.history ?? aHistory(runs, repositories)
  const times = history.runs.map((run) => run.created)
  return recordedFacts({
    history,
    doneWhen: history.repositories.map(() => ['test']),
    read: aReading(read ?? history.repositories.map(() => ALWAYS)),
    pools: [aPool({})],
    days: calendar(Math.min(...times), Math.max(...times) + 1, 'UTC'),
    timeZone: 'UTC',
    runnerlab: { version: '0.1.0', date: '2026-12-31' },
    withoutHistory: [],
    ...others,
  })
}

/** A job: when it could start, when it started and when it ended. */
const job = (name: string, ready: string, started: string, ended: string, more: JobFields = {}): JobFields => {
  const [day] = ready.split('T')
  const [from, start, end] = [ready, started, ended].map((time) => at(time.includes('T') ? time : `${day}T${time}`))
  return { name, ready: from ?? 0, started: start ?? 0, ended: end ?? 0, ...more }
}

describe('6.7: recorded facts', () => {
  // A Friday to a Tuesday, every number below is calculated by hand.
  const run = (id: number, created: string, jobs: JobFields[], more: RunFields = {}): RunFields => ({
    id,
    number: id,
    created: at(created),
    jobs,
    ...more,
  })
  const api = { repository: 1, workflow: '.github/workflows/build.yml', workflowId: 20 }
  const runs = [
    run(1, '04T09:00', [job('test', '04T09:00', '09:01', '09:21'), job('lint', '04T09:00', '09:00', '09:05')]),
    run(2, '04T09:00', [job('ci', '04T09:00', '09:02', '09:12')], { ...api, number: 1 }),
    run(3, '05T10:00', [job('test', '05T10:00', '10:00', '10:08')], { number: 2, skips: [{ name: 'lint' }] }),
    run(
      4,
      '07T10:00',
      [
        job('test', '07T10:00', '10:10', '10:31', { ended: at('07T10:31') + 30 * SECOND }),
        job('lint', '07T10:00', '10:00', '10:01'),
      ],
      { number: 3 },
    ),
    run(5, '07T11:00', [job('test', '07T11:00', '11:00', '11:03', { result: 'cancelled' })], { number: 4 }),
    run(6, '07T23:50', [job('ci', '07T23:50', '08T00:10', '08T00:20')], { ...api, number: 2 }),
    run(7, '07T12:00', [job('test', '07T12:00', '12:00', '12:14')], {
      number: 5,
      event: 'merge_group',
      branchKind: 'merge queue',
    }),
    run(
      8,
      '08T09:00',
      [
        job('test (1)', '08T09:00', '09:00', '09:10', { ended: at('08T09:10') + 30 * SECOND }),
        job('test (2)', '08T09:00', '09:00', '09:09'),
      ],
      { number: 6, skips: [{ name: 'lint' }] },
    ),
    run(
      9,
      '08T13:00',
      [job('docs', '08T13:00', '13:00', '13:02', { started: at('08T13:00') + 5 * SECOND, where: 'github' })],
      { workflow: '.github/workflows/docs.yml', workflowId: 30, number: 1 },
    ),
    run(
      10,
      '08T14:00',
      [
        job('ci', '08T14:00', '14:00', '14:04', { ended: at('08T14:04') + 30 * SECOND }),
        { name: 'deploy', ready: null, started: null, ended: at('08T14:04'), result: 'cancelled' },
      ],
      { ...api, number: 3 },
    ),
  ]
  const history = aHistory(runs, ['acme/shop', 'acme/api'])
  history.copies.push(at('05T10:00'), at('08T12:00'))
  const result = facts([], { history, doneWhen: [['test', 'lint'], ['ci']], withoutHistory: ['acme/web'] })
  const own = { names: ['own'], kind: 'entered' }
  const waiting = ({ hours }: Result['pools'][0]) => hours.filter((hour) => hour.waiting > 0)

  test('the whole result', () => {
    expect({ ...result, pools: result.pools.map((pool) => ({ ...pool, hours: waiting(pool) })) }).toEqual({
      format: 1,
      calculation: 1,
      runnerlab: { version: '0.1.0', date: '2026-12-31' },
      timeZone: 'UTC',
      period: {
        days: ['2026-12-04', '2026-12-07', '2026-12-08'],
        left: [],
        weekends: { saturdays: 1, sundays: 0, pushes: 1 }, // the working days had 2, 3 and 3
        saved: { from: '2026-12-04', to: '2026-12-08' },
      },
      repositories: [
        {
          name: 'acme/shop',
          doneWhen: ['test', 'lint'],
          unknown: [],
          badDayMinutes: recorded(32), // of 10.5, 21 and 31.5 minutes
          daysLeftOut: 0,
          groups: 1,
          usualMinutes: recorded(21),
          pushes: counts(5, { counted: 3, cancelled: 1, nothingRan: 1 }),
          days: [
            { day: '2026-12-04', counted: 1, minutes: recorded(21) },
            { day: '2026-12-07', counted: 1, minutes: recorded(32) },
            { day: '2026-12-08', counted: 1, minutes: recorded(11) },
          ],
          weekend: { counted: 1, usualMinutes: recorded(8), nineOfTenMinutes: recorded(8) },
          mergeQueue: { states: counts(1), usualMinutes: recorded(14), nineOfTenMinutes: recorded(14) },
        },
        {
          name: 'acme/api',
          doneWhen: ['ci'],
          unknown: [],
          badDayMinutes: recorded(30), // of 4.5, 12 and 30 minutes
          daysLeftOut: 0,
          groups: 1,
          usualMinutes: recorded(12),
          pushes: counts(3),
          days: [
            { day: '2026-12-04', counted: 1, minutes: recorded(12) },
            { day: '2026-12-07', counted: 1, minutes: recorded(30) },
            { day: '2026-12-08', counted: 1, minutes: recorded(5) },
          ],
          weekend: { counted: 0, usualMinutes: none, nineOfTenMinutes: none },
          mergeQueue: { states: counts(0), usualMinutes: none, nineOfTenMinutes: none },
        },
      ],
      withoutHistory: ['acme/web'],
      withoutRuns: [],
      pools: [
        {
          ...own,
          jobs: 11,
          runMinutes: 109, // 20 + 5 + 10 + 21.5 + 1 + 3 + 10 + 14 + 10.5 + 9 + 4.5
          neverRan: 0,
          usualWaitSeconds: recorded(0), // seven times 0, then 60, 120, 600 and 1200
          nineOfTenWaitSeconds: recorded(600),
          days: [
            { day: '2026-12-04', mostAtOnce: 3 },
            { day: '2026-12-07', mostAtOnce: 1 },
            { day: '2026-12-08', mostAtOnce: 2 },
          ],
          hours: [
            { hour: 0, waiting: 0.1 }, // 10 minutes in three hours
            { hour: 10, waiting: 0.1 },
            { hour: 23, waiting: 0.1 },
          ],
        },
        {
          names: [],
          kind: 'github',
          jobs: 1,
          runMinutes: 2,
          neverRan: 0,
          usualWaitSeconds: recorded(5),
          nineOfTenWaitSeconds: recorded(5),
          days: [
            { day: '2026-12-04', mostAtOnce: 0 },
            { day: '2026-12-07', mostAtOnce: 0 },
            { day: '2026-12-08', mostAtOnce: 1 },
          ],
          hours: [],
        },
      ],
      jobs: [
        {
          repository: 'acme/shop',
          workflow: '.github/workflows/ci.yml',
          name: 'test',
          pool: own,
          jobs: 6,
          runMinutes: 78,
          waitMinutes: 11,
        },
        {
          repository: 'acme/api',
          workflow: '.github/workflows/build.yml',
          name: 'ci',
          pool: own,
          jobs: 3,
          runMinutes: 25,
          waitMinutes: 22,
        },
        {
          repository: 'acme/shop',
          workflow: '.github/workflows/ci.yml',
          name: 'lint',
          pool: own,
          jobs: 2,
          runMinutes: 6,
          waitMinutes: 0,
        },
        {
          repository: 'acme/shop',
          workflow: '.github/workflows/docs.yml',
          name: 'docs',
          pool: { names: [], kind: 'github' },
          jobs: 1,
          runMinutes: 2,
          waitMinutes: 0,
        },
      ],
      tests: [
        { name: 'history complete', passed: false, runs: 9, deletedRuns: 0, unsure: [] }, // nothing is saved of acme/web
        { name: 'enough days', passed: false, needed: 10 },
        { name: 'required jobs known', passed: false, repository: 'acme/shop', needed: 10 },
        { name: 'required jobs known', passed: false, repository: 'acme/api', needed: 10 },
      ],
      withoutPool: { labels: [], unclear: 0 },
      leftOut: { skipped: 1, copies: 1, neverReady: 1, otherDays: { jobs: 1, runMinutes: 8 } },
    })
  })
  test('it is plain JSON without null', () => {
    const text = JSON.stringify(result)
    expect(JSON.parse(text)).toEqual(result)
    expect(text).not.toContain('null')
  })
})

/** Pull requests of one working day after another, from Monday, 7 December on; for each the minutes that it took. */
function pullRequests(...perDay: number[][]): RunFields[] {
  const days = calendar(at('07T00:00'), at('07T00:00') + 60 * DAY, 'UTC').filter(({ weekday }) => weekday < 5)
  return perDay.flatMap((minutes, i) =>
    minutes.map((time, j) => {
      const created = (days[i]?.start ?? 0) + 9 * 60 * MINUTE + j * MINUTE
      return { created, jobs: [{ started: created, ended: created + time * MINUTE }] }
    }),
  )
}
const ofRepository = (result: Result) => {
  const [repository] = result.repositories
  if (!repository) throw new Error('no repository')
  return repository
}
const same = (count: number, minutes: number) => Array.from({ length: count }, () => minutes)

describe('6.3: a bad day', () => {
  const LONG = [{ from: 0, to: at('07T00:00') + 60 * DAY }]
  const badDay = (...perDay: number[][]) => {
    const { badDayMinutes, daysLeftOut, groups, usualMinutes } = ofRepository(
      facts(pullRequests(...perDay), { read: [LONG] }),
    )
    return { badDayMinutes, daysLeftOut, groups, usualMinutes }
  }
  test('the second worst of 20 working days', () => {
    const days = Array.from({ length: 20 }, (_, i) => same(30, 10 + i))
    expect(badDay(...days)).toEqual({
      badDayMinutes: recorded(28),
      daysLeftOut: 1,
      groups: 20,
      usualMinutes: recorded(19),
    })
  })
  test('the worst of fewer days', () => {
    const days = Array.from({ length: 19 }, (_, i) => same(30, 10 + i))
    expect(badDay(...days)).toMatchObject({ badDayMinutes: recorded(28), daysLeftOut: 0, groups: 19 })
  })
  test('6.1: a repository with few pull requests: days are put together until they have 30', () => {
    // 20 days with 10 pull requests: six groups of three days, the last one with the two days that are left over
    const days = Array.from({ length: 20 }, (_, i) => same(10, 10 + i))
    // the highest values are 29 (days 16 to 20) and 24 (days 13 to 15)
    expect(badDay(...days)).toMatchObject({ badDayMinutes: recorded(24), daysLeftOut: 1, groups: 6 })
  })
  test('0.3: it is rounded once, exactly half goes up', () => {
    expect(badDay([10.5]).badDayMinutes).toEqual(recorded(11))
    expect(badDay([10.4]).badDayMinutes).toEqual(recorded(10))
  })
})

describe('what is missing has a reason', () => {
  test('doneWhen is not entered', () => {
    const why = { missing: 'doneWhen is missing' } as const
    const unknown = (all: number) =>
      counts(all, {
        counted: why,
        startedLate: why,
        repeated: why,
        onlySome: why,
        notEnded: why,
        cancelled: why,
        noJobs: why,
        jobMissing: why,
        nothingRan: why,
      })
    const inQueue = { created: at('07T10:00'), event: 'merge_group', branchKind: 'merge queue' } as const
    const result = facts([...pullRequests([10], [20]), inQueue], { doneWhen: [null] })
    expect(ofRepository(result)).toEqual({
      name: 'acme/shop',
      doneWhen: [],
      unknown: [],
      badDayMinutes: why,
      daysLeftOut: why,
      groups: why,
      usualMinutes: why,
      pushes: unknown(2),
      days: ['2026-12-07', '2026-12-08'].map((day) => ({ day, counted: why, minutes: why })),
      weekend: { counted: why, usualMinutes: why, nineOfTenMinutes: why },
      mergeQueue: { states: unknown(1), usualMinutes: why, nineOfTenMinutes: why },
    })
  })
  test('a name in doneWhen does not exist: the minutes of the others would be too short', () => {
    const why = { missing: 'doneWhen has an unknown name' }
    const [first = {}, last = {}] = pullRequests([10], [], [], [], [], [20])
    const onSaturday = { created: at('12T10:00') }
    const inQueue = { created: at('07T10:00'), event: 'merge_group', branchKind: 'merge queue' } as const
    const result = facts([first, onSaturday, inQueue, last], { doneWhen: [['test', 'E2E']] })
    expect(ofRepository(result)).toMatchObject({
      unknown: ['E2E'],
      badDayMinutes: why,
      groups: why,
      pushes: { all: 2, counted: why },
      weekend: { counted: why, usualMinutes: why },
      mergeQueue: { states: { all: 1, counted: why }, usualMinutes: why },
    })
    expect(ofRepository(result).days[0]).toEqual({ day: '2026-12-07', counted: why, minutes: why })
    expect(result.tests.at(-1)).toMatchObject({ name: 'required jobs known', passed: false })
  })
  test('a day without a pull request', () => {
    const { days } = ofRepository(facts(pullRequests([10, 10], [], [20])))
    expect(days.map(({ minutes }) => minutes)).toEqual([recorded(10), none, recorded(20)])
  })
  test('no complete day', () => {
    const result = facts(pullRequests([10], [20]), { read: [[]] })
    expect(result.period).toEqual({
      days: [],
      left: [
        { day: '2026-12-07', why: 'not read', repositories: ['acme/shop'] },
        { day: '2026-12-08', why: 'not read', repositories: ['acme/shop'] },
      ],
    })
    expect(ofRepository(result)).toMatchObject({ badDayMinutes: none, groups: 0, days: [] })
    expect(result.pools[0]).toMatchObject({ jobs: 0, usualWaitSeconds: none, days: [] })
    expect(result.pools[0]?.hours).toHaveLength(24)
    expect(result.tests[0]).toEqual({ name: 'history complete', passed: false, runs: 0, deletedRuns: 0, unsure: [] })
  })
  test('--from and --to with nothing but a weekend: no day, and so no complete history', () => {
    const runs = [...pullRequests([10], [10], [10], [10], [10], [10])]
    const { period, tests } = facts(runs, { from: '2026-12-12', to: '2026-12-13' })
    expect([period.days, period.left]).toEqual([[], []])
    expect(tests[0]).toMatchObject({ name: 'history complete', passed: false })
  })
  test('repositories that were read, but have no run at all, are named', () => {
    const { withoutRuns } = facts([{ repository: 1 }], {}, ['acme/new', 'acme/shop', 'acme/empty'])
    expect(withoutRuns).toEqual(['acme/new', 'acme/empty'])
    const empty = facts([], { days: [] })
    expect(empty).toMatchObject({ withoutRuns: ['acme/shop'], period: { days: [], left: [] } })
    expect(empty.period.saved).toBeUndefined()
  })
})

describe('2.6: names in doneWhen that the newest pull requests do not have', () => {
  const LONG = [{ from: 0, to: at('07T00:00') + 60 * DAY }]
  /** One pull request on every working day, with these jobs. All take ten minutes. */
  const daily = (...perDay: string[][]): RunFields[] =>
    pullRequests(...perDay.map(() => [10])).map((run, i) => ({
      ...run,
      jobs: (perDay[i] ?? []).map((name) => ({ ...run.jobs?.[0], name })),
    }))
  const times = (count: number, ...names: string[]) => Array.from({ length: count }, () => names)
  const of = (runs: RunFields[], doneWhen: string[], more: Input = {}) =>
    ofRepository(facts(runs, { read: [LONG], doneWhen: [doneWhen], ...more }))
  const renamed = (before: number, after: number) =>
    daily(...times(before, 'lint', 'test (20)'), ...times(after, 'lint', 'test (22)'))

  test('a renamed job: no minutes, because the time of the others would be too short', () => {
    expect(of(renamed(14, 6), ['lint', 'test (20)'])).toMatchObject({
      unknown: ['test (20)'],
      usualMinutes: { missing: 'doneWhen has an unknown name' },
      pushes: { all: 20, jobMissing: { missing: 'doneWhen has an unknown name' }, missingNames: [] },
    })
  })
  test('not more than half of the last ten: perhaps only some pull requests change the name', () => {
    expect(of(renamed(15, 5), ['lint', 'test (20)'])).toMatchObject({
      unknown: [],
      usualMinutes: recorded(10),
      pushes: { all: 20, counted: 15, jobMissing: 5, missingNames: ['test (20)'] },
    })
  })
  test('with the new name the pull requests from before do not count, and the report can say why', () => {
    expect(of(renamed(14, 6), ['lint', 'test (22)'])).toMatchObject({
      unknown: [],
      pushes: { counted: 6, jobMissing: 14, missingNames: ['test (22)'] },
    })
    expect(of(renamed(14, 6), ['lint', 'test']).pushes).toEqual(counts(20))
  })
  test('the newest ones up to the last day of the report', () => {
    expect(of(renamed(14, 6), ['lint', 'test (20)'], { to: '2026-12-24' })).toMatchObject({
      unknown: [],
      pushes: { counted: 14 },
    })
  })
  test('another workflow that still has the name proves nothing', () => {
    const nightly = daily(...times(20, 'test (20)')).map((run) => ({
      ...run,
      event: 'schedule',
      branchKind: 'default' as const,
      workflowId: 20,
    }))
    expect(of([...renamed(14, 6), ...nightly], ['lint', 'test (20)']).unknown).toEqual(['test (20)'])
  })
  test('the merge queue can have a job that pull requests do not have', () => {
    const queue = { event: 'merge_group', branchKind: 'merge queue' as const, workflowId: 20 }
    const merges = daily(...times(3, 'e2e')).map((run) => ({ ...run, ...queue }))
    expect(of([...daily(...times(3, 'lint')), ...merges], ['lint', 'e2e'])).toMatchObject({
      unknown: [],
      pushes: { counted: 3 },
      mergeQueue: { states: { counted: 3 } },
    })
  })
  test('the job of a workflow that now only runs for the merge queue keeps its name', () => {
    const moved = pullRequests(...same(23, 3).map((minutes) => [minutes])).flatMap((run, i): RunFields[] => {
      const created = run.created ?? 0
      const place = { push: 2 * i + 1, number: i + 1, created, branch: `branch ${i}` }
      const e2e = { workflowId: 20, jobs: [{ name: 'e2e', ended: created + 40 * MINUTE }] }
      const queue = { event: 'merge_group', branchKind: 'merge queue' as const, push: 2 * i + 2 }
      return [
        { ...place, id: 2 * i + 1, jobs: [{ name: 'lint', ended: created + 3 * MINUTE }] },
        { ...place, id: 2 * i + 2, ...e2e, ...(i < 12 ? {} : queue) },
      ]
    })
    expect(of(moved, ['lint', 'e2e'])).toMatchObject({
      unknown: [],
      usualMinutes: recorded(3),
      pushes: counts(20),
      mergeQueue: { states: counts(11), usualMinutes: recorded(40) },
    })
  })
  test('without any pull request no name is wrong', () => {
    const onMain = daily(...times(3, 'test')).map((run) => ({ ...run, event: 'push', branchKind: 'default' as const }))
    expect(of(onMain, ['tset'])).toMatchObject({ unknown: [], usualMinutes: none, pushes: { all: 0 } })
  })

  describe('a workflow file that was replaced by another one', () => {
    /** One pull request on every working day. Until the change the slow job is in e2e.yml, then in browser.yml. */
    const replaced = (before: number, after: number): RunFields[] =>
      pullRequests(...same(before + after, 2).map((minutes) => [minutes])).flatMap((run, i): RunFields[] => {
        const push = { push: 2 * i + 1, created: run.created ?? 0, branch: `branch ${i}` }
        const ended = push.created + 40 * MINUTE
        const isNew = i >= before
        const slow = isNew
          ? { workflowId: 30, number: i + 1 - before, jobs: [{ name: 'browser', ended }] }
          : { workflowId: 20, number: i + 1, jobs: [{ name: 'e2e', ended }] }
        const lint = { jobs: [{ name: 'lint', ended: push.created + 2 * MINUTE }] }
        return [
          { ...push, ...lint, id: 2 * i + 1, number: i + 1 },
          { ...push, ...slow, id: 2 * i + 2 },
        ]
      })
    test('with the new name the pull requests from before do not count, as if the job had only got a new name', () => {
      expect(of(replaced(14, 6), ['lint', 'browser'])).toMatchObject({
        unknown: [],
        usualMinutes: recorded(40),
        pushes: counts(20, { counted: 6, jobMissing: 14, missingNames: ['browser'] }),
      })
    })
    test('directly after the change there are no minutes yet, but no wrong ones either', () => {
      expect(of(replaced(17, 3), ['lint', 'browser']).unknown).toEqual(['browser'])
    })
    test('with the old name there are none after more than ten pull requests', () => {
      expect(of(replaced(11, 9), ['lint', 'e2e'])).toMatchObject({ unknown: [], pushes: { counted: 20 } })
      expect(of(replaced(11, 10), ['lint', 'e2e']).unknown).toEqual([])
      expect(of(replaced(12, 11), ['lint', 'e2e'])).toMatchObject({
        unknown: ['e2e'],
        usualMinutes: { missing: 'doneWhen has an unknown name' },
      })
    })
    test('a workflow with a `paths` filter keeps its name, also if it ran in the newest pull requests', () => {
      const seldom = pullRequests(...same(20, 2).map((minutes) => [minutes])).flatMap((run, i): RunFields[] => {
        const push = { push: 2 * i + 1, created: run.created ?? 0, branch: `branch ${i}` }
        const place = [2, 7, 17, 18, 19].indexOf(i)
        const docs = { ...push, id: 2 * i + 2, workflowId: 20, number: place + 1, jobs: [{ name: 'docs' }] }
        return [{ ...push, id: 2 * i + 1, number: i + 1, jobs: [{ name: 'lint' }] }, ...(place === -1 ? [] : [docs])]
      })
      expect(of(seldom, ['lint', 'docs'])).toMatchObject({ unknown: [], pushes: counts(20) })
    })
  })
  test('runs that wait for an approval, or without any job, say nothing about names', () => {
    const known = daily(...times(14, 'lint', 'test'))
    const empty = (fields: RunFields): RunFields[] =>
      pullRequests(...same(20, 0).map(() => [0]))
        .slice(14)
        .map(({ created = 0 }, i) => ({ created, number: 15 + i, jobs: [], ...fields }))
    expect(of([...known, ...empty({ done: false })], ['lint', 'test'])).toMatchObject({
      unknown: [],
      pushes: counts(20, { counted: 14, notEnded: 6 }),
    })
    expect(of([...known, ...empty({})], ['lint', 'test'])).toMatchObject({
      unknown: [],
      pushes: counts(20, { counted: 14, noJobs: 6 }),
    })
  })
})

test('1.6: a push just before midnight, and GitHub did not show the jobs of its second run, which is from the next day', () => {
  const usual = pullRequests([5], [5], [5])
  const push = { push: 91, branch: 'late' }
  const runs: RunFields[] = [
    ...usual,
    { ...push, id: 91, number: 4, created: at('07T23:59'), jobs: [{ ended: at('08T00:09') }] },
    {
      ...push,
      id: 92,
      number: 5,
      created: at('08T00:00'),
      unread: { from: at('08T00:00'), to: at('08T00:10') },
      jobs: [],
    },
  ]
  const { period, repositories } = facts(runs)
  expect(period.left).toEqual([{ day: '2026-12-08', why: 'jobs missing', repositories: ['acme/shop'] }])
  expect(repositories[0]?.pushes).toEqual(counts(3, { counted: 2, noJobs: 1 }))
})

describe('2.6: runs that began late', () => {
  test('of the pushes that count, those are told in which a run waited more than ten minutes for its beginning', () => {
    const run = (created: string, minutes: number, more: RunFields = {}): RunFields => ({
      created: at(created),
      jobs: [{ ready: at(created) + minutes * MINUTE }],
      ...more,
    })
    const cancelled = { jobs: [{ ready: at('07T12:20'), result: 'cancelled' as const }] }
    const queue = { event: 'merge_group', branchKind: 'merge queue' } as const
    const runs = [
      run('07T10:00', 0),
      run('07T11:00', 180),
      { created: at('07T12:00'), ...cancelled },
      run('07T13:00', 20, queue),
    ]
    const { pushes, mergeQueue } = ofRepository(facts(runs))
    expect(pushes).toEqual(counts(3, { counted: 2, startedLate: 1, cancelled: 1 }))
    expect(mergeQueue.states).toEqual(counts(1, { startedLate: 1 }))
  })
})

test('2.6: of the pushes that count, those are told in which a run with a required job was repeated', () => {
  const pushed = (push: number, created: string, more: RunFields = {}): RunFields => {
    const begin = at(created)
    return {
      id: push,
      push,
      number: push,
      created: begin,
      jobs: [{ ready: begin, ended: begin + 5 * MINUTE }],
      ...more,
    }
  }
  /** The same run, and so many more attempts an hour later. */
  const repeated = (run: RunFields, times = 1): RunFields[] => {
    const arrives = (run.created ?? 0) + 60 * MINUTE
    const later = { arrives, jobs: [{ ready: arrives, ended: arrives + 20 * MINUTE }] }
    return [run, ...Array.from({ length: times }, (_, i) => ({ ...run, ...later, attempt: i + 2 }))]
  }
  const docs = { workflowId: 20, jobs: [{ name: 'docs', ready: at('07T12:00'), ended: at('07T12:01') }] }
  const stopped = { jobs: [{ ready: at('07T13:00'), ended: at('07T13:01'), result: 'cancelled' as const }] }
  const queue = { event: 'merge_group', branchKind: 'merge queue' } as const
  const runs = [
    ...repeated(pushed(1, '07T10:00')),
    ...repeated(pushed(2, '07T11:00'), 3),
    pushed(3, '07T12:00'),
    ...repeated(pushed(4, '07T12:00', { ...docs, push: 3 })),
    ...repeated(pushed(5, '07T13:00', stopped)),
    ...repeated(pushed(6, '07T14:00', queue)),
  ]
  const { pushes, usualMinutes, mergeQueue } = ofRepository(facts(runs))
  expect(pushes).toEqual(counts(4, { counted: 3, cancelled: 1, repeated: 2 }))
  expect(usualMinutes).toEqual(recorded(5))
  expect(mergeQueue.states).toEqual(counts(1, { repeated: 1 }))
})

describe('7: tests of the data', () => {
  test('enough days and enough pull requests', () => {
    const days = Array.from({ length: 10 }, () => [10])
    const LONG = [{ from: 0, to: at('07T00:00') + 60 * DAY }]
    expect(facts(pullRequests(...days), { read: [LONG] }).tests).toEqual([
      { name: 'history complete', passed: true, runs: 10, deletedRuns: 0, unsure: [] },
      { name: 'enough days', passed: true, needed: 10 },
      { name: 'required jobs known', passed: true, repository: 'acme/shop', needed: 10 },
    ])
    expect(facts(pullRequests(...days.slice(1)), { read: [LONG] }).tests.map(({ passed }) => passed)).toEqual([
      true,
      false,
      false,
    ])
  })
  test('without any pull request or state of the queue no required jobs are needed, unless a name is wrong', () => {
    const team = pullRequests(...same(10, 1).map((minutes) => [minutes]))
    const nightly = (repository: number) =>
      team.map((run): RunFields => ({ ...run, repository, workflowId: 20 + repository, event: 'schedule' }))
    const runs = [...team, ...nightly(1), ...nightly(2), ...nightly(3)].map((run, i): RunFields => {
      return { ...run, id: i + 1, number: (i % team.length) + 1 }
    })
    const queue = { event: 'merge_group', branchKind: 'merge queue' } as const
    const inQueue = [3, 4, 5].map((repository): RunFields => {
      return { ...team[3], ...queue, id: 90 + repository, number: 1, repository }
    })
    const names = ['acme/shop', 'acme/a', 'acme/b', 'acme/c', 'acme/d', 'acme/e']
    const doneWhen = [['test'], null, ['test'], ['tset'], ['test'], null]
    const { tests } = facts([...runs, ...inQueue], { doneWhen }, names)
    const passed = tests.flatMap((one) => (one.name === 'required jobs known' ? [[one.repository, one.passed]] : []))
    expect(passed).toEqual([
      ['acme/shop', true],
      ['acme/a', true],
      ['acme/b', true],
      ['acme/c', false],
      // only the queue tested something here, and ten pull requests are not needed
      ['acme/d', true],
      // without doneWhen nobody knows how long that took
      ['acme/e', false],
    ])
  })
  test('a holiday does not make the history incomplete', () => {
    const result = facts(pullRequests(same(9, 5), same(2, 5), same(9, 5)))
    expect(result.period.left).toEqual([{ day: '2026-12-08', why: 'few pull requests', repositories: [] }])
    expect(result.tests[0]).toMatchObject({ name: 'history complete', passed: true })
  })

  describe('missing runs that are too few on every single day', () => {
    /** Three runs a day in each repository. Those for which `isGone` is true are missing. */
    const team = (repositories: number, isGone: (run: number, day: number) => boolean): RunFields[] =>
      pullRequests(...same(10, 3).map((count) => same(count, 5))).flatMap(({ created = 0 }, i) =>
        isGone(i % 3, Math.floor(i / 3))
          ? []
          : Array.from({ length: repositories }, (_, repository) => ({
              id: 100 * i + repository + 1,
              repository,
              workflowId: 10 + repository,
              number: i + 1,
              created: created + repository * SECOND,
            })),
      )
    const LONG = [{ from: 0, to: at('07T00:00') + 60 * DAY }]
    const names = ['acme/a', 'acme/b']
    const complete = (runs: RunFields[], more: Input = {}) => {
      const { tests, period } = facts(runs, { read: names.map(() => LONG), ...more }, names)
      return { ...tests[0], days: period.days.length }
    }
    test('together they are too many, and every day still counts', () => {
      // of 60 runs the second one of every day is gone, in both repositories
      expect(complete(team(2, (run) => run === 1))).toEqual({
        name: 'history complete',
        passed: false,
        runs: 60,
        deletedRuns: 20,
        unsure: [],
        days: 10,
      })
    })
    test('not more than 2%, or a single one, can have other reasons', () => {
      const onFifthDay = (run: number, day: number) => run === 1 && day === 4
      expect(complete(team(2, onFifthDay))).toMatchObject({ passed: false, runs: 60, deletedRuns: 2 })
      const single = [...team(1, onFifthDay), ...team(2, () => false).filter(({ repository }) => repository === 1)]
      expect(complete(single)).toMatchObject({ passed: true, runs: 60, deletedRuns: 1 })
    })
    test('a gap between two days counts once', () => {
      // the last run of the third day
      const runs = team(2, (run, day) => run === 2 && day === 2)
      expect(complete(runs)).toMatchObject({ runs: 60, deletedRuns: 2, days: 10 })
    })
    test('only those of the days that count', () => {
      const runs = team(2, (run) => run === 1)
      expect(complete(runs, { from: '2026-12-14' })).toMatchObject({ runs: 30, deletedRuns: 10, days: 5 })
    })
    test('runs of a weekend that nobody has read are not deleted', () => {
      const monday = at('14T00:00')
      const runs = team(2, () => false).map((run) => ({
        ...run,
        number: (run.number ?? 0) + ((run.created ?? 0) < monday ? 0 : 5),
      }))
      const read = [
        { from: 0, to: at('12T00:00') },
        { from: monday, to: at('30T00:00') },
      ]
      expect(complete(runs, { read: names.map(() => read) })).toMatchObject({ passed: true, deletedRuns: 0, days: 10 })
      expect(complete(runs)).toMatchObject({ passed: false, days: 8 })
    })
    test('a run that was repeated is one', () => {
      const runs = team(2, (run) => run === 1).flatMap((run) => [
        run,
        { ...run, attempt: 2, arrives: (run.created ?? 0) + MINUTE },
      ])
      expect(complete(runs)).toMatchObject({ runs: 60, deletedRuns: 20 })
    })
    test('a run whose jobs are gone is missing too (1.6)', () => {
      const runs = team(2, () => false).map((run) => ({ ...run, lost: run.number === 5 || run.number === 11 }))
      expect(complete(runs)).toMatchObject({ passed: false, runs: 60, deletedRuns: 4 })
    })
    test('a run that lost only the jobs of its repetition is one missing run, and not a saved one too (1.6)', () => {
      const all = team(2, () => false)
      const again = all
        .filter(({ number }) => number === 5)
        .map((run) => ({ ...run, attempt: 2, arrives: (run.created ?? 0) + MINUTE, lost: true }))
      expect(complete([...all, ...again])).toMatchObject({ passed: false, runs: 60, deletedRuns: 2 })
    })
  })

  describe('a repository had earlier runs, but so few since that probably nobody worked there', () => {
    // acme/shop has five runs on each of 20 working days, acme/tools has two on the last of them, with high numbers
    const shop = pullRequests(...same(20, 5).map((count) => same(count, 5)))
    const friday = at('07T09:00') + 25 * DAY
    const tools = [57, 58].map((number): RunFields => ({
      id: 9000 + number,
      repository: 1,
      workflowId: 20,
      number,
      created: friday + number * MINUTE,
    }))
    const LONG = [{ from: at('07T00:00') - DAY, to: at('07T00:00') + 60 * DAY }]
    const unsure = (input: Input = {}) => {
      const result = facts([...shop, ...tools], { read: [LONG, LONG], ...input }, ['acme/shop', 'acme/tools'])
      const [complete] = result.tests
      if (complete?.name !== 'history complete') throw new Error('another test')
      return [result.period.days.length, complete.passed, complete.unsure]
    }
    test('all days count, and it is named', () => {
      expect(unsure()).toEqual([20, true, ['acme/tools']])
    })
    test('not if only days after its first run count, or days that were read in time', () => {
      expect(unsure({ from: '2027-01-01' })).toEqual([1, true, ['acme/tools']])
      const monday = { id: 9999, created: friday + 3 * DAY, number: 101 }
      const later = aHistory([...shop, monday, ...tools], ['acme/shop', 'acme/tools'])
      expect(unsure({ history: later, from: '2027-01-04' })).toEqual([1, true, []])
      const everyDay = Array.from({ length: 40 }, (_, i) => at('07T00:00') + i * DAY).map((to) => ({
        from: at('07T00:00') - DAY,
        to,
        at: to,
      }))
      expect(unsure({ read: [LONG, everyDay] })).toEqual([20, true, []])
    })
  })
})

describe('6.2: teams that also work on weekends', () => {
  // Monday, 7 December to Tuesday, 22 December
  const team = (weekends: Record<string, number>, perDay = 6) => [
    ...pullRequests(...same(12, perDay).map((count) => same(count, 5))),
    ...Object.entries(weekends).flatMap(([day, count]) =>
      Array.from({ length: count }, (_, i): RunFields => ({ created: at(`${day}T10:00`) + i * MINUTE })),
    ),
  ]
  const weekends = (runs: RunFields[], input: Input = {}) => facts(runs, input).period.weekends
  test('Saturdays and Sundays each by themselves', () => {
    expect(weekends(team({ 13: 5, 20: 7 }))).toEqual({ saturdays: 0, sundays: 2, pushes: 12 })
    expect(weekends(team({ 12: 5, 19: 5, 13: 1 }))).toEqual({ saturdays: 2, sundays: 0, pushes: 10 })
    expect(weekends(team({ 12: 5, 19: 5, 13: 7, 20: 7 }))).toEqual({ saturdays: 2, sundays: 2, pushes: 24 })
  })
  test('from a third of the usual number on, by the middle one', () => {
    expect(weekends(team({ 13: 2, 20: 2 }))).toEqual({ saturdays: 0, sundays: 2, pushes: 4 })
    expect(weekends(team({ 13: 1, 20: 1 }))).toBeUndefined()
    // the lower one of two is the middle one
    expect(weekends(team({ 13: 1, 20: 30 }))).toBeUndefined()
    expect(weekends(team({}))).toBeUndefined()
  })
  test('not with fewer than three pull requests on a usual day', () => {
    expect(weekends(team({ 13: 2, 20: 2 }, 2))).toBeUndefined()
    expect(weekends(team({ 13: 1, 20: 1 }, 3))).toEqual({ saturdays: 0, sundays: 2, pushes: 2 })
  })
  test('only complete days between the first and the last one that count', () => {
    const runs = team({ 13: 6, 20: 6 })
    expect(weekends(runs, { from: '2026-12-14' })).toEqual({ saturdays: 0, sundays: 1, pushes: 6 })
    const read = [
      { from: 0, to: at('13T00:00') },
      { from: at('14T00:00'), to: at('30T00:00') },
    ]
    expect(weekends(runs, { read: [read] })).toEqual({ saturdays: 0, sundays: 1, pushes: 6 })
  })
})

describe('7: days that were not read, and repositories without history', () => {
  test('days after the last import are named', () => {
    const { period, tests } = facts(pullRequests([10], [10], [10]), { read: [[{ from: 0, to: at('08T12:00') }]] })
    expect(period).toEqual({
      days: ['2026-12-07'],
      left: [
        { day: '2026-12-08', why: 'not read', repositories: ['acme/shop'] },
        { day: '2026-12-09', why: 'not read', repositories: ['acme/shop'] },
      ],
      saved: { from: '2026-12-07', to: '2026-12-07' },
    })
    expect(tests[0]).toEqual({ name: 'history complete', passed: false, runs: 1, deletedRuns: 0, unsure: [] })
  })
  test('of several repositories the last day that was read of one of them is saved', () => {
    const read = [[{ from: 0, to: at('08T12:00') }], [{ from: 0, to: at('30T00:00') }]]
    const { period } = facts(pullRequests([10], [10], [10]), { read }, ['acme/shop', 'acme/api'])
    expect([period.saved?.to, period.left.length]).toEqual(['2026-12-09', 2])
  })
  test('days before the first one are named, but nobody can bring them back', () => {
    const { period, tests } = facts(
      pullRequests([10], [10], [10]).map((run, i) => ({ ...run, number: i === 0 ? 50 : 70 + i })),
      { read: [[{ from: 0, to: at('30T00:00') }]] },
    )
    expect(period).toMatchObject({
      days: ['2026-12-09'],
      left: [],
      earlier: [
        { day: '2026-12-07', why: 'runs missing', repositories: ['acme/shop'] },
        { day: '2026-12-08', why: 'runs missing', repositories: ['acme/shop'] },
      ],
    })
    expect(tests[0]).toMatchObject({ name: 'history complete', passed: true })
  })
  test('a repository of which nothing is saved', () => {
    const input = { withoutHistory: ['acme/api'] }
    expect(facts(pullRequests([10], [10]), input).tests[0]).toMatchObject({ name: 'history complete', passed: false })
  })
})

describe('6.7: jobs that never ended', () => {
  test('are in no number of a later day', () => {
    const old: RunFields = {
      created: at('07T09:00'),
      jobs: [
        { ready: at('07T09:00'), started: null, ended: null, open: 'queued' },
        { ready: at('07T09:00'), started: at('07T09:01'), ended: null, open: 'in_progress' },
      ],
    }
    const { period, pools } = facts([old, ...pullRequests([10], [10], [10])])
    expect(period.days).toEqual(['2026-12-08', '2026-12-09'])
    expect(pools[0]?.days.map(({ mostAtOnce }) => mostAtOnce)).toEqual([1, 1])
    expect(pools[0]?.hours.some(({ waiting }) => waiting > 0)).toBe(false)
  })
})

describe('6.2: only days with the servers of today', () => {
  test('days up to the first entry of servers do not count: before it the runners were others', () => {
    const servers = [
      { from: '2026-12-08', count: 4 },
      { from: '2026-12-10', count: 5 },
    ]
    const result = facts(pullRequests([10], [10], [10], [10]), { pools: [aPool({ servers })] })
    expect(result.period).toMatchObject({ days: ['2026-12-09', '2026-12-10'], left: [], after: '2026-12-08' })
  })
  test('of several pools the latest one', () => {
    const pools = [
      aPool({ name: 'big', labels: ['big'], servers: [{ from: '2026-12-08', count: 1 }] }),
      aPool({ servers: [{ from: '2026-12-07', count: 4 }] }),
      aPool({ name: 'old', labels: ['old'], servers: [{ from: null, count: 1 }] }),
    ]
    expect(facts(pullRequests([10], [10], [10]), { pools }).period.after).toBe('2026-12-08')
  })
  test('--from and --to', () => {
    const asked = { from: '2026-12-08', to: '2026-12-09' }
    const { period } = facts(pullRequests([10], [10], [10], [10]), asked)
    expect(period).toEqual({
      ...asked,
      days: ['2026-12-08', '2026-12-09'],
      left: [],
      saved: { from: '2026-12-07', to: '2026-12-10' },
    })
  })
})

describe('6.7: every pool by itself', () => {
  const day = (jobs: JobFields[]): RunFields => ({ created: at('07T10:00'), jobs })
  test('jobs that wait for GitHub do not look like jobs that wait for the own servers', () => {
    const hosted: JobFields = { where: 'github', labels: ['macos-15'] }
    const result = facts([
      day([job('test', '07T10:00', '10:00', '10:05'), job('ios', '07T10:00', '10:30', '10:40', hosted)]),
    ])
    expect(result.pools.map(({ kind, hours }) => [kind, hours[10]?.waiting])).toEqual([
      ['entered', 0],
      ['github', 0.5],
    ])
  })
  test('a name of jobs that ran on two pools has a row for each of them', () => {
    const result = facts([
      day([job('test', '07T10:00', '10:00', '10:05'), job('test', '07T10:00', '10:01', '10:21', { where: 'github' })]),
    ])
    expect(result.jobs.map(({ name, pool, jobs, runMinutes }) => [name, pool.kind, jobs, runMinutes])).toEqual([
      ['test', 'github', 1, 20],
      ['test', 'entered', 1, 5],
    ])
  })
})

describe('6.7: jobs that never got a runner', () => {
  const never = (ready: string, ended: string, more: JobFields = {}): JobFields => ({
    ...job('test', ready, ended, ended),
    started: null,
    result: 'cancelled',
    ...more,
  })
  const of = (...jobs: JobFields[]) => {
    const { pools, jobs: names } = facts([{ created: at('07T10:00'), jobs }])
    const [pool] = pools
    if (!pool) throw new Error('no pool')
    return { ...pool, hours: pool.hours.filter(({ waiting }) => waiting > 0), waitMinutes: names[0]?.waitMinutes }
  }
  test('are counted, but are not in the usual wait: a runner would have come later', () => {
    const ran = job('test', '07T10:00', '10:30', '10:40')
    const gaveUp = [never('07T10:00', '10:04'), never('07T10:00', '10:06')]
    expect(of(ran, ...gaveUp)).toMatchObject({
      jobs: 3,
      neverRan: 2,
      usualWaitSeconds: recorded(30 * 60),
      nineOfTenWaitSeconds: recorded(30 * 60),
    })
  })
  test('but they did wait, so their minutes and hours stay', () => {
    const ran = job('test', '07T10:00', '10:30', '10:40')
    expect(of(ran, never('07T10:00', '10:30'))).toMatchObject({
      waitMinutes: 60,
      hours: [{ hour: 10, waiting: 1 }],
    })
  })
  test('if no job got one there is no usual wait', () => {
    expect(of(never('07T10:00', '10:30'))).toMatchObject({
      neverRan: 1,
      usualWaitSeconds: none,
      nineOfTenWaitSeconds: none,
      hours: [{ hour: 10, waiting: 0.5 }],
    })
  })
  test('a job that still waits, or that never could start, is none of them', () => {
    const waits: JobFields = { ...never('07T10:00', '10:30'), ended: null, result: 'other', open: 'waiting' }
    const early = never('07T10:00', '10:30', { ready: null })
    expect(of(job('test', '07T10:00', '10:01', '10:02'), waits, early).neverRan).toBe(0)
  })
})

describe('2.8: jobs without a pool', () => {
  const ran = (...jobs: JobFields[]) => facts([{ jobs }]).withoutPool
  const big: JobFields = { name: 'big', labels: ['big'], where: 'larger' }
  test('their labels, the set with most jobs first', () => {
    expect(ran({}, big, { ...big, name: 'other' }, { labels: ['arm64', 'linux'] })).toEqual({
      labels: [
        { labels: ['big'], jobs: 2 },
        { labels: ['arm64', 'linux'], jobs: 1 },
      ],
      unclear: 0,
    })
  })
  test('labels do not help if GitHub does not say where a job ran', () => {
    expect(ran({}, { where: 'unclear' }, { where: 'unclear', labels: ['big'] })).toEqual({ labels: [], unclear: 2 })
  })
  test('a job that never got a runner has its labels in the list if they fit no pool', () => {
    const never: JobFields = { name: 'big', started: null }
    expect(ran(big, big, { ...never, labels: ['misspelt'] }, { ...never, labels: ['big'] })).toEqual({
      labels: [
        { labels: ['big'], jobs: 3 },
        { labels: ['misspelt'], jobs: 1 },
      ],
      unclear: 0,
    })
    // its labels fit a pool, whatever the others of its name had
    const { pools, withoutPool } = facts([{ jobs: [big, big, never] }])
    expect(pools.map(({ kind, jobs }) => [kind, jobs])).toEqual([
      ['entered', 1],
      ['no pool', 2],
    ])
    expect(withoutPool.labels).toEqual([{ labels: ['big'], jobs: 2 }])
  })
  test('a job that cannot be told joins two pools only in the time of the report', () => {
    const pools = ['a', 'b'].map((name) => aPool({ name, runnerNames: new Map([[name, [`${name}-*`]]]) }))
    const on = (time: string, runner: string): RunFields => ({ created: at(time), jobs: [{ runner }] })
    const runs = [on('07T10:00', 'x'), on('08T10:00', 'a-1'), on('09T10:00', 'b-1')]
    const names = (from: string) => facts(runs, { pools, from }).pools.map((pool) => pool.names)
    expect([names('2026-12-08'), names('2026-12-07')]).toEqual([[['a'], ['b']], [['a', 'b']]])
  })
  test('only of the days that count', () => {
    const runs = [{ created: at('04T10:00') }, { created: at('05T10:00'), jobs: [big] }, { created: at('07T10:00') }]
    expect(facts(runs).withoutPool).toEqual({ labels: [], unclear: 0 })
  })
})

describe('6.7: jobs with most minutes', () => {
  test('the same name in another workflow, or in another repository, is another job', () => {
    const other = { workflow: '.github/workflows/nightly.yml', workflowId: 11 }
    const runs = [{}, other, { repository: 1, workflowId: 12 }, { number: 2, jobs: [{ name: 'test (2)' }] }]
    const { jobs } = facts(runs, {}, ['acme/shop', 'acme/api'])
    expect(jobs.map((row) => [row.repository, row.workflow, row.name, row.jobs])).toEqual([
      ['acme/shop', '.github/workflows/ci.yml', 'test', 2],
      ['acme/shop', '.github/workflows/nightly.yml', 'test', 1],
      ['acme/api', '.github/workflows/ci.yml', 'test', 1],
    ])
  })
})

describe('6.7: what lies outside of the period is in no number', () => {
  test('pull requests, merge queue, jobs, and those that are left out', () => {
    const queue = { event: 'merge_group', branchKind: 'merge queue' } as const
    const onDay = (day: string, id: number): RunFields[] => {
      const created = at(`${day}T10:00`)
      const never: JobFields = { name: 'deploy', ready: null, started: null, ended: created, result: 'cancelled' }
      return [
        { id, number: id, created, jobs: [{}, never], skips: [{ name: 'lint' }] },
        { id: id + 1, number: id + 1, created: created + MINUTE, ...queue },
      ]
    }
    const history = aHistory([...onDay('07', 1), ...onDay('08', 3), ...onDay('09', 5)], ['acme/shop'])
    history.copies.push(at('07T10:00'), at('08T10:00'), at('09T10:00'))
    const result = facts([], { history, from: '2026-12-08', to: '2026-12-08' })
    expect(ofRepository(result)).toMatchObject({ pushes: { all: 1 }, mergeQueue: { states: { all: 1 } } })
    expect(result.pools[0]).toMatchObject({ jobs: 2, runMinutes: 2 })
    expect(result.jobs).toMatchObject([{ name: 'test', jobs: 2 }])
    const otherDays = { jobs: 0, runMinutes: 0 }
    expect(result.leftOut).toEqual({ skipped: 1, copies: 1, neverReady: 1, otherDays })
  })
  test('jobs of weekends and of days that do not count are only counted, between the first and the last day', () => {
    const minutes = (day: string, ...times: number[]): RunFields => ({
      created: at(`${day}T10:00`),
      jobs: times.map((time) => ({
        ready: at(`${day}T10:00`),
        started: at(`${day}T10:00`),
        ended: at(`${day}T10:00`) + time * MINUTE,
      })),
    })
    const runs = [
      minutes('03', 1),
      minutes('04', 2),
      minutes('05', 4, 8),
      minutes('07', 16),
      minutes('08', 32),
      minutes('09', 64),
    ]
    // Friday and Tuesday count, Monday was not read
    const read = [
      [
        { from: 0, to: at('07T00:00') },
        { from: at('08T00:00'), to: at('30T00:00') },
      ],
    ]
    const { period, pools, leftOut } = facts(runs, { read, from: '2026-12-04', to: '2026-12-08' })
    expect(period.days).toEqual(['2026-12-04', '2026-12-08'])
    expect(pools[0]).toMatchObject({ jobs: 2, runMinutes: 34 })
    expect(leftOut.otherDays).toEqual({ jobs: 3, runMinutes: 28 })
  })
  test('weekends before the first and after the last day, and those that were not read', () => {
    // Mondays to Mondays, with a pull request on each Saturday in between
    const runs = [
      ...pullRequests([10], [10], [10], [10], [10], [10], [10], [10], [10], [10], [10]),
      ...['12', '19'].map((day) => ({ created: at(`${day}T10:00`) })),
    ]
    const weekends = (input: Input = {}) => ofRepository(facts(runs, input)).weekend.counted
    expect(weekends()).toBe(2)
    expect(weekends({ from: '2026-12-14' })).toBe(1)
    expect(weekends({ from: '2026-12-07', to: '2026-12-18' })).toBe(1)
    const read = [
      { from: 0, to: at('12T00:00') },
      { from: at('13T00:00'), to: at('30T00:00') },
    ]
    expect(weekends({ read: [read] })).toBe(1)
  })
})

describe('6.7: usual, and 9 of 10', () => {
  test('of the merge queue and of the weekend', () => {
    const times = [1, 1, 1, 1, 1, 1, 1, 1, 30, 30]
    const on = (day: string, more: RunFields) =>
      times.map((minutes, i) => {
        const created = at(`${day}T10:00`) + i * MINUTE
        return { created, jobs: [{ started: created, ended: created + minutes * MINUTE }], ...more }
      })
    const queue = on('07', { event: 'merge_group', branchKind: 'merge queue' })
    const runs = [...queue, ...on('12', {}), { created: at('07T09:00') }, { created: at('14T09:00') }]
    const { mergeQueue, weekend } = ofRepository(facts(runs))
    const expected = { usualMinutes: recorded(1), nineOfTenMinutes: recorded(30) }
    expect(mergeQueue).toEqual({ states: counts(10), ...expected })
    expect(weekend).toEqual({ counted: 10, ...expected })
  })
})

describe('2.7: the merge queue', () => {
  const queue = { event: 'merge_group', branchKind: 'merge queue' } as const
  const merge = (push: number, minutes: number, more: Partial<RunFields> = {}): RunFields => ({
    ...queue,
    push,
    number: push + 1,
    created: at('07T10:00') + push * MINUTE,
    jobs: [{ ended: at('07T10:00') + (push + minutes) * MINUTE }],
    ...more,
  })
  test('the workflows of one merge are one, and without doneWhen there are no minutes', () => {
    const short = (push: number) => merge(push, 1, { workflowId: 20, number: push })
    const runs = [{ created: at('07T09:00') }, merge(1, 16), short(1), merge(2, 18), short(2)]
    const { mergeQueue } = ofRepository(facts(runs))
    expect(mergeQueue).toEqual({ states: counts(2), usualMinutes: recorded(16), nineOfTenMinutes: recorded(18) })
    const missing = { missing: 'doneWhen is missing' }
    expect(ofRepository(facts(runs, { doneWhen: [null] })).mergeQueue).toMatchObject({
      states: { all: 2, counted: missing },
      usualMinutes: missing,
      nineOfTenMinutes: missing,
    })
  })
  test('states that do not count have the reasons of pull requests', () => {
    const cancelled = { jobs: [{ result: 'cancelled' as const }] }
    const runs = [{ created: at('07T09:00') }, merge(1, 16), merge(2, 1, cancelled), merge(3, 1, cancelled)]
    expect(ofRepository(facts(runs)).mergeQueue.states).toEqual(counts(3, { counted: 1, cancelled: 2 }))
  })
})

test('most at once counts a job that began the day before, also on a day that does not count', () => {
  const long = (from: string, to: string): JobFields => ({
    name: 'nightly',
    ready: at(from),
    started: at(from),
    ended: at(to),
  })
  const runs: RunFields[] = [
    { created: at('07T09:00') },
    { created: at('08T22:00'), jobs: [long('08T22:00', '09T03:00'), long('08T22:00', '09T02:00')] },
    { created: at('09T09:00') },
  ]
  const result = facts(runs, { from: '2026-12-09' })
  expect(result.pools[0]).toMatchObject({ jobs: 1, days: [{ day: '2026-12-09', mostAtOnce: 2 }] })
})

test('a pool without jobs is there with 0, so that a wrong label is seen', () => {
  const result = facts([{}], { pools: [aPool({ name: 'wrong', labels: ['linus'] })] })
  expect(result.pools).toMatchObject([
    { names: ['wrong'], kind: 'entered', jobs: 0, usualWaitSeconds: none },
    { names: [], kind: 'no pool', jobs: 1 },
  ])
})
