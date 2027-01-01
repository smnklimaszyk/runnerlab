import type {
  Count,
  DataTest,
  Day,
  History,
  Job,
  Ms,
  PoolFacts,
  PoolName,
  PoolSettings,
  PushCounts,
  ReadStretch,
  RepositoryFacts,
  Result,
  Times,
  Value,
  WhyMissing,
} from '../contract.ts'
import { DAY_PERCENT, ENOUGH_DAYS, ENOUGH_PUSHES, NEWEST_PUSHES } from '../thresholds.ts'
import { familyOf } from '../names.ts'
import { findPushes } from '../workload/find.ts'
import { deletedOn, isHole, join, savedRuns } from '../workload/gaps.ts'
import { assignPools, needsPool } from '../workload/pools.ts'
import { mergesOf, type Push, pushesOf } from '../workload/pushes.ts'
import { mostAtOnce } from '../workload/runners.ts'
import { choosePeriod, groupsOfDays, isRead, judgeDays, leftOutValues, type Period } from './days.ts'
import { halfUp, valueAt } from './values.ts'
import { waitingByHour, waitOf } from './waiting.ts'

const SECOND = 1000
const MINUTE = 60 * SECOND

export interface FactsInput {
  history: History
  /** For every repository of the history the names in `doneWhen`, or null if there is no entry. */
  doneWhen: readonly (readonly string[] | null)[]
  /** For every repository of the history what imports have read. */
  read: readonly (readonly ReadStretch[])[]
  pools: readonly PoolSettings[]
  days: readonly Day[]
  timeZone: string
  from?: string | undefined
  to?: string | undefined
  runnerlab: Result['runnerlab']
  withoutHistory: readonly string[]
}

