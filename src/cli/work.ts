import { type Month, type Place, readMonths, readReads } from '../archive/archive.ts'
import { grouped } from '../core/answer/words.ts'
import type { Ms, StoredRun, Stretch } from '../core/contract.ts'
import { READ_BEFORE } from '../core/thresholds.ts'
import { lostSince, type Numbered } from '../core/workload/gaps.ts'
import { lacksJobs } from '../github/answers.ts'
import type { Client } from '../github/client.ts'
import { isIncomplete, listRuns, type Repository, type RunList, textOf } from '../github/lists.ts'
import { pushesOf, reduceRun } from '../github/reduce.ts'
import { type Damage, knownTimes, usableReads } from './damage.ts'
import type { Progress } from './progress.ts'
import { isReadTwice, type Read, slicesOf, toList } from './stretches.ts'

const DAY = 86_400_000

/** One day of a repository. */
export interface Slice extends Stretch {
  /** Runs of this day that are not saved as GitHub shows them now. */
  runs: StoredRun[]
  /** So many more runs GitHub counted than it showed, in the lists with this day. null: too many to call it read. */
  hidden: number | null
}

/** What an import has to do for one repository. */
export interface Work {
  repository: Repository
  place: Place
  /** When its runs were listed. Every line that says what was read carries this time. */
  at: string
  slices: Slice[]
  listed: { runs: number; oldest: Ms | null }
  /** How many runs GitHub counted in its lists and how many of them it showed, and where some are missing. */
  counts: Omit<RunList, 'runs'>
  /** So many runs were deleted on GitHub before this import could save them. */
  lost: number
  /** Which jobs of this attempt GitHub did not show to an earlier import either. */
  lacked(run: StoredRun): 'none' | 'some' | 'all'
}

/** A run that was skipped as a whole has no job that ran. If it was repeated, the attempts before can have some. */
export const hasJobs = (run: StoredRun): boolean => run.conclusion !== 'skipped' || run.run_attempt > 1

/** Lists the runs of a repository and compares them with what is saved. */
export async function listWork(
  client: Client,
  repository: Repository,
  root: string,
  time: Stretch,
  now: Ms,
  damage: Damage,
  progress: Progress,
): Promise<Work> {
  const place = { provider: 'github', host: 'github.com', repository: repository.id } as const
  const stored = readReads(root, place)
  damage.found(place, stored.damaged)
  const reads = usableReads(stored)
  const saved = savedIn(readMonths(root, place), reads)
  const stretches = toList(reads, time.from, time.to, saved.open, saved.again)

  /** The first page of a long list is read again with a part of it. */
  const seen = new Set<number>()
  const runs = new Map<number, StoredRun>()
  const counts: Work['counts'] = { counted: 0, shown: 0, hidden: [] }
  for (const stretch of stretches) {
    const list = await listRuns(client, repository, stretch.from - READ_BEFORE, stretch.to, (rows) => {
      for (const run of rows) if (isInside(run, stretch)) seen.add(run.id)
      progress.show(`Reading the list of runs of ${repository.name}: ${grouped(seen.size)}`)
    })
    counts.counted += list.counted
    counts.shown += list.shown
    counts.hidden.push(...list.hidden)
    const pushes = pushesOf(list.runs)
    for (const run of list.runs) {
      if (isInside(run, stretch)) runs.set(run.id, reduceRun(run, repository, pushes.get(run.id) ?? run.id))
    }
  }
  const byDay = Map.groupBy(
    [...runs.values()].filter((run) => !saved.has(run)).toSorted((a, b) => a.id - b.id),
    (run) => dayOf(run),
  )
  // not Math.min(...times): with more than about 120,000 runs that exceeds the stack
  const oldest = [...runs.values()].reduce((least, run) => Math.min(least, Date.parse(run.created_at)), Infinity)
  const slices = slicesOf(stretches, now).map((slice) => {
    const lists = counts.hidden.filter(({ from, to }) => from < slice.to && slice.from < to)
    return {
      ...slice,
      runs: (byDay.get(Math.floor(slice.from / DAY) * DAY) ?? []).filter((run) => isInside(run, slice)),
      hidden: lists.some(isIncomplete) ? null : hiddenIn(lists),
    }
  })
  // What GitHub does not show is not deleted. If it is much, nobody can tell the two apart, so these days wait.
  const read = [...reads, ...slices.filter(({ hidden }) => hidden !== null)]
  const lost = lostBetween(saved.runs, runs.values(), knownTimes(stored), read)
  return {
    repository,
    place,
    at: textOf(now),
    slices,
    listed: { runs: runs.size, oldest: runs.size > 0 ? oldest : null },
    counts,
    lost: Math.max(0, lost - hiddenIn(counts.hidden.filter((list) => !isIncomplete(list)))),
    lacked: (run) => {
      if (saved.partly.get(run.id) === run.run_attempt) return 'some'
      return saved.refused.get(run.id) === run.run_attempt ? 'all' : 'none'
    },
  }
}

