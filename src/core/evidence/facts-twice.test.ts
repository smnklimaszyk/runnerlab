import * as fc from 'fast-check'
import { expect, test } from 'vitest'
import { aHistory, aPool, aReading, at, DAY, type JobFields, MINUTE, type RunFields } from '../../../test/history.ts'
import { calendar } from '../../cli/calendar.ts'
import type { PoolSettings, Result, Value } from '../contract.ts'
import { recordedFacts } from './facts.ts'

// The facts of invented companies are calculated a second time, from what happened there and not from the records. This
// shares no code with the program, so a mistake would have to be made twice.

const number = (value: Value | undefined) => (value && 'low' in value ? value.low : null)
/** The value below which 9 of 10 are, or half of them: the first that so many reach. */
function reached(values: readonly number[], share: number): number | null {
  for (const candidate of values.toSorted((a, b) => a - b))
    if (values.filter((value) => value <= candidate).length >= share * values.length - 1e-9) return candidate
  return null
}

function factsOf(company: {
  runs: RunFields[]
  repositories: string[]
  doneWhen: (string[] | null)[]
  pools: PoolSettings[]
  first: number
  length: number
  timeZone: string
  from?: string
}): Result {
  const { runs, repositories, doneWhen, pools, first, length, timeZone, from } = company
  return recordedFacts({
    history: aHistory(runs, repositories),
    doneWhen,
    read: aReading(repositories.map(() => [{ from: 0, to: first + 1000 * DAY }])),
    pools,
    days: calendar(first, first + length, timeZone),
    timeZone,
    from,
    runnerlab: { version: '0.1.0', date: '2026-12-31' },
    withoutHistory: [],
  })
}

// ---------------------------------------------------------------------------------------------------------------------
// Runners: minute after minute.

/** Five working days in Cairo. On Thursday, 29 October 2026, the clocks went back at midnight, so it had 25 hours. */
const WEEK = Date.parse('2026-10-26T00:00:00+03:00')
const DAYS = 5
const DAY_MINUTES = 24 * 60
const CLOCKS_BACK = 4 * DAY_MINUTES
const MINUTES = DAYS * DAY_MINUTES + 60
/** All times are whole minutes since the first midnight. */
const time = (minute: number) => WEEK + minute * MINUTE
const onTheClock = (minute: number) => (minute < CLOCKS_BACK ? minute : minute - 60)
const dayOf = (minute: number) => Math.floor(onTheClock(minute) / DAY_MINUTES)
const hourOf = (minute: number) => Math.floor((onTheClock(minute) % DAY_MINUTES) / 60)

interface InventedJob {
  name: string
  /** Minutes until it could start, that it waited and that it ran. */
  after: number
  wait: number
  runs: number
  /** What became of it. If it was given up, it had only waited. */
  fate: 'ended' | 'given up' | 'still waits'
}
interface InventedRun {
  repository: number
  created: number
  jobs: InventedJob[]
  /** Somebody repeated it, so many minutes later. */
  again: { after: number; jobs: InventedJob[] } | null
  skipped: number
}

const inventedJobs = fc.array(
  fc.record({
    name: fc.constantFrom(
      'test (own 1)',
      'test (own 2)',
      'lint (own)',
      'test (hosted)',
      'docs (hosted)',
      'test (moves)',
    ),
    after: fc.integer({ min: 0, max: 30 }),
    // a job that waited longer than 25 hours did not wait for a runner
    wait: fc.oneof({ weight: 12, arbitrary: fc.integer({ min: 0, max: 200 }) }, fc.constantFrom(1500, 1501)),
    runs: fc.integer({ min: 1, max: 300 }),
    fate: fc.oneof(
      { weight: 40, arbitrary: fc.constant('ended' as const) },
      { weight: 4, arbitrary: fc.constant('given up' as const) },
      fc.constant('still waits' as const),
    ),
  }),
  { minLength: 1, maxLength: 4 },
)
const inventedRuns: fc.Arbitrary<InventedRun[]> = fc.array(
  fc.record({
    repository: fc.integer({ min: 0, max: 1 }),
    created: fc.integer({ min: 0, max: MINUTES - 1 }),
    jobs: inventedJobs,
    again: fc.option(fc.record({ after: fc.integer({ min: 1, max: 2000 }), jobs: inventedJobs }), { freq: 4 }),
    skipped: fc.integer({ min: 0, max: 2 }),
  }),
  { minLength: 1, maxLength: 40 },
)

const toRuns = (company: readonly InventedRun[]): RunFields[] => {
  const numbers = [0, 0]
  return company
    .toSorted((a, b) => a.created - b.created)
    .flatMap(({ repository, created, jobs, again, skipped }, i): RunFields[] => {
      numbers[repository] = (numbers[repository] ?? 0) + 1
      const place = { id: i + 1, repository, number: numbers[repository], workflowId: repository }
      const run = { ...place, event: 'schedule', created: time(created) }
      const skips = Array.from({ length: skipped }, () => ({ at: time(created) }))
      const first = { ...run, jobs: jobs.map((job) => toJob(job, created)), skips }
      if (!again) return [first]
      const later = created + again.after
      return [first, { ...run, attempt: 2, arrives: time(later), jobs: again.jobs.map((job) => toJob(job, later)) }]
    })
}

