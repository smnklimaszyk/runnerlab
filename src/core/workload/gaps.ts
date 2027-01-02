import type { Day, Ms, Run, Stretch } from '../contract.ts'
import { KEPT_DAYS, MISSING_PERCENT, QUIET_DAYS, QUIET_RUNS } from '../thresholds.ts'

// Chapter 7, "history complete": GitHub counts the runs of every workflow, so a missing number is a run that is gone,
// mostly because GitHub deleted it before it was saved. Days with such runs must not look like quiet days.

/** What is needed to find missing runs. */
export type Numbered = Pick<Run, 'id' | 'workflowId' | 'number' | 'attempt' | 'created' | 'lost'>

export interface Gap {
  workflow: number
  /** The missing runs were created between these moments. */
  from: Ms
  to: Ms
  missing: number
}

/** What can be missing before the first saved runs of a repository, although no gap shows it. */
export interface Beginning {
  /** There were runs before this moment, but none of them is saved. */
  at: Ms
  /** So few followed that probably nobody worked there just before it. Otherwise GitHub had deleted the earlier ones. */
  isQuiet: boolean
}

const WORKING_DAY = (86_400_000 * 7) / 5

/** The runs of every workflow, each number once, sorted by number. */
function byNumber<T extends Numbered>(runs: readonly T[]): Map<number, T[]> {
  const workflows = new Map<number, Map<number, T>>()
  for (const run of runs) {
    const numbers = workflows.get(run.workflowId) ?? new Map<number, T>()
    numbers.set(run.number, run)
    workflows.set(run.workflowId, numbers)
  }
  const sorted = (numbers: Map<number, T>) => [...numbers.values()].toSorted((a, b) => a.number - b.number)
  return new Map(Array.from(workflows, ([workflow, numbers]) => [workflow, sorted(numbers)]))
}

/** The gaps between the runs of one repository. Here and below the runs are sorted by creation. */
export function gapsOf(runs: readonly Numbered[]): Gap[] {
  const lost = new Map(runs.filter((run) => run.lost).map((run) => [run.id, run]))
  const gaps = Array.from(lost.values(), (run): Gap => {
    return { workflow: run.workflowId, from: run.created, to: run.created, missing: 1 }
  })
  for (const [workflow, sorted] of byNumber(runs)) {
    for (const [i, { number, created }] of sorted.entries()) {
      const before = sorted[i - 1]
      if (!before || number - before.number === 1) continue
      const [from, to] = [Math.min(before.created, created), Math.max(before.created, created)]
      const missing = number - before.number - 1
      // Many in a short time: any day between the two can have lost some. A few in a long time: they fell into a hole.
      const often = missing >= QUIET_RUNS * ((to - from) / WORKING_DAY)
      gaps.push({ workflow, ...(often ? { from, to } : longestSilence(runs, from, to)), missing })
    }
  }
  return gaps
}

/** The longest time without any run of the repository between two moments. */
function longestSilence(runs: readonly Numbered[], from: Ms, to: Ms): Stretch {
  const times = runs.map((run) => run.created).filter((time) => time >= from && time <= to)
  let longest = { from, to: from }
  for (const [i, time] of times.entries()) {
    const before = times[i - 1] ?? time
    if (time - before > longest.to - longest.from) longest = { from: before, to: time }
  }
  return longest
}

/**
 * The moment before which runs of a repository are missing, although no gap shows it: its history begins with a high
 * number. null: there is no such moment. GitHub deletes the oldest runs first. So nothing is missing any more from the
 * first run of a workflow on that runs often. A single old run proves nothing, because GitHub sometimes leaves one over.
 * `all`: the whole saved history, also of other repositories.
 */
export function beginningOf(
  runs: readonly (Numbered & Pick<Run, 'push' | 'skipped'>)[],
  all: Stretch,
): Beginning | null {
  const firsts = [...byNumber(runs).values()].flatMap((saved) =>
    saved[0] ? [{ number: saved[0].number, created: saved[0].created, saved }] : [],
  )
  const often = firsts.filter(({ saved, created }) => isOften(pushesOf(saved), { ...all, from: created }))
  // Number 1 is the first run ever; one may be missing.
  const older = firsts.filter(({ number }) => number > 2)
  const [oldest] = older
  if (!oldest) return null
  const begins = often[0]?.created ?? Infinity
  const isOneOften = older.some((workflow) => often.includes(workflow))
  const at = isOneOften ? begins : Math.min(begins, oldest.created)
  // What ran before, for example every week by a schedule, does not say that somebody worked there since then. Neither
  // does a run of which GitHub skipped every attempt, for example after a comment.
  const ran = new Set(runs.filter((run) => !run.skipped).map(({ id }) => id))
  const worked = (some: typeof firsts, since: Ms) =>
    pushesOf(some.flatMap(({ saved }) => saved.filter((run) => run.created >= since && ran.has(run.id))))
  // Workflows that run seldom take no days away, unless they run often together.
  const areSeldom = !isOneOften && !isOften(worked(older, oldest.created), { ...all, from: oldest.created })
  return { at, isQuiet: areSeldom || isQuiet(worked(firsts, at), at, all) }
}

/** One push can start several workflows, but somebody worked only once. */
const pushesOf = (runs: readonly Pick<Run, 'push'>[]) => new Set(runs.map(({ push }) => push)).size

