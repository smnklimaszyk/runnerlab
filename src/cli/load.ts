import { type RunWithJobs, save } from '../archive/archive.ts'
import { counted, dayInWords, grouped } from '../core/answer/words.ts'
import type { Ms, StoredJob, StoredRead, StoredRun } from '../core/contract.ts'
import { lacksJobs } from '../github/answers.ts'
import { type Client, GitHubProblem } from '../github/client.ts'
import { getRepository, type JobList, listJobs, textOf } from '../github/lists.ts'
import { reduceJob } from '../github/reduce.ts'
import { isOfOne, type LeftOut } from './left-out.ts'
import type { Progress } from './progress.ts'
import { byOrder, isNew } from './stretches.ts'
import { hasJobs, type Slice, type Work } from './work.ts'

/** What was read is written after so many runs, or after a minute. */
const SAVE_RUNS = 200
const SAVE_TIME = 60_000
/** After every so many runs in a row without an answer the program asks whether GitHub still has the repository. */
const ASK = 3
/**
 * After so many in a row that it had never asked for before it gives up. They and the rest of their day are saved as runs
 * without an answer, so the next import gets further.
 */
const GIVE_UP = 12
/** After so many single runs for which it waited in vain it knows that GitHub answers, only not for some runs. */
const IN_VAIN = 3

export interface Loading {
  client: Client
  root: string
  /** The version of this program. */
  version: string
  /** The time of this import. */
  now: Ms
  progress: Progress
  leftOut: LeftOut
  timeLeft: (runs: number) => string
  /** The newest 35 days are saved, and older ones follow. */
  onNewest: () => void
}

/** A run whose jobs GitHub did not show, or not enough of them. The next import asks again. */
interface Unread {
  repository: string
  run: number
  why: string
  /** This import is the first that asked in vain. */
  isFirst: boolean
}

export interface Loaded {
  runs: number
  jobs: number
  /** Runs that GitHub deleted after they were listed. */
  deleted: number
  /** Without those of a repository that is left out, and those of the time in which GitHub answered nothing at all. */
  unread: Unread[]
  /** What ended it too early. */
  error: unknown
}

/**
 * Fetches the jobs of all runs and saves them, day by day. A run is saved together with all its jobs. That a day was
 * read is saved with its last runs, so an import that was killed goes on where it was.
 */