/** Before this minute some jobs ran on the runners of GitHub, and since then on those of the company. */
const MOVE = 2 * DAY_MINUTES
const isOwn = (name: string, from: number) => name.includes('own') || (name.includes('moves') && from >= MOVE)

function toJob({ name, after, wait, runs, fate }: InventedJob, from: number): JobFields {
  const ready = time(from + after)
  const own = isOwn(name, from)
  const labels = own ? ['linux', 'self-hosted'] : ['ubuntu-latest']
  if (fate === 'still waits') return { name, labels, ready, started: null, ended: null, open: 'queued' }
  if (fate === 'given up')
    return { name, labels, ready, started: null, ended: ready + wait * MINUTE, result: 'cancelled' }
  const started = ready + wait * MINUTE
  return { name, labels, ready, started, ended: started + runs * MINUTE, where: own ? 'own' : 'github' }
}

test('counted minute by minute, the numbers of the runners are the same', async () => {
  await fc.assert(
    fc.property(inventedRuns, (company) => {
      const result = factsOf({
        runs: toRuns(company),
        repositories: ['acme/shop', 'acme/api'],
        doneWhen: [null, null],
        pools: [aPool({})],
        first: WEEK,
        length: MINUTES * MINUTE,
        timeZone: 'Africa/Cairo',
      })
      const chosen = result.period.days.map((day) => (Date.parse(day) - Date.parse('2026-10-26')) / DAY)
      const attempts = company.flatMap(({ repository, created, jobs, again }) => [
        { repository, from: created, jobs },
        ...(again ? [{ repository, from: created + again.after, jobs: again.jobs }] : []),
      ])
      // if a job still waits, the day of its run does not count, and the day on which it could start does not either
      const ofOpenJobs = attempts.flatMap(({ from, jobs }) =>
        jobs.flatMap(({ fate, after }) => (fate === 'still waits' ? [dayOf(from), dayOf(from + after)] : [])),
      )
      const unfinished = new Set(ofOpenJobs)
      expect(chosen).toEqual([0, 1, 2, 3, 4].filter((day) => !unfinished.has(day)))

      const all = attempts.flatMap(({ repository, from, jobs }) =>
        jobs.map((job) => ({
          ...job,
          repository,
          own: isOwn(job.name, from),
          ready: from + job.after,
          wait: job.fate === 'still waits' || job.wait > 1500 ? null : job.wait,
          start: from + job.after + job.wait,
          runs: job.fate === 'ended' ? job.runs : 0,
        })),
      )
      const sum = (values: readonly (number | null)[]) =>
        values.reduce<number>((total, value) => total + (value ?? 0), 0)
      // a job without a runner belongs to where others with its labels ran, and if none did, to where its labels fit
      const knowsGitHub = all.some(({ own, fate }) => !own && fate === 'ended')
      const poolOf = ({ own }: (typeof all)[0]) => (own ? 'entered' : knowsGitHub ? 'github' : 'no pool')
      for (const kind of ['entered', 'github', 'no pool'] as const) {
        const pool = result.pools.find((candidate) => candidate.kind === kind)
        const own = all.filter((job) => poolOf(job) === kind)
        const counted = own.filter((job) => chosen.includes(dayOf(job.ready)))
        expect(pool?.jobs ?? 0).toBe(counted.length)
        expect(pool?.runMinutes ?? 0).toBe(sum(counted.map(({ runs }) => runs)))
        expect(pool?.neverRan ?? 0).toBe(counted.filter(({ fate }) => fate === 'given up').length)
        const waits = counted.flatMap(({ fate, wait }) => (fate !== 'ended' || wait === null ? [] : wait * 60))
        expect(number(pool?.usualWaitSeconds)).toBe(reached(waits, 0.5))
        expect(number(pool?.nineOfTenWaitSeconds)).toBe(reached(waits, 0.9))

        const running = Array.from({ length: MINUTES }, () => 0)
        const waiting = Array.from({ length: MINUTES }, () => 0)
        const countIn = (minutes: number[], from: number, length: number) => {
          for (let minute = from; minute < Math.min(from + length, MINUTES); minute++)
            minutes[minute] = (minutes[minute] ?? 0) + 1
        }
        for (const job of own) {
          countIn(running, job.start, job.runs)
          countIn(waiting, job.ready, job.wait ?? 0)
        }
        const minutes = Array.from({ length: MINUTES }, (_, minute) => minute)
        for (const [i, day] of chosen.entries()) {
          const most = minutes.reduce((max, now) => (dayOf(now) === day ? Math.max(max, running[now] ?? 0) : max), 0)
          expect(pool?.days[i]?.mostAtOnce ?? 0).toBe(most)
        }
        for (let hour = 0; hour < 24; hour++) {
          const ofHour = minutes.filter((now) => hourOf(now) === hour && chosen.includes(dayOf(now)))
          const average = ofHour.length ? sum(ofHour.map((now) => waiting[now] ?? 0)) / ofHour.length : 0
          expect(Math.abs((pool?.hours[hour]?.waiting ?? 0) - average)).toBeLessThanOrEqual(0.0500001)
        }

        for (const repository of [0, 1])
          for (const family of ['test', 'lint', 'docs']) {
            const same = counted.filter((job) => job.repository === repository && job.name.startsWith(family))
            const row = result.jobs.find(
              (job) =>
                job.pool.kind === kind &&
                job.name === family &&
                job.repository === result.repositories[repository]?.name,
            )
            expect([row?.jobs ?? 0, row?.runMinutes ?? 0, row?.waitMinutes ?? 0]).toEqual([
              same.length,
              sum(same.map(({ runs }) => runs)),
              sum(same.map(({ wait }) => wait)),
            ])
          }
      }
      const skipped = company.filter(({ created }) => chosen.includes(dayOf(created))).map((run) => run.skipped)
      const between = all.filter(({ ready }) => {
        const day = dayOf(ready)
        return !chosen.includes(day) && chosen.some((other) => other < day) && chosen.some((other) => other > day)
      })
      const otherDays = { jobs: between.length, runMinutes: sum(between.map(({ runs }) => runs)) }
      expect(result.leftOut).toEqual({ skipped: sum(skipped), copies: 0, neverReady: 0, otherDays })
      const without = all.filter((job) => poolOf(job) === 'no pool' && chosen.includes(dayOf(job.ready))).length
      const labels = without > 0 ? [{ labels: ['ubuntu-latest'], jobs: without }] : []
      expect(result.withoutPool).toEqual({ labels, unclear: 0 })
    }),
    { numRuns: 150 },
  )
})