/** Whether a repository has so few pushes since this moment that probably nobody worked there just before it. */
export function isQuiet(count: number, first: Ms, all: Stretch): boolean {
  const from = Math.min(first, Math.max(all.from, all.to - KEPT_DAYS * WORKING_DAY))
  return !isOften(count, { ...all, from })
}

const isOften = (count: number, { from, to }: Stretch) =>
  count >= QUIET_RUNS * Math.max(QUIET_DAYS, (to - from) / WORKING_DAY)

/** Every saved run once. One that has lost the jobs of an attempt is missing (rule 1.6). */
export function savedRuns<T extends Numbered>(runs: readonly T[]): T[] {
  const lost = new Set(runs.filter((run) => run.lost).map(({ id }) => id))
  return runs.filter(({ id, attempt }) => attempt === 1 && !lost.has(id))
}

/** So many run numbers missing, of so many: more than one and more than 2% are a hole. Single ones are missing anyway. */
export const isHole = (missing: number, saved: number): boolean =>
  missing > 1 && missing * 100 > MISSING_PERCENT * (saved + missing)

/**
 * The days that miss more than one run and more than 2% of the runs of one workflow, or of all together. `read` is the
 * time that was read, without parts that touch.
 */
export function daysWithHoles(days: readonly Day[], runs: readonly Numbered[], read: readonly Stretch[]): Set<Day> {
  // On which of its days the runs of a gap are missing is not known, so each of them could have lost all.
  const missing = new Map<Day, Map<number, number>>()
  for (const gap of gapsOf(runs)) {
    for (const part of deletedParts(gap, read, days)) {
      for (const day of days) {
        if (!touches(part, day)) continue
        const ofDay = missing.get(day) ?? new Map<number, number>()
        missing.set(day, ofDay.set(gap.workflow, (ofDay.get(gap.workflow) ?? 0) + gap.missing))
      }
    }
  }
  const saved = savedRuns(runs)
  const poor = new Set<Day>()
  for (const [day, ofDay] of missing) {
    const there = saved.filter(({ created }) => created >= day.start && created < day.end)
    const all = [...ofDay.values()].reduce((sum, count) => sum + count, 0)
    const isPoor = [...ofDay].some(([workflow, count]) =>
      isHole(count, there.filter((run) => run.workflowId === workflow).length),
    )
    if (isPoor || isHole(all, there.length)) poor.add(day)
  }
  return poor
}

/**
 * How many runs can be missing on some of the days, for example on those that count. Nobody knows on which of its days
 * the runs of a gap are missing, so all of them count, but only once.
 */
export function deletedOn(
  some: readonly Day[],
  days: readonly Day[],
  runs: readonly Numbered[],
  read: readonly Stretch[],
): number {
  const isThere = (part: Stretch) => some.some((day) => touches(part, day))
  return gapsOf(runs)
    .filter((gap) => deletedParts(gap, read, days).some(isThere))
    .reduce((sum, { missing }) => sum + missing, 0)
}

/** Whether something has a moment of a day. */
export const touches = ({ from, to }: Stretch, day: Day): boolean => from < day.end && to >= day.start

/** Whether something lies completely in one of these stretches. */
export const isInside = ({ from, to }: Stretch, stretches: readonly Stretch[]): boolean =>
  stretches.some((stretch) => stretch.from <= from && to <= stretch.to)

/**
 * The parts of a gap in which GitHub can have deleted runs. If a gap has time that no import has read, the missing runs
 * are there, and the days at its ends are complete. But a working day that was read and has none of these runs is not.
 */
function deletedParts(gap: Gap, read: readonly Stretch[], days: readonly Day[]): Stretch[] {
  if (isInside(gap, read)) return [gap]
  return read
    .map(({ from, to }) => ({ from: Math.max(from, gap.from), to: Math.min(to, gap.to) }))
    .filter((part) => days.some((day) => day.weekday < 5 && part.from <= day.start && part.to >= day.end))
}

/**
 * How many runs of a repository GitHub deleted before an import could save them. `known`: what is missing there is no
 * news. `read`: only there somebody has looked, so elsewhere a missing run can still exist.
 */
export function lostSince(runs: readonly Numbered[], read: readonly Stretch[], known: readonly Stretch[]): number {
  const [stretches, before] = [join(read), join(known)]
  const missing = new Map<number, number>()
  for (const gap of gapsOf(runs)) {
    if (isInside(gap, before) || !isInside(gap, stretches)) continue
    missing.set(gap.workflow, (missing.get(gap.workflow) ?? 0) + gap.missing)
  }
  const saved = runs.filter(
    ({ attempt, created }) => attempt === 1 && !isInside({ from: created, to: created }, before),
  )
  let lost = 0
  for (const [workflow, count] of missing) {
    if (isHole(count, saved.filter((run) => run.workflowId === workflow).length)) lost += count
  }
  return lost
}

/** Stretches that touch or overlap become one. */
export function join(stretches: readonly Stretch[]): Stretch[] {
  const joined: Stretch[] = []
  for (const { from, to } of stretches.toSorted((a, b) => a.from - b.from)) {
    const last = joined.at(-1)
    if (last && from <= last.to) last.to = Math.max(last.to, to)
    else joined.push({ from, to })
  }
  return joined
}
