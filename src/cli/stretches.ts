import type { Ms, StoredRead, Stretch } from '../core/contract.ts'
import { join } from '../core/workload/gaps.ts'

const DAY = 86_400_000
/** GitHub lets people repeat a run for 30 days, and a run can take days to end. */
const FINAL = 32 * DAY
/**
 * What had not ended when it was saved can take longer: up to 30 days until somebody repeats the run, and then up to 35
 * days until it has ended (https://docs.github.com/en/actions/reference/limits).
 */
const FINAL_IF_OPEN = 65 * DAY
/** A fault of GitHub can last for hours, so imports that are less far apart are like one look at it. */
const APART = DAY / 2
/** The report needs the newest days. The rest begins with the oldest, because GitHub deletes those next. */
const NEWEST = 35
/** GitHub deletes runs after 90 days if nobody chose another time, so somebody must hear of a forgotten one before. */
export const IMPORT_AGAIN = 30 * DAY

/** A time that an import has read, and when. */
export interface Read extends Stretch {
  at: Ms
  /** So many more runs GitHub counted than it showed. */
  hidden?: number | undefined
}

export const timesOf = (reads: readonly StoredRead[]): Read[] =>
  reads.map(({ at, from, to, hidden }) => ({ at: Date.parse(at), from: Date.parse(from), to: Date.parse(to), hidden }))

/** The last moment that was read. In ten years a daily import writes so many lines that Math.max(...times) would fail. */
export const endOf = (reads: readonly Stretch[]): Ms => reads.reduce((last, { to }) => Math.max(last, to), 0)

/**
 * The times that an import must read (again): those that no import read more than 32 days later, and those that only one
 * import read so late, if GitHub counted more runs than it showed. Days are in UTC, each as its first moment. `open`:
 * those with something that had not ended when it was saved. They count for longer. `again`: those to read in any case.
 */
export function toList(
  reads: readonly Read[],
  from: Ms,
  to: Ms,
  open: Iterable<Ms> = [],
  again: Iterable<Ms> = [],
): Stretch[] {
  const unreadIn = (some: readonly Read[], stretch: Stretch, later: Ms) =>
    unread(some, Math.max(from, stretch.from), Math.min(to, stretch.to), later)
  const dayFrom = (day: Ms) => ({ from: day, to: day + DAY })
  const known = reads.filter((read) => read.from < to && read.to > from)
  /** What was hidden from an import that read it so late, so that another one must read it. Only the first asks for it. */
  const hiddenFrom = (one: Read) => {
    const late = { from: one.from, to: Math.min(one.to, one.at - FINAL) }
    const isOther = ({ at, hidden }: Read) => at < one.at || at - one.at >= APART || (at > one.at && !hidden)
    const others = known.filter((read) => read.from < late.to && read.to > late.from && isOther(read))
    return unreadIn(others, late, FINAL)
  }
  return join([
    ...unread(known, from, to, FINAL),
    ...[...open].flatMap((day) => unreadIn(known, dayFrom(day), FINAL_IF_OPEN)),
    ...[...again].flatMap((day) => unreadIn([], dayFrom(day), 0)),
    ...known.filter(({ hidden }) => hidden).flatMap(hiddenFrom),
  ])
}

/** Whether two imports that are far enough apart have read a moment since another one. */
export function isReadTwice(reads: readonly Read[], moment: Ms, since: Ms): boolean {
  let [first, last] = [Infinity, 0]
  for (const { at, from, to } of reads) {
    if (at < since || from > moment || to <= moment) continue
    first = Math.min(first, at)
    last = Math.max(last, at)
  }
  return last - first >= APART
}

/** The times that no import read so much later. */
function unread(reads: readonly Read[], from: Ms, to: Ms, later: Ms): Stretch[] {
  const result: Stretch[] = []
  let start = from
  for (const read of reads.toSorted((a, b) => a.from - b.from)) {
    const end = Math.min(read.to, read.at - later)
    if (end <= start || end <= read.from) continue
    if (read.from > start) result.push({ from: start, to: Math.min(read.from, to) })
    start = end
    if (start >= to) break
  }
  if (start < to) result.push({ from: start, to })
  return result.filter((stretch) => stretch.from < stretch.to)
}

/** The stretches in pieces of one day in UTC, in the order in which they are loaded. */
export function slicesOf(stretches: readonly Stretch[], now: Ms): Stretch[] {
  const slices: Stretch[] = []
  for (const { from, to } of stretches) {
    for (let start = from; start < to;) {
      const end = Math.min(to, Math.floor(start / DAY) * DAY + DAY)
      slices.push({ from: start, to: end })
      start = end
    }
  }
  return slices.toSorted(byOrder(now))
}

/** Whether something is in the newest 35 days. */
export const isNew = ({ from }: Stretch, now: Ms): boolean => Math.floor(now / DAY) - Math.floor(from / DAY) < NEWEST

/** The newest 35 days, the newest first, then the oldest first. */
export function byOrder(now: Ms): (a: Stretch, b: Stretch) => number {
  return (a, b) => {
    if (isNew(a, now) !== isNew(b, now)) return isNew(a, now) ? -1 : 1
    return isNew(a, now) ? b.from - a.from : a.from - b.from
  }
}