// ---------------------------------------------------------------------------------------------------------------------
// Pull requests: what happened after each push, as a person would tell it.

const MONDAY = at('07T00:00')
/** Six weeks. */
const LENGTH = 42

/**
 * All times are whole minutes since the push. `lint` and `test` are in one workflow, `e2e (1)` is in another. In a third
 * one, which not every company has, `gate` runs behind two jobs `unit`, whatever became of them.
 */
interface Story {
  day: number
  created: number
  /** Tested for the merge queue. */
  queue: boolean
  /** How long the first workflow waited for an approval before GitHub made its jobs. */
  held: number
  lint: number
  tests: [number, number]
  ci:
    | 'all green'
    | 'lint failed, so there were no tests'
    | 'stopped during the tests by a new push'
    | 'stopped during lint by a new push'
    | 'stopped before GitHub had made a job'
    | 'the tests had another name'
    | 'the tests wait for an approval'
    | 'still waits for an approval before its first job'
    | 'no jobs, because of a mistake in the file'
    | 'GitHub showed lint, but not the tests'
    | 'not started, because no code had changed'
  e2e: 'green' | 'not started' | 'skipped by a condition' | 'skipped as a whole'
  e2eMinutes: number
  unit: number
  gate:
    | 'after both were green'
    | 'after one had failed and stopped the other'
    | 'after a new push had stopped them'
    | 'after one had reached its time limit'
    | 'not started'
  /** A label was set: it started the workflow again and stopped the first run, or it started only a small job. */
  label: 'none' | 'starts everything again' | 'starts a small job'
  /** Something else started the first workflow once more, but by a condition GitHub skipped all of it. */
  startsForNothing: boolean
  repeated: boolean
  /** Of one pull request, or of one state of the queue. */
  branch: string
}
interface Company {
  /** In the order in which they happened. */
  stories: Story[]
  hasGate: boolean
}