/** Rule 6.7: everything that the record says without a calculation of other setups. */
export function recordedFacts(input: FactsInput): Result {
  const { history, doneWhen, days, from, to } = input
  const found = findPushes(history, doneWhen)
  const { left, unsure } = judgeDays(days, history, input.read)
  const perDay = days.map(() => 0)
  for (const { created } of found.flatMap(({ requests }) => requests.flatMap(([first]) => first?.run ?? []))) {
    const day = placeOf(days, created)
    if (day !== null) perDay[day] = (perDay[day] ?? 0) + 1
  }
  const after = lastBeginning(input.pools)
  const period = choosePeriod({ days, left, pushes: perDay, from, to, after })
  const chosen = period.days.map((i) => days[i]).filter((day) => day !== undefined)
  const isBetween = ({ start }: Day) => start > (chosen[0]?.start ?? Infinity) && start < (chosen.at(-1)?.start ?? 0)
  const weekend = days.filter((day, i) => day.weekday >= 5 && left[i] === null && isBetween(day))

  const during = { from: chosen[0]?.start ?? Infinity, to: chosen.at(-1)?.end ?? -Infinity }
  const pushes = pushesOf(found, during)
  const merges = mergesOf(found, during)
  const repositories = history.repositories.map((name, i) =>
    repositoryFacts({
      name,
      doneWhen: doneWhen[i] ?? null,
      pushes: pushes.filter(({ repository }) => repository === i),
      merges: merges.filter(({ repository }) => repository === i),
      days: chosen,
      weekend,
    }),
  )
  const { pools, of } = assignPools(history, input.pools, during)
  const jobsOf = pools.map((): Job[] => [])
  for (const [i, job] of history.jobs.entries()) jobsOf[of[i] ?? -1]?.push(job)
  const without = readyOn(jobsOf[pools.findIndex(({ kind }) => kind === 'no pool')] ?? [], chosen)
  const within = (time: Ms) => placeOf(chosen, time) !== null
  const onOtherDays = history.jobs.filter(
    ({ ready }) =>
      ready !== null &&
      ready >= (chosen[0]?.start ?? Infinity) &&
      ready < (chosen.at(-1)?.start ?? 0) &&
      !within(ready),
  )
  const inWords = (some: Period['left']) =>
    some.map((day) => ({
      day: days[day.day]?.date ?? '',
      why: day.why,
      repositories: day.repositories.flatMap((repository) => history.repositories[repository] ?? []),
    }))
  const read = input.read.map(join)
  const [first, last] = [days[0], days.findLast((day) => read.some((stretches) => isRead(day, stretches)))]
  const runsOf = history.repositories.map((_, i) => history.runs.filter(({ repository }) => repository === i))
  const saved = savedRuns(history.runs).filter(({ created }) => within(created)).length
  const deleted = sum(runsOf.map((runs, i) => deletedOn(chosen, days, runs, read[i] ?? [])))
  const onWeekends = (weekday: number) => period.weekends.filter((i) => days[i]?.weekday === weekday).length
  return {
    format: 1,
    calculation: 1,
    runnerlab: input.runnerlab,
    timeZone: input.timeZone,
    period: {
      days: chosen.map(({ date }) => date),
      left: inWords(period.left),
      ...(period.earlier.length > 0 && { earlier: inWords(period.earlier) }),
      ...(from !== undefined && { from }),
      ...(to !== undefined && { to }),
      ...(after !== undefined && { after }),
      ...(period.weekends.length > 0 && {
        weekends: {
          saturdays: onWeekends(5),
          sundays: onWeekends(6),
          pushes: sum(period.weekends.map((i) => perDay[i] ?? 0)),
        },
      }),
      ...(first && last && { saved: { from: first.date, to: last.date } }),
    },
    repositories,
    withoutHistory: [...input.withoutHistory],
    withoutRuns: history.repositories.filter((_, i) => runsOf[i]?.length === 0),
    pools: pools.map((pool, i) => poolFacts(pool, jobsOf[i] ?? [], chosen)),
    jobs: jobNames(history, pools, jobsOf, chosen),
    tests: [
      {
        name: 'history complete',
        passed:
          chosen.length > 0 &&
          input.withoutHistory.length === 0 &&
          period.left.every(({ why }) => why === 'few pull requests') &&
          !isHole(deleted, saved),
        runs: saved + deleted,
        deletedRuns: deleted,
        unsure: history.repositories.filter((_, i) => period.days.some((day) => unsure[day]?.includes(i))),
      },
      { name: 'enough days', passed: chosen.length >= ENOUGH_DAYS, needed: ENOUGH_DAYS },
      ...repositories.map((repository): DataTest => {
        const passed = areJobsKnown(repository)
        return { name: 'required jobs known', passed, repository: repository.name, needed: ENOUGH_PUSHES }
      }),
    ],
    withoutPool: {
      labels: labelsOf(without.filter((job) => needsPool(job, input.pools))),
      unclear: without.filter(({ where }) => where === 'unclear').length,
    },
    leftOut: {
      skipped: history.skipped.filter(({ at }) => within(at)).length,
      copies: history.copies.filter(within).length,
      neverReady: history.jobs.filter((job) => job.ready === null && within(history.runs[job.run]?.arrives ?? 0))
        .length,
      otherDays: { jobs: onOtherDays.length, runMinutes: minutesOf(onOtherDays) },
    },
  }
}

/** The place of the day in which a moment lies, or null. The days are in their order, but can have others between them. */
function placeOf(days: readonly Day[], time: Ms): number | null {
  let low = 0
  let high = days.length
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    if ((days[middle]?.end ?? 0) <= time) low = middle + 1
    else high = middle
  }
  return (days[low]?.start ?? Infinity) <= time ? low : null
}

/** Rule 6.2: the last day on which the first entry of `servers` of a pool begins. */
function lastBeginning(pools: readonly PoolSettings[]): string | undefined {
  return pools
    .flatMap(({ servers }) => servers[0]?.from ?? [])
    .toSorted()
    .at(-1)
}