/** So many more runs GitHub counted in these lists than it showed. */
const hiddenIn = (lists: RunList['hidden']): number =>
  lists.reduce((sum, { counted, shown }) => sum + counted - shown, 0)

function isInside(run: { created_at: string }, { from, to }: Stretch): boolean {
  const created = Date.parse(run.created_at)
  return created >= from && created < to
}

/** How many runs were deleted before an import could save them. Their numbers are missing, although all was listed. */
function lostBetween(
  saved: ReadonlyMap<number, Numbered>,
  listed: Iterable<StoredRun>,
  known: readonly Stretch[],
  read: readonly Stretch[],
): number {
  const all = new Map(saved)
  for (const run of listed) all.set(run.id, numbered(run))
  const byCreation = [...all.values()].toSorted((a, b) => a.created - b.created)
  return lostSince(byCreation, read, known)
}

/** All attempts of a run have one number, and its jobs do not matter here. */
const numbered = (run: StoredRun): Numbered => ({
  id: run.id,
  workflowId: run.workflow_id,
  number: run.run_number,
  attempt: 1,
  created: Date.parse(run.created_at),
  lost: false,
})

/** The day in UTC on which a run was created, as its first moment. */
const dayOf = (run: StoredRun): Ms => Math.floor(Date.parse(run.created_at) / DAY) * DAY

interface Saved {
  runs: Map<number, Numbered>
  /** The days with something that had not ended. */
  open: Set<Ms>
  /**
   * The days with a run whose jobs GitHub did not show, however old they are, and those with a run of which it perhaps
   * did not show all jobs, if only one import has looked since.
   */
  again: Set<Ms>
  refused: Month['refused']
  /**
   * The same of runs of which GitHub showed only some of the jobs, also if the others were saved before. If only a few
   * are missing, no import has said so.
   */
  partly: Map<number, number>
  /** Whether nothing can be new about a run: this attempt is saved with this end, with all jobs and with its push. */
  has(run: StoredRun): boolean
}

const stateOf = (run: StoredRun) => `${run.run_attempt}:${run.conclusion}`

function savedIn(months: Iterable<Month>, reads: readonly Read[]): Saved {
  const runs = new Map<number, Numbered>()
  const [open, again] = [new Set<Ms>(), new Set<Ms>()]
  const whole = new Map<number, StoredRun>()
  const [refused, partly] = [new Map<number, number>(), new Map<number, number>()]
  for (const month of months) {
    for (const [id, attempt] of month.refused) refused.set(id, attempt)
    const jobs = Map.groupBy(month.jobs, (job) => job.run_id)
    for (const [i, run] of month.runs.entries()) {
      // they are sorted, and the last attempt came with the jobs of all
      if (month.runs[i + 1]?.id === run.id) continue
      const own = jobs.get(run.id) ?? []
      const isOpen = [run, ...own].some(({ status }) => status !== 'completed')
      const isUnread = lacksJobs(run.jobs, own.length)
      const isSure =
        run.jobs === undefined || isReadTwice(reads, Date.parse(run.created_at), Date.parse(run.updated_at))
      // One that succeeded had jobs, and one whose jobs GitHub refused once can have some. Until they are there, it is
      // worth a request as long as its day is listed anyway.
      const canHaveMore =
        run.jobs !== undefined && (refused.has(run.id) || (run.jobs === 0 && run.conclusion === 'success'))
      runs.set(run.id, numbered(run))
      if (run.jobs && (isUnread || own.length >= run.jobs)) partly.set(run.id, run.run_attempt)
      if (isOpen && !isUnread) open.add(dayOf(run))
      else if (isUnread || !isSure) again.add(dayOf(run))
      else if (!canHaveMore) whole.set(run.id, run)
    }
  }
  const has = (run: StoredRun) => {
    const row = whole.get(run.id)
    // if its push is smaller now, GitHub had hidden the first run of it
    return row !== undefined && stateOf(row) === stateOf(run) && row.push <= run.push
  }
  return { runs, open, again, refused, partly, has }
}