const story: fc.Arbitrary<Omit<Story, 'day' | 'branch'> & { luck: number }> = fc.record({
  created: fc.integer({ min: 0, max: 1439 }),
  queue: fc.integer({ min: 0, max: 3 }).map((n) => n === 0),
  held: fc.oneof({ weight: 9, arbitrary: fc.constant(0) }, fc.constantFrom(10, 11, 90)),
  lint: fc.integer({ min: 3, max: 9 }),
  tests: fc.tuple(fc.integer({ min: 1, max: 60 }), fc.integer({ min: 1, max: 60 })),
  ci: fc.oneof(
    { weight: 20, arbitrary: fc.constant('all green' as const) },
    fc.constantFrom(
      'lint failed, so there were no tests' as const,
      'stopped during the tests by a new push' as const,
      'stopped during lint by a new push' as const,
      'stopped before GitHub had made a job' as const,
      'the tests had another name' as const,
      'the tests wait for an approval' as const,
      'still waits for an approval before its first job' as const,
      'no jobs, because of a mistake in the file' as const,
      'not started, because no code had changed' as const,
    ),
  ),
  e2e: fc.constantFrom('green', 'not started', 'skipped by a condition', 'skipped as a whole'),
  e2eMinutes: fc.integer({ min: 1, max: 90 }),
  unit: fc.integer({ min: 1, max: 90 }),
  gate: fc.oneof(
    { weight: 12, arbitrary: fc.constant('after both were green' as const) },
    fc.constantFrom(
      'after one had failed and stopped the other' as const,
      'after a new push had stopped them' as const,
      'after one had reached its time limit' as const,
    ),
  ),
  label: fc.oneof(
    { weight: 6, arbitrary: fc.constant('none' as const) },
    fc.constantFrom('starts everything again' as const, 'starts a small job' as const),
  ),
  startsForNothing: fc.integer({ min: 0, max: 4 }).map((n) => n === 0),
  repeated: fc.boolean(),
  luck: fc.integer({ min: 0, max: 9 }),
})
/** Only the workflow of `docs`. */
const NOTHING_ELSE = {
  ci: 'not started, because no code had changed',
  e2e: 'not started',
  gate: 'not started',
  label: 'none',
  startsForNothing: false,
} as const
/** Quiet companies, others, and some in which every day has more than 30 pull requests that count. */
const companies: fc.Arbitrary<Company> = fc
  .constantFrom({ days: 1, least: 0, most: 3 }, { days: 25, least: 0, most: 25 }, { days: LENGTH, least: 75, most: 85 })
  .chain(({ days, least, most }) => {
    const ofDay = fc.array(story, { minLength: least, maxLength: most, size: 'max' })
    const someDay = fc.integer({ min: 0, max: LENGTH - 1 })
    const never = { weight: 3, arbitrary: fc.constant(LENGTH) }
    return fc.record({
      days: fc.array(ofDay, { minLength: days, maxLength: LENGTH, size: 'max' }),
      /** Since this day the tests have another name. */
      renamed: fc.oneof(never, someDay),
      /** The days on which the workflow of `e2e (1)` was added and deleted. */
      added: fc.oneof({ weight: 2, arbitrary: fc.constant(0) }, someDay),
      deleted: fc.oneof(never, someDay),
      /** Since this day `e2e (1)` only runs for the merge queue. */
      moved: fc.oneof(never, someDay),
      hasGate: fc.boolean(),
      /** The day on which all workflows with required jobs were deleted. */
      emptied: fc.oneof({ ...never, weight: 9 }, someDay),
      /** So many of ten stories only tell that the last pull request was closed. */
      closed: fc.constantFrom(0, 3, 6),
      /** On these days GitHub did not show all jobs of some runs. */
      hidden: fc.oneof({ weight: 2, arbitrary: fc.constant<number[]>([]) }, fc.array(someDay, { maxLength: 3 })),
    })
  })
  .map(({ days, renamed, added, deleted, moved, hasGate, emptied, closed, hidden }) => {
    const all = days.flatMap((ofDay, day) => ofDay.map((one) => ({ ...one, day })))
    let request = 'opened before the history'
    const stories = all
      .toSorted((a, b) => a.day - b.day || a.created - b.created)
      .map(({ luck, ...one }, i): Story => {
        const { day, queue } = one
        const closes = !queue && luck < closed
        // the others are new pull requests, or once more the last one
        if (!queue && !closes && luck < 8) request = `request ${i}`
        const branch = queue ? `state ${i}` : request
        if (closes || day >= emptied) return { ...one, ...NOTHING_ELSE, branch }
        const isGreen = one.ci === 'all green'
        const ci =
          isGreen && hidden.includes(day) && luck > 6
            ? 'GitHub showed lint, but not the tests'
            : isGreen && day >= renamed
              ? 'the tests had another name'
              : one.ci
        const hasE2e = day >= added && day < deleted && (queue || day < moved)
        return { ...one, branch, ci, e2e: hasE2e ? one.e2e : 'not started', gate: hasGate ? one.gate : 'not started' }
      })
    return {
      stories,
      hasGate,
      // a failed test prints its company, and many have thousands of stories
      [fc.toStringMethod]: () => (stories.length > 100 ? `${stories.length} stories` : fc.stringify(stories)),
    }
  })

/** Whether the first workflow has a row of `lint`. All that have one also have one of `test`, if it was not renamed. */
const hadLint = ({ ci }: Story) =>
  ci !== 'stopped before GitHub had made a job' &&
  ci !== 'still waits for an approval before its first job' &&
  ci !== 'no jobs, because of a mistake in the file' &&
  ci !== 'not started, because no code had changed'
const hadTests = (one: Story) =>
  hadLint(one) && one.ci !== 'the tests had another name' && one.ci !== 'GitHub showed lint, but not the tests'
const hasLabel = (one: Story) => (hadLint(one) ? one.label : 'none')
const hadGate = ({ gate }: Story) => gate !== 'not started'
const timeOf = ({ day, created }: Story) => day * DAY + created * MINUTE
/** When the run of the first workflow that counts began. */
const beginOf = (one: Story) => (hasLabel(one) === 'starts everything again' ? 1 : 0)
/** When its first job began. */
const lintOf = (one: Story) => beginOf(one) + one.held
/** When `lint` ended, and its run too if GitHub did not show the tests. */
const checkedOf = (one: Story) => lintOf(one) + one.lint
/** After so many minutes somebody started all runs of a push again. */
const AGAIN = 700
/** 1.6: the days on which tests can have run that GitHub did not show, in a run or in its repetition. */
const unshownDays = (stories: readonly Story[]) =>
  new Set(
    stories
      .filter(({ ci }) => ci === 'GitHub showed lint, but not the tests')
      // no such run takes longer than a day
      .flatMap((one) =>
        [beginOf(one), checkedOf(one), ...(one.repeated ? [AGAIN, AGAIN + checkedOf(one)] : [])].map((minute) =>
          Math.floor((timeOf(one) + minute * MINUTE) / DAY),
        ),
      ),
  )

