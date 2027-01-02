import type { Day, History, Ms, ReadStretch, Stretch, WhyLeftOut } from '../contract.ts'
import {
  ALL_COUNT_VALUES,
  DAY_PUSHES,
  IN_TIME,
  LOW_DAY,
  LOW_DAY_FROM,
  ONE_MORE_VALUES,
  PERIOD_DAYS,
  TWO_LEFT_OUT,
  USUAL_DAYS,
} from '../thresholds.ts'
import { beginningOf, daysWithHoles, join, touches } from '../workload/gaps.ts'
import { valueAt } from './values.ts'

/** Why a day does not count. */
export interface LeftOut {
  why: WhyLeftOut
  /** The places of the repositories in which something is missing. */
  repositories: number[]
}

export interface Judged {
  /** What is wrong with each day, or null. */
  left: (LeftOut | null)[]
  /** For each day the places of repositories whose first saved run is later, although there were earlier ones. */
  unsure: number[][]
}

/** Whether a day was read to its end. `read` has no parts that touch. */
export const isRead = (day: Day, read: readonly Stretch[]): boolean =>
  read.some(({ from, to }) => from <= day.start && to >= day.end)

/** Chapter 7, "history complete". `read` holds for every repository what imports have read. */
export function judgeDays(days: readonly Day[], history: History, read: readonly (readonly ReadStretch[])[]): Judged {
  const open = history.jobs.flatMap((job) => {
    const run = history.runs[job.run]
    return run && (job.open === 'queued' || job.open === 'in_progress')
      ? [{ run, ready: job.ready ?? run.arrives }]
      : []
  })
  const parts = history.repositories.map((_, repository) => {
    const runs = history.runs.filter((run) => run.repository === repository)
    const stretches = join(read[repository] ?? [])
    const begins = beginningOf(runs, { from: days[0]?.start ?? 0, to: stretches.at(-1)?.to ?? 0 })
    const inTime = join(readInTime(read[repository] ?? []))
    // a pull request belongs to the day of its run, and a job to the day on which it could begin
    const openSince = open
      .filter(({ run }) => run.repository === repository)
      .flatMap(({ run, ready }) => [run.arrives, ready])
    const unread = runs.flatMap((run) => run.unread ?? [])
    return { stretches, begins, inTime, poor: daysWithHoles(days, runs, stretches), openSince, unread }
  })
  const isBefore = (day: Day, { begins, inTime }: (typeof parts)[0]) =>
    begins !== null && day.start <= begins.at && !isRead(day, inTime)
  const result: (LeftOut | null)[] = days.map(() => null)
  const mark = (why: WhyLeftOut, isWrong: (day: Day, part: (typeof parts)[0]) => boolean) => {
    for (const [i, day] of days.entries()) {
      if (result[i] !== null) continue
      const repositories = parts.flatMap((part, repository) => (isWrong(day, part) ? [repository] : []))
      if (repositories.length > 0) result[i] = { why, repositories }
    }
  }
  const isOf = (day: Day) => (time: Ms) => time >= day.start && time < day.end
  // first, because it says more than the others
  mark('jobs missing', (day, { unread }) => unread.some((time) => touches(time, day)))
  mark('not read', (day, { stretches }) => !isRead(day, stretches))
  mark('history begins', (day, part) => part.begins?.isQuiet === false && isBefore(day, part))
  mark('runs missing', (day, { poor }) => poor.has(day))
  mark('jobs not ended', (day, { openSince }) => openSince.some(isOf(day)))
  const isUnsure = (day: Day, part: (typeof parts)[0]) => part.begins?.isQuiet === true && isBefore(day, part)
  return {
    left: result,
    unsure: days.map((day) => parts.flatMap((part, repository) => (isUnsure(day, part) ? [repository] : []))),
  }
}

/**
 * The parts that were read so soon that GitHub cannot have deleted runs of them before. Nobody knows that of the time
 * before the first import, because a team can let GitHub keep runs for a single day. Later a gap in the numbers shows it.
 */
function readInTime(read: readonly ReadStretch[]): Stretch[] {
  const first = read.reduce((earliest, { at }) => Math.min(earliest, at), Infinity)
  return read.flatMap(({ from, to, at }) => {
    const since = Math.max(from, at - IN_TIME, first)
    return since < to ? [{ from: since, to }] : []
  })
}