/** Rule 2.6: names in `doneWhen` that no pull request has, or that most of the newest ones should have, but do not. */
function unknownNames(doneWhen: readonly string[], pushes: readonly Push[]): string[] {
  if (pushes.length === 0) return []
  return doneWhen.filter((name) => {
    const newest = pushes.filter(({ had, lacked }) => had.includes(name) || lacked.includes(name)).slice(-NEWEST_PUSHES)
    const without = newest.filter(({ lacked }) => lacked.includes(name))
    return newest.length === 0 || 2 * without.length > newest.length
  })
}

/** Rule 7. Where nothing was tested before a merge, no job is required. */
function areJobsKnown({ doneWhen, unknown, pushes, mergeQueue }: RepositoryFacts): boolean {
  if (pushes.all > 0) return typeof pushes.counted === 'number' && pushes.counted >= ENOUGH_PUSHES
  return unknown.length === 0 && (doneWhen.length > 0 || mergeQueue.states.all === 0)
}

const recorded = (value: number): Value => ({ low: value, high: value, origin: 'recorded' })
const NONE: Value = { missing: 'none in this period' }
const percentValue = (times: readonly Ms[], percent: number, unit: Ms): Value =>
  times.length > 0 ? recorded(halfUp(valueAt(times, percent) / unit)) : NONE

function repositoryFacts(repository: {
  name: string
  doneWhen: readonly string[] | null
  pushes: readonly Push[]
  merges: readonly Push[]
  days: readonly Day[]
  weekend: readonly Day[]
}): RepositoryFacts {
  const { name, doneWhen, pushes, merges, days, weekend } = repository
  const end = days.at(-1)?.end ?? Infinity
  const upToNow = [...pushes, ...merges].filter(({ created }) => created < end)
  const unknown = unknownNames(
    doneWhen ?? [],
    upToNow.toSorted((a, b) => a.created - b.created),
  )
  const why: WhyMissing | null =
    doneWhen === null ? 'doneWhen is missing' : unknown.length > 0 ? 'doneWhen has an unknown name' : null
  const orWhy = <T extends Count | Value>(known: T) => (why === null ? known : { missing: why })
  const countsOf = (all: readonly Push[]): PushCounts => {
    const inPeriod = all.filter(({ created }) => placeOf(days, created) !== null)
    const count = (isOne: (push: Push) => boolean) => orWhy(inPeriod.filter(isOne).length)
    const because = (reason: Push['counts']) => count(({ counts }) => counts === reason)
    const lacked = new Set(inPeriod.flatMap((push) => (push.counts === 'job missing' ? push.lacked : [])))
    return {
      all: inPeriod.length,
      counted: because(true),
      startedLate: count(({ counts, late }) => counts === true && late),
      repeated: count(({ counts, repeated }) => counts === true && repeated),
      onlySome: because('only some'),
      notEnded: because('not ended'),
      cancelled: because('cancelled'),
      noJobs: because('no jobs'),
      jobMissing: because('job missing'),
      missingNames: (doneWhen ?? []).filter((entry) => why === null && lacked.has(entry)),
      nothingRan: because('nothing ran'),
    }
  }
  const timesIn = (some: readonly Day[], all = pushes) => {
    const times: Ms[][] = some.map(() => [])
    for (const { created, ended } of all) if (ended !== null) times[placeOf(some, created) ?? -1]?.push(ended - created)
    return times
  }
  const timesOf = (times: readonly Ms[]): Times => ({
    usualMinutes: orWhy(percentValue(times, 50, MINUTE)),
    nineOfTenMinutes: orWhy(percentValue(times, 90, MINUTE)),
  })

  const times = timesIn(days)
  // 6.1 and 6.3
  const groups = groupsOfDays(times.map(({ length }) => length))
    .map((group) => group.flatMap((day) => times[day] ?? []))
    .filter((group) => group.length > 0)
  const values = groups.map((group) => valueAt(group, DAY_PERCENT)).toSorted((a, b) => b - a)
  const daysLeftOut = leftOutValues(values.length, days.length)
  const badDay = values[daysLeftOut]
  const onWeekend = timesIn(weekend).flat()

  return {
    name,
    doneWhen: [...(doneWhen ?? [])],
    unknown,
    badDayMinutes: orWhy(badDay === undefined ? NONE : recorded(halfUp(badDay / MINUTE))),
    daysLeftOut: orWhy(daysLeftOut),
    groups: orWhy(values.length),
    usualMinutes: orWhy(percentValue(times.flat(), 50, MINUTE)),
    pushes: countsOf(pushes),
    days: days.map(({ date }, i) => {
      const ofDay = times[i] ?? []
      return { day: date, counted: orWhy(ofDay.length), minutes: orWhy(percentValue(ofDay, DAY_PERCENT, MINUTE)) }
    }),
    weekend: { counted: orWhy(onWeekend.length), ...timesOf(onWeekend) },
    mergeQueue: { states: countsOf(merges), ...timesOf(timesIn(days, merges).flat()) },
  }
}