function toRunsOfStories(stories: readonly Story[]): RunFields[] {
  const numbers = new Map<number, number>()
  let ids = 0
  return stories.flatMap((one, push): RunFields[] => {
    const { branch } = one
    const created = MONDAY + timeOf(one)
    const when = (minute: number) => created + minute * MINUTE
    const run = (workflowId: number, begin: number, fields: RunFields): RunFields => {
      numbers.set(workflowId, (numbers.get(workflowId) ?? 0) + 1)
      ids++
      const place = { id: ids, push, branch, workflowId, number: numbers.get(workflowId) ?? 0, created: when(begin) }
      return {
        ...place,
        ...(one.queue && { event: 'merge_group', branchKind: 'merge queue' as const }),
        jobs: [],
        ...fields,
      }
    }
    const job = (name: string, from: number, to: number, result: JobFields['result'] = 'success'): JobFields => ({
      name,
      ready: when(from),
      started: when(from),
      ended: when(to),
      result: result ?? 'success',
    })
    const checked = checkedOf(one)
    const lint = job('lint', lintOf(one), checked)
    const tests = one.tests.map((length, i) => job(`test (${i + 1})`, checked, checked + length))
    const noTests = { name: 'test (${{ matrix.part }})', at: when(checked) }
    const ci: Record<Story['ci'], RunFields | null> = {
      'all green': { jobs: [lint, ...tests] },
      'lint failed, so there were no tests': { jobs: [{ ...lint, result: 'failure' }], skips: [noTests] },
      'stopped during the tests by a new push': {
        cancelled: true,
        jobs: [lint, ...tests.map((one_) => ({ ...one_, ended: when(checked + 1), result: 'cancelled' as const }))],
      },
      'stopped during lint by a new push': {
        cancelled: true,
        jobs: [{ ...lint, result: 'cancelled' }],
        skips: [noTests],
      },
      'stopped before GitHub had made a job': { cancelled: true },
      'the tests had another name': { jobs: [lint, ...tests.map((test_) => ({ ...test_, name: 'unit tests' }))] },
      'the tests wait for an approval': {
        done: false,
        jobs: [lint, ...tests.map((test_) => ({ ...test_, started: null, ended: null, open: 'waiting' }))],
      },
      'still waits for an approval before its first job': { done: false },
      'no jobs, because of a mistake in the file': {},
      'GitHub showed lint, but not the tests': {
        unread: { from: when(beginOf(one)), to: when(checked) },
        jobs: [lint],
      },
      'not started, because no code had changed': null,
    }
    const units = (first: JobFields['result'], second: JobFields['result']) => [
      job('unit (1)', 0, one.unit, first),
      job('unit (2)', 0, one.unit, second),
      job('gate', one.unit, one.unit + 2, first === 'success' && second === 'success' ? 'success' : 'failure'),
    ]
    const gate: Record<Story['gate'], RunFields | null> = {
      'after both were green': { jobs: units('success', 'success') },
      'after one had failed and stopped the other': { jobs: units('failure', 'cancelled') },
      'after a new push had stopped them': { cancelled: true, jobs: units('cancelled', 'cancelled') },
      'after one had reached its time limit': { jobs: units('success', 'cancelled') },
      'not started': null,
    }
    const label = hasLabel(one)
    const runs = [run(30, 0, { jobs: [job('docs', 0, 200)] })]
    if (label === 'starts everything again')
      runs.push(run(10, 0, { cancelled: true, jobs: [job('lint', 0, 1, 'cancelled')], skips: [{ at: when(1) }] }))
    const fields = ci[one.ci]
    if (fields) runs.push(run(10, beginOf(one), fields))
    if (label === 'starts a small job')
      runs.push(run(10, 1, { jobs: [job('label', 1, 100)], skips: [{ name: 'lint', at: when(1) }] }))
    if (one.startsForNothing) runs.push(run(10, 2, { skipped: true }))
    if (one.e2e === 'green') runs.push(run(20, 0, { jobs: [job('e2e (1)', 0, one.e2eMinutes)] }))
    const noE2e = { name: 'e2e (${{ matrix.part }})', at: when(0) }
    if (one.e2e === 'skipped by a condition') runs.push(run(20, 0, { skips: [noE2e] }))
    // GitHub skipped it after five hours, and only shows this if somebody repeated the run
    const late = one.repeated ? [{ ...noE2e, at: when(300) }] : []
    if (one.e2e === 'skipped as a whole') runs.push(run(20, 0, { skipped: true, skips: late }))
    const last = gate[one.gate]
    if (last) runs.push(run(40, 0, last))
    if (!one.repeated) return runs
    const unread = { from: when(AGAIN), to: when(AGAIN + checked) }
    const again = runs.map((first) => ({
      ...first,
      attempt: 2,
      arrives: when(AGAIN),
      unread: first.unread ? unread : null,
    }))
    return [...runs, ...again]
  })
}