export interface PeriodInput {
  days: readonly Day[]
  /** What `judgeDays` says. */
  left: readonly (LeftOut | null)[]
  /** The pushes of all repositories on every day. */
  pushes: readonly number[]
  from?: string | undefined
  to?: string | undefined
  /** The day on which the first entry of `servers` begins: before it the runners were others. */
  after?: string | undefined
}

export interface Period {
  /** The days that count, in their order. */
  days: number[]
  /** The working days since the first of them, or since `from`, that do not count. */
  left: ({ day: number } & LeftOut)[]
  /** If fewer days count than a period should have: the working days before the first one. */
  earlier: ({ day: number } & LeftOut)[]
  /** The complete Saturdays, or Sundays, between them if the team works on these too. */
  weekends: number[]
}

/** The pull requests of all repositories are counted together for this. */
const LOW: LeftOut = { why: 'few pull requests', repositories: [] }

/** Rule 6.2. */
export function choosePeriod(input: PeriodInput): Period {
  const { days, left, pushes, from, to, after } = input
  const untilEnd = [...days.entries()].filter(
    ([, { weekday, date }]) => weekday < 5 && (to === undefined || date <= to),
  )
  const wanted = untilEnd.filter(
    ([, { date }]) => (from === undefined || date >= from) && (after === undefined || date > after),
  )
  /** The complete ones, the newest first. */
  const completeOf = (some: typeof wanted) =>
    some
      .map(([i]) => i)
      .filter((i) => left[i] === null)
      .toReversed()
  const complete = completeOf(wanted)
  const size = from === undefined ? PERIOD_DAYS : complete.length

  const pushesOn = (day: number) => pushes[day] ?? 0
  const middleOf = (some: readonly number[]) => (some.length > 0 ? valueAt(some.map(pushesOn), 50) : 0)
  const isLow = (middle: number) => (day: number) => LOW_DAY * pushesOn(day) < middle
  // In a company that is closed for two weeks, the middle one of 20 days is such a day. So more days say what is usual.
  const ofMany = middleOf(completeOf(untilEnd).slice(0, USUAL_DAYS))
  const low = new Set<number>()
  const choose = () => complete.filter((day) => !low.has(day)).slice(0, size)
  let chosen = choose()
  for (;;) {
    const usual = Math.max(ofMany, middleOf(chosen))
    const holidays = usual < LOW_DAY_FROM ? [] : chosen.filter(isLow(usual))
    if (holidays.length === 0) break
    for (const day of holidays) low.add(day)
    chosen = choose()
  }
  // somebody asked only for days on which the company was closed
  if (chosen.length === 0) low.clear()
  chosen = choose()
  const reasons = wanted.flatMap(([i]) => {
    const why = left[i] ?? (low.has(i) ? LOW : null)
    return why === null ? [] : [{ day: i, ...why }]
  })
  const first = from === undefined && chosen.length > 0 ? Math.min(...chosen) : 0
  const isBetween = (day: number) => day > (chosen.at(-1) ?? 0) && day < (chosen[0] ?? 0)
  const weekends = [5, 6].map((weekday) =>
    [...days.keys()].filter((i) => days[i]?.weekday === weekday && left[i] === null && isBetween(i)),
  )
  const usualNow = middleOf(chosen)
  const isWorkedOn = (some: readonly number[]) => usualNow >= LOW_DAY_FROM && LOW_DAY * middleOf(some) >= usualNow
  return {
    days: chosen.toSorted((a, b) => a - b),
    left: reasons.filter(({ day }) => day >= first),
    earlier: chosen.length < size ? reasons.filter(({ day }) => day < first) : [],
    weekends: weekends.filter(isWorkedOn).flat(),
  }
}

/** Rule 6.1: days with few counted pushes are put together with the next ones. What is left over goes to the last group. */
export function groupsOfDays(pushes: readonly number[]): number[][] {
  const groups: number[][] = []
  let open: number[] = []
  let count = 0
  for (const [day, number] of pushes.entries()) {
    open.push(day)
    count += number
    if (count >= DAY_PUSHES) {
      groups.push(open)
      open = []
      count = 0
    }
  }
  if (open.length > 0) {
    const last = groups.at(-1)
    if (last) last.push(...open)
    else groups.push(open)
  }
  return groups
}

/** Rule 6.3: how many of the highest values are left out. */
export function leftOutValues(values: number, workingDays: number): number {
  if (values < ALL_COUNT_VALUES || workingDays < PERIOD_DAYS) return 0
  return values < TWO_LEFT_OUT ? 1 : 2 + Math.floor((values - TWO_LEFT_OUT) / ONE_MORE_VALUES)
}