export async function load(works: readonly Work[], loading: Loading): Promise<Loaded> {
  const { client, root, version, now, progress, leftOut, timeLeft, onNewest } = loading
  const loaded: Loaded = { runs: 0, jobs: 0, deleted: 0, unread: [], error: null }
  const pending = new Map<Work, { runs: RunWithJobs[]; reads: StoredRead[] }>()
  let waiting = 0
  let saved = client.now()

  const write = () => {
    for (const [work, { runs, reads }] of pending) save(root, work.place, runs, reads, version)
    pending.clear()
    waiting = 0
    saved = client.now()
  }
  const keep = (work: Work) => {
    const rows = pending.get(work) ?? { runs: [], reads: [] }
    pending.set(work, rows)
    return rows
  }

  /** The repositories that are not left out, and for how many of their runs GitHub is still to be asked. */
  const left = new Map(works.map((work) => [work, work.slices.flatMap(({ runs }) => runs.filter(hasJobs)).length]))
  /** The runs of a repository without an answer since the last one that had one. */
  const silent = new Map<Work, Unread[]>()
  /** So many runs without an answer lay between others with one. */
  let inVain = 0

  const leaveOut = (work: Work, problem: unknown) => {
    silent.delete(work)
    loaded.unread = loaded.unread.filter(({ repository }) => repository !== work.repository.name)
    leftOut.add(work.repository.name, problem, left.size - 1)
    left.delete(work)
  }
  /** Leaves out a repository that GitHub does not show any more, or that is another one now. */
  const check = async (work: Work) => {
    const { id, name } = work.repository
    let problem: unknown = null
    try {
      const found = await getRepository(client, name)
      const message = `Another repository is called ${name} now. Import the old one by its new name.`
      if (found.id !== id) problem = new GitHubProblem('not found', message)
    } catch (error) {
      // if there is no answer to this either, then to nothing
      if (error instanceof GitHubProblem && error.kind === 'unavailable') {
        silent.clear()
        throw error
      }
      problem = error
    }
    if (problem !== null) leaveOut(work, problem)
  }
  /** `mark`: what the row of the run says if GitHub did not show all of its jobs. */
  const keepRun = (work: Work, run: StoredRun, jobs: StoredJob[] = [], mark: Pick<StoredRun, 'jobs'> = {}) =>
    keep(work).runs.push({ run: { ...run, ...mark }, jobs })
  const noteSilence = async (work: Work, slice: Slice, unread: Unread, problem: GitHubProblem) => {
    const runs = [...(silent.get(work) ?? []), unread]
    silent.set(work, runs)
    if (unread.isFirst && runs.filter(({ isFirst }) => isFirst).length === GIVE_UP) {
      // the next import then gets past this day, however many of its runs GitHub does not show. They come by their ids.
      for (const run of slice.runs) if (run.id > unread.run) keepRun(work, run, [], hasJobs(run) ? { jobs: null } : {})
      const message = `GitHub did not show the jobs of ${counted(runs.length, 'run')} in a row. ${problem.message}`
      leaveOut(work, new GitHubProblem(problem.kind, message))
    }
    // the runs of other repositories lie between those of this one, so all are counted together
    else if (sum(Array.from(silent.values(), ({ length }) => length)) % ASK === 0) await check(work)
  }
  const noteAnswer = (work: Work) => {
    const runs = silent.get(work) ?? []
    inVain += runs.length
    loaded.unread.push(...runs)
    silent.delete(work)
  }
  /**
   * Fetches the jobs of a run and keeps them. If GitHub does not show them, it keeps the run and says so in its row.
   * Returns whether GitHub does not have the run any more.
   */
  const loadRun = async (work: Work, slice: Slice, run: StoredRun): Promise<boolean> => {
    const { repository } = work
    if (!hasJobs(run)) {
      keepRun(work, run)
      loaded.runs++
      return false
    }
    const lacked = work.lacked(run)
    const isFirst = lacked === 'none'
    const unreadFor = (why: string): Unread => ({ repository: repository.name, run: run.id, why, isFirst })
    let list: JobList | null
    try {
      const patience = lacked === 'all' ? 'none' : isFirst && inVain < IN_VAIN ? 'long' : 'short'
      list = await listJobs(client, repository, run.id, patience)
    } catch (error) {
      if (!isOfOne(error)) throw error
      keepRun(work, run, [], { jobs: null })
      await noteSilence(work, slice, unreadFor(error.message), error)
      return false
    }
    noteAnswer(work)
    if (list === null) {
      // it cannot run any more, also if it did when it was listed
      keepRun(work, { ...run, status: 'completed' }, [], { jobs: null })
      return true
    }
    const jobs = list.jobs.map(reduceJob)
    if (lacksJobs(list.counted, jobs.length)) {
      keepRun(work, run, jobs, { jobs: list.counted })
      const shown = jobs.length === 0 ? 'none' : `only ${grouped(jobs.length)} of them`
      loaded.unread.push(unreadFor(`GitHub counts ${counted(list.counted, 'job')}, but showed ${shown}.`))
      return false
    }
    keepRun(work, run, jobs, markOf(run, jobs, list.counted))
    loaded.runs++
    loaded.jobs += jobs.length
    return false
  }

  const order = byOrder(now)
  const days = works
    .flatMap((work) => work.slices.map((slice) => ({ work, slice })))
    .toSorted((a, b) => order(a.slice, b.slice))
  const firstOld = days.findIndex(({ slice }) => !isNew(slice, now))
  let asked = 0
  try {
    for (const [i, { work, slice }] of days.entries()) {
      if (i > 0 && i === firstOld && sum(left.values()) > 0) {
        write()
        onNewest()
      }
      const { repository } = work
      let gone = 0
      for (const run of slice.runs) {
        const open = left.get(work)
        if (open === undefined) break
        const rest = sum(left.values())
        const day = dayInWords(run.created_at.slice(0, 10), work.at)
        const done = `${grouped(asked)} of ${grouped(asked + rest)} runs`
        progress.show(`${repository.name}, ${day}: ${done}, ${timeLeft(rest)} left`)
        if (hasJobs(run)) {
          left.set(work, open - 1)
          asked++
        }
        if (await loadRun(work, slice, run)) gone++
        if (++waiting >= SAVE_RUNS || client.now() - saved >= SAVE_TIME) write()
      }
      // "Not found" can also mean that the token has lost its right to see the repository
      if (left.has(work) && gone > 0) await check(work)
      if (!left.has(work)) continue
      loaded.deleted += gone
      // The next import must list this time again if much of it is missing. Of single runs their rows say it.
      const { hidden } = slice
      if (hidden === null) continue
      const { id, name, private: isPrivate } = repository
      keep(work).reads.push({
        at: work.at,
        from: textOf(slice.from),
        to: textOf(slice.to),
        repository: { id, name, private: isPrivate },
        ...(hidden > 0 && { hidden }),
      })
    }
  } catch (error) {
    loaded.error = error
  }
  for (const runs of silent.values()) loaded.unread.push(...runs)
  write()
  progress.clear()
  return loaded
}

/** Rule 1.6: what the row of a run says if GitHub perhaps did not show all of its jobs. */
function markOf(run: StoredRun, jobs: readonly StoredJob[], count: number): Pick<StoredRun, 'jobs'> {
  if (count > jobs.length) return { jobs: count }
  // an attempt that was skipped as a whole has none
  const attempt = run.conclusion === 'skipped' ? 1 : run.run_attempt
  const isEmpty = jobs.every((job) => job.run_attempt < attempt)
  return isEmpty && run.status === 'completed' ? { jobs: 0 } : {}
}

const sum = (numbers: Iterable<number>): number => {
  let all = 0
  for (const number of numbers) all += number
  return all
}