const REASONS = ['onlySome', 'notEnded', 'cancelled', 'noJobs', 'jobMissing', 'nothingRan'] as const
interface Told {
  story: Story
  /** How many minutes the push took, or why nobody can say it. */
  verdict: number | (typeof REASONS)[number]
  had: string[]
  /** The names in `doneWhen` that it ran without, although their workflow ran or its file did not exist. */
  without: string[]
}

/**
 * The three workflows: whether one ran a required job, whether it did anything at all, and how many minutes it took until
 * the last such job had ended, if nobody stopped it.
 */
const WORKFLOWS: { had: Starts; ran: Starts; minutes: (one: Story) => number | null }[] = [
  {
    had: hadLint,
    ran: ({ ci }) => ci !== 'not started, because no code had changed',
    minutes: (one) =>
      hadLint(one) && !one.ci.startsWith('stopped')
        ? one.held + one.lint + (one.ci === 'all green' ? Math.max(...one.tests) : 0)
        : null,
  },
  {
    had: ({ e2e }) => e2e === 'green',
    ran: ({ e2e }) => e2e === 'green' || e2e === 'skipped by a condition',
    minutes: ({ e2e, e2eMinutes }) => (e2e === 'green' ? e2eMinutes : null),
  },
  {
    had: hadGate,
    ran: hadGate,
    minutes: (one) => (hadGate(one) && one.gate !== 'after a new push had stopped them' ? one.unit + 2 : null),
  },
]

/** The pushes that did not start a workflow that usually takes longer, although their pull request had within a week. */
function onlySomeOf(stories: readonly Story[]): Set<Story> {
  const known = WORKFLOWS.filter(({ had }) => stories.some(had)).map((workflow) => {
    const all = stories.flatMap((one) => workflow.minutes(one) ?? [])
    return { ran: workflow.ran, usual: reached(all, 0.5) ?? 0 }
  })
  const ofBranches = [...Map.groupBy(stories, ({ branch }) => branch).values()]
  return new Set(
    ofBranches.flatMap((same) =>
      same.filter((one, i) => {
        const week = same.slice(0, i).filter((other) => timeOf(one) - timeOf(other) <= 7 * DAY)
        const own = known.filter(({ ran }) => ran(one))
        const isMissed = (slow: (typeof known)[0]) =>
          week.some(slow.ran) && own.every(({ usual }) => usual < slow.usual)
        return own.length > 0 && known.some(isMissed)
      }),
    ),
  )
}

/** What a person says about pull requests, or about the merge queue, in the order in which they happened. */
function toldOf(all: readonly Story[], isQueue: boolean): Told[] {
  const stories = all.filter(({ queue }) => queue === isQueue)
  const onlySome = isQueue ? new Set<Story>() : onlySomeOf(stories)
  const whole = stories.filter((one) => !onlySome.has(one))
  // nobody knows that a workflow has required jobs if none of these pushes had one of them
  const knowsLint = stories.some(hadLint)
  const knowsTests = stories.some((one) => hadTests(one) || hasLabel(one) === 'starts everything again')
  const knowsE2e = stories.some(({ e2e }) => e2e === 'green')
  const knowsGate = stories.some(hadGate)
  const startsCi = (one: Story) => one.ci !== 'not started, because no code had changed' || one.startsForNothing
  const startsE2e = ({ e2e }: Story) => e2e !== 'not started'
  const known = [...(knowsLint ? [startsCi] : []), ...(knowsE2e ? [startsE2e] : []), ...(knowsGate ? [hadGate] : [])]
  const [ciLife, e2eLife, gateLife] = [startsCi, startsE2e, hadGate].map((starts) => {
    // a file still exists if only the other kind runs it
    const last = all.findLast(starts)
    return last && lifeOf(starts, known, whole, timeOf(last))
  })
  return stories.map((one) => {
    const noFile = (starts: Starts, life: Life | undefined) =>
      !starts(one) && life !== undefined && (timeOf(one) < life.from || timeOf(one) > life.to)
    const noCi = noFile(startsCi, ciLife)
    const without = [
      ...(knowsLint && noCi ? ['lint'] : []),
      ...(knowsTests && (noCi || one.ci === 'the tests had another name') ? ['test'] : []),
      ...(knowsE2e && noFile(startsE2e, e2eLife) ? ['e2e (1)'] : []),
      ...(knowsGate && noFile(hadGate, gateLife) ? ['gate'] : []),
    ]
    const had = [
      ...(hadLint(one) ? ['lint'] : []),
      ...(hadTests(one) ? ['test'] : []),
      ...(one.e2e === 'green' ? ['e2e (1)'] : []),
      ...(hadGate(one) ? ['gate'] : []),
    ]
    const isStopped =
      one.gate === 'after a new push had stopped them' || one.gate === 'after one had reached its time limit'
    const isTrue = {
      onlySome: onlySome.has(one),
      notEnded:
        one.ci === 'the tests wait for an approval' ||
        (knowsLint && one.ci === 'still waits for an approval before its first job'),
      cancelled:
        one.ci === 'stopped during the tests by a new push' ||
        one.ci === 'stopped during lint by a new push' ||
        (knowsLint && one.ci === 'stopped before GitHub had made a job') ||
        isStopped,
      noJobs:
        (knowsLint && one.ci === 'no jobs, because of a mistake in the file') ||
        one.ci === 'GitHub showed lint, but not the tests',
      jobMissing: without.length > 0,
      nothingRan: had.length === 0,
    }
    const ends = [
      ...(hadLint(one) ? [checkedOf(one)] : []),
      ...(one.ci === 'all green' ? one.tests.map((length) => checkedOf(one) + length) : []),
      ...(one.e2e === 'green' ? [one.e2eMinutes] : []),
      ...(hadGate(one) ? [one.unit + 2] : []),
    ]
    return { story: one, verdict: REASONS.find((reason) => isTrue[reason]) ?? Math.max(...ends), had, without }
  })
}