const runTime = ({ started, ended }: Job): Ms => (started === null || ended === null ? 0 : ended - started)
const waitTime = (job: Job): Ms[] => {
  const wait = waitOf(job)
  return wait ? [wait.to - wait.from] : []
}
const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0)

const minutesOf = (jobs: readonly Job[]) => halfUp(sum(jobs.map(runTime)) / MINUTE)

/** Every set of labels with its number of jobs, the one with most jobs first. */
function labelsOf(jobs: readonly Job[]): Result['withoutPool']['labels'] {
  const sets = Map.groupBy(jobs, ({ labels }) => JSON.stringify(labels))
  return [...sets.values()]
    .map((same) => ({ labels: [...(same[0]?.labels ?? [])], jobs: same.length }))
    .toSorted((a, b) => b.jobs - a.jobs || (a.labels.join() < b.labels.join() ? -1 : 1))
}

/** The jobs that became ready on one of these days. */
const readyOn = (jobs: readonly Job[], days: readonly Day[]) =>
  jobs.filter((job) => job.ready !== null && placeOf(days, job.ready) !== null)

function poolFacts(pool: PoolName, all: readonly Job[], days: readonly Day[]): PoolFacts {
  const jobs = readyOn(all, days)
  // a job that was cancelled after four minutes does not say how long it would have waited
  const waits = jobs.filter(({ started }) => started !== null).flatMap(waitTime)
  return {
    ...pool,
    jobs: jobs.length,
    runMinutes: minutesOf(jobs),
    neverRan: jobs.filter(({ started, ended }) => started === null && ended !== null).length,
    usualWaitSeconds: percentValue(waits, 50, SECOND),
    nineOfTenWaitSeconds: percentValue(waits, 90, SECOND),
    days: days.map(({ date, start, end }) => ({ day: date, mostAtOnce: mostAtOnce(all, { from: start, to: end }) })),
    hours: waitingByHour(all, days),
  }
}

/** The families of the jobs of each pool, those with most minutes first. */
function jobNames(
  history: History,
  pools: readonly PoolName[],
  jobsOf: readonly (readonly Job[])[],
  days: readonly Day[],
): Result['jobs'] {
  type Family = { repository: string; workflow: string; name: string; pool: PoolName; jobs: Job[] }
  const families = pools.flatMap((pool, i) => {
    const ofPool = new Map<string, Family>()
    for (const job of readyOn(jobsOf[i] ?? [], days)) {
      const run = history.runs[job.run]
      if (!run) continue
      const name = familyOf(job.name)
      const key = `${run.repository}\n${run.workflow}\n${name}`
      const family = ofPool.get(key)
      const repository = history.repositories[run.repository] ?? ''
      if (family) family.jobs.push(job)
      else ofPool.set(key, { repository, workflow: run.workflow, name, pool, jobs: [job] })
    }
    return [...ofPool.values()]
  })
  return families
    .map(({ jobs: own, ...family }) => ({ ...family, own, time: sum(own.map(runTime)) }))
    .toSorted((a, b) => b.time - a.time)
    .map(({ own, time, ...family }) => ({
      ...family,
      jobs: own.length,
      runMinutes: halfUp(time / MINUTE),
      waitMinutes: halfUp(sum(own.flatMap(waitTime)) / MINUTE),
    }))
}