type Starts = (one: Story) => boolean
/** From when to when the file of a workflow existed, as far as anybody can tell. */
interface Life {
  from: number
  to: number
}

/** Nobody saved when a file existed, so the stories have to tell it. `known` are all workflows with required jobs. */
function lifeOf(starts: Starts, known: readonly Starts[], stories: readonly Story[], lastRun: number): Life {
  const some = stories.filter((one) => known.some((other) => other(one)))
  const { from, to } = lifeAmong(some, starts, lastRun)
  const firstPlace = new Map(stories.map(({ branch }, i) => [branch, i] as const).toReversed())
  const opened = stories.filter(({ branch }, i) => firstPlace.get(branch) === i)
  return { from, to: Math.min(to, lifeAmong(opened, starts, lastRun).to) }
}

/** What these stories tell about it. All workflows had their first run here. */
function lifeAmong(stories: readonly Story[], starts: Starts, lastRun: number): Life {
  const isHalf = (some: readonly Story[]) => 2 * some.filter(starts).length >= some.length
  const places = stories.flatMap((one, i) => (starts(one) ? i : []))
  const [once = 0] = places
  const elsewhere = places.find((i) => stories[i]?.branch !== stories[once]?.branch) ?? once
  const later = stories.filter((one) => timeOf(one) > lastRun)
  const upToLast = stories.slice(0, stories.length - later.length)
  // what came long after its last run does not tell how it began
  const isOver = later.length > 10 && upToLast.length - elsewhere > 10
  const its = isOver ? upToLast : stories
  const isNew = isHalf(its.slice(elsewhere))
  const begin = isNew ? (places.find((i) => i >= elsewhere && isHalf(its.slice(i, i + 10))) ?? 0) : 0
  const life = upToLast.slice(begin)
  const lastOnes = life.slice(-20)
  const isDeleted =
    later.length > 10 && life.length > 10 && isHalf(life) && 3 * lastOnes.filter(starts).length >= lastOnes.length
  const first = stories[begin]
  return {
    from: first && !stories.slice(0, begin).every(starts) ? timeOf(first) : -Infinity,
    to: isDeleted ? lastRun : Infinity,
  }
}

test('told as stories, the numbers of the pull requests are the same', async () => {
  const seen = new Set<string>()
  const sameNumbers = fc.property(companies, fc.boolean(), (company, withFrom) => {
    const doneWhen = ['lint', 'test', 'e2e (1)', ...(company.hasGate ? ['gate'] : [])]
    const result = factsOf({
      runs: toRunsOfStories(company.stories),
      repositories: ['acme/shop'],
      doneWhen: [doneWhen],
      pools: [],
      first: MONDAY,
      length: LENGTH * DAY,
      timeZone: 'UTC',
      ...(withFrom && { from: '2026-12-07' }),
    })
    const chosen = result.period.days.map((day) => (Date.parse(day) - MONDAY) / DAY)
    const [facts] = result.repositories
    if (!facts) throw new Error('no repository')
    const requests = toldOf(company.stories, false)
    const states = toldOf(company.stories, true)

    // 6.2: the newest working days, or others in which none has less than a third of the middle one
    const unshown = unshownDays(company.stories)
    if (unshown.size > 0) seen.add('not shown')
    const everyDay = Array.from({ length: LENGTH }, (_, day) => day).filter((day) => !unshown.has(day))
    const newest = everyDay.filter((day) => day % 7 < 5).slice(withFrom ? 0 : -20)
    const on = (day: number) => requests.filter(({ story: { day: other } }) => other === day).length
    const middle = reached(chosen.map(on), 0.5) ?? 0
    if (chosen.join() !== newest.join()) {
      expect(middle).toBeGreaterThanOrEqual(3)
      expect(chosen.filter((day) => day % 7 >= 5 || 3 * on(day) < middle || unshown.has(day))).toEqual([])
      expect(chosen.length).toBeLessThanOrEqual(newest.length)
    }
    const last = chosen.at(-1) ?? LENGTH
    const isBetween = (day: number) => day > (chosen[0] ?? LENGTH) && day < last
    const busy = [5, 6].map((weekday) => {
      const same = everyDay.filter((day) => day % 7 === weekday && isBetween(day))
      return middle >= 3 && 3 * (reached(same.map(on), 0.5) ?? 0) >= middle ? same : []
    })
    const [saturdays = 0, sundays = 0] = busy.map(({ length }) => length)
    const pushesThen = busy.flat().reduce((total, day) => total + on(day), 0)
    const weekends = saturdays + sundays > 0 ? { saturdays, sundays, pushes: pushesThen } : undefined
    expect(result.period.weekends).toEqual(weekends)

    // 2.6: a name is wrong if no push up to the last day had it, or if most of the last ten should have had it
    const known = [...requests, ...states]
      .filter(({ story: { day } }) => day <= last)
      .toSorted(({ story: a }, { story: b }) => a.day - b.day || a.created - b.created)
    const unknown = doneWhen.filter((name) => {
      const lastTen = known.filter(({ had, without }) => had.includes(name) || without.includes(name)).slice(-10)
      const less = lastTen.filter(({ without }) => without.includes(name))
      return known.length > 0 && (lastTen.length === 0 || less.length > lastTen.length / 2)
    })
    expect(facts.unknown).toEqual(unknown)

    const inPeriod = (all: readonly Told[]) => all.filter(({ story: { day } }) => chosen.includes(day))
    const countsOf = (all: readonly Told[]) => {
      const some = inPeriod(all)
      const count = (isOne: (one: Told) => boolean) =>
        unknown.length > 0 ? { missing: 'doneWhen has an unknown name' } : some.filter(isOne).length
      const because = (reason: Told['verdict']) => count(({ verdict }) => verdict === reason)
      const isLate = ({ story: one, verdict }: Told) => typeof verdict === 'number' && hadLint(one) && lintOf(one) > 10
      const without = new Set(some.flatMap((one) => (one.verdict === 'jobMissing' ? one.without : [])))
      return {
        all: some.length,
        counted: count(({ verdict }) => typeof verdict === 'number'),
        startedLate: count(isLate),
        repeated: count(({ story: one, verdict }) => typeof verdict === 'number' && one.repeated),
        onlySome: because('onlySome'),
        notEnded: because('notEnded'),
        cancelled: because('cancelled'),
        noJobs: because('noJobs'),
        jobMissing: because('jobMissing'),
        missingNames: unknown.length > 0 ? [] : doneWhen.filter((name) => without.has(name)),
        nothingRan: because('nothingRan'),
      }
    }
    expect([facts.pushes, facts.mergeQueue.states]).toEqual([countsOf(requests), countsOf(states)])
    if (unknown.length > 0) {
      seen.add('unknown name')
      const missing = { missing: 'doneWhen has an unknown name' }
      expect(facts).toMatchObject({ usualMinutes: missing, badDayMinutes: missing, weekend: { counted: missing } })
      return
    }
    for (const { verdict, without, story: one } of inPeriod(requests)) {
      seen.add(typeof verdict === 'number' ? 'counted' : verdict)
      if (verdict === 'jobMissing' && one.e2e === 'not started' && without.includes('e2e (1)')) seen.add('no file')
    }

    const minutesOf = (some: readonly Told[]) =>
      some.flatMap(({ verdict }) => (typeof verdict === 'number' ? verdict : []))
    expect(number(facts.usualMinutes)).toBe(reached(minutesOf(inPeriod(requests)), 0.5))
    const ofDays = chosen.map((day) => minutesOf(requests.filter((one) => one.story.day === day)))
    expect(facts.days.map(({ counted, minutes }) => [counted, number(minutes)])).toEqual(
      ofDays.map((minutes) => [minutes.length, reached(minutes, 0.9)]),
    )
    // 6.1: from the first day on until there are 30, and what is left over goes to the last ones
    const groups: number[][] = []
    let open: number[] = []
    for (const minutes of ofDays) {
      open.push(...minutes)
      if (open.length < 30) continue
      groups.push(open)
      open = []
    }
    if (groups.length === 0) groups.push([])
    groups.at(-1)?.push(...open)
    const values = groups.flatMap((group) => reached(group, 0.9) ?? []).toSorted((a, b) => b - a)
    // 6.3
    const leftOut = values.length < 5 || chosen.length < 20 ? 0 : values.length < 29 ? 1 : 2
    expect([facts.groups, facts.daysLeftOut]).toEqual([values.length, leftOut])
    expect(number(facts.badDayMinutes)).toBe(values[leftOut] ?? null)
    seen.add(`${leftOut} left out`)

    const onWeekends = minutesOf(
      requests.filter(({ story: { day } }) => day % 7 >= 5 && isBetween(day) && !unshown.has(day)),
    )
    expect(facts.weekend.counted).toBe(onWeekends.length)
    for (const [found, minutes] of [
      [facts.mergeQueue, minutesOf(inPeriod(states))],
      [facts.weekend, onWeekends],
    ] as const) {
      expect(number(found.usualMinutes)).toBe(reached(minutes, 0.5))
      expect(number(found.nineOfTenMinutes)).toBe(reached(minutes, 0.9))
    }
  })
  // a mistake is found within seconds, but the search for a smaller example would take many minutes
  const plugins = [fc.interruptAfterTimeLimit(20_000, { failOnInterrupt: true })]
  // the same companies every time, of all kinds, and then others
  await fc.assert(sameNumbers, { seed: 1, numRuns: 30, plugins })
  expect(seen).toEqual(
    new Set([...REASONS, 'counted', 'no file', 'not shown', 'unknown name', '0 left out', '1 left out', '2 left out']),
  )
  await fc.assert(sameNumbers, { numRuns: 20, plugins })
})
