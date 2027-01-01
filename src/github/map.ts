import type { History, Job, Ms, Run, StoredJob, StoredRun, Where } from '../core/contract.ts'
import { GITHUB_RUNNER_ID } from '../core/thresholds.ts'
import { lacksJobs } from './answers.ts'

// Rules 1: GitHub's rows become records, and GitHub's habits are taken out.

/** GitHub ends a run after 35 days, and its waits count too (https://docs.github.com/en/actions/reference/limits). */
const LONGEST_RUN = 35 * 86_400_000

interface StoredMonth {
  runs: readonly StoredRun[]
  jobs: readonly StoredJob[]
}

export interface StoredRepository {
  name: string
  /** A run and all its jobs are in the same month. */
  months: Iterable<StoredMonth>
}

/** The runs and jobs of several repositories as one history, sorted by rule 0.4. */
export function mapHistory(repositories: readonly StoredRepository[]): History {
  const found: Attempt[] = []
  for (const [repository, { months }] of repositories.entries()) {
    for (const month of months) for (const attempt of mapMonth(repository, month)) found.push(attempt)
  }
  found.sort((a, b) => a.run.created - b.run.created || a.run.id - b.run.id || a.run.attempt - b.run.attempt)
  for (const [place, { jobs, skipped }] of found.entries()) {
    for (const job of jobs) job.run = place
    for (const job of skipped) job.run = place
  }
  return {
    repositories: repositories.map(({ name }) => name),
    runs: found.map(({ run }) => run),
    jobs: found.flatMap(({ jobs }) => jobs),
    skipped: found.flatMap(({ skipped }) => skipped),
    copies: found.flatMap(({ copies }) => copies),
  }
}

/** An attempt that was saved with all its jobs, and its end. If there is none, that is attempt 0, the creation. */
interface Whole {
  attempt: number
  end: Ms
}

/** A run with its rows, sorted by rule 1.1. The place of the run is set when the runs of all repositories are sorted. */
interface Attempt extends Pick<History, 'jobs' | 'skipped' | 'copies'> {
  run: Run
}

function* mapMonth(repository: number, { runs, jobs }: StoredMonth): Generator<Attempt> {
  const jobsOf = Map.groupBy(jobs, (job) => `${job.run_id}:${job.run_attempt}`)
  const rows = new Map(runs.map((row) => [`${row.id}:${row.run_attempt}`, row]))
  /** 1.6: whether too many jobs were missing when this row was saved. GitHub counts those of earlier attempts too. */
  const isUnread = ({ id, run_attempt: last, jobs: counted }: StoredRun) => {
    const saved = Array.from({ length: last }, (_, i) => jobsOf.get(`${id}:${i + 1}`)?.length ?? 0)
    return lacksJobs(
      counted,
      saved.reduce((sum, count) => sum + count, 0),
    )
  }
  /**
   * Whether an attempt was saved after its end, with all its jobs and those of the attempts before it. GitHub lists them
   * together, but an empty list says nothing about the earlier ones.
   */
  const isWhole = (row: StoredRun | undefined): boolean => {
    if (!row || !hasEnded(row) || isUnread(row)) return false
    return row.jobs !== 0 || row.run_attempt === 1 || isWhole(rows.get(`${row.id}:${row.run_attempt - 1}`))
  }
  /** The newest attempt before the last one that was saved whole. */
  const wholeBefore = (last: StoredRun): Whole => {
    for (let attempt = last.run_attempt - 1; attempt > 0; attempt--) {
      const row = rows.get(`${last.id}:${attempt}`)
      if (row && isWhole(row)) return { attempt, end: latestEndOf(row) }
    }
    return { attempt: 0, end: Date.parse(last.created_at) }
  }
  for (const row of lastAttempts(runs)) {
    const whole = isUnread(row) ? wholeBefore(row) : null
    for (let attempt = 1; ; attempt++) {
      const key = `${row.id}:${attempt}`
      const own = jobsOf.get(key) ?? []
      if (!rows.has(key) && own.length === 0) {
        if (attempt > row.run_attempt) break
        // the first one was there even if GitHub shows nothing of it, because somebody repeated it
        if (attempt > 1) continue
      }
      const before = whole && attempt > whole.attempt ? whole : null
      const result: Attempt = {
        run: toRun(repository, row, rows.get(key), attempt, own, before),
        jobs: [],
        skipped: [],
        copies: [],
      }
      for (const job of own.toSorted((a, b) => a.id - b.id)) {
        if (job.conclusion === 'skipped') {
          result.skipped.push({ run: -1, name: job.name, at: Date.parse(job.completed_at ?? job.created_at) })
        } else if (isCopy(job)) result.copies.push(Date.parse(job.created_at))
        else result.jobs.push(toJob(result.run, job))
      }
      yield result
    }
  }
}

/** GitHub also says 'completed' of a run that waits until somebody approves it. */
const hasEnded = (row: StoredRun) => row.status === 'completed' && row.conclusion !== 'action_required'

/** 1.1: a partial re-run copies the rows of the jobs that it does not run again. */
const isCopy = (row: StoredJob) => row.run_attempt > 1 && row.started_at !== null && row.started_at < row.created_at

function lastAttempts(runs: readonly StoredRun[]): Iterable<StoredRun> {
  const last = new Map<number, StoredRun>()
  for (const run of runs) if ((last.get(run.id)?.run_attempt ?? 0) < run.run_attempt) last.set(run.id, run)
  return last.values()
}

/**
 * When the last job of an attempt can have ended at the latest. GitHub writes this into `updated_at`, and changes it once
 * more about 90 days later, when it deletes the logs. Then only the beginning is known.
 */
function latestEndOf(row: StoredRun): Ms {
  const started = Date.parse(row.run_started_at ?? row.created_at)
  const limit = started + LONGEST_RUN
  if (row.status !== 'completed') return limit
  const updated = Date.parse(row.updated_at)
  return updated > limit ? started : updated
}

/**
 * One attempt of a run. GitHub lists only the last one. An older attempt takes from its row what is the same for all
 * attempts, and its jobs say how it ended, unless its own row was saved after its end. `before`: only if jobs of this
 * attempt are missing, the last one before it that was saved whole.
 */
function toRun(
  repository: number,
  last: StoredRun,
  row: StoredRun | undefined,
  attempt: number,
  jobs: readonly StoredJob[],
  before: Whole | null,
): Run {
  const created = Date.parse(last.created_at)
  const firstJob = Math.min(...jobs.map((job) => Date.parse(job.created_at)))
  const restarted = row?.run_started_at ? Date.parse(row.run_started_at) : firstJob
  const end = row && (attempt === last.run_attempt || hasEnded(row)) ? row : undefined
  const conclusion = end ? end.conclusion : conclusionOf(jobs, before === null, last)
  const arrives = attempt === 1 ? created : restarted
  // other attempts, of which nobody knows when they ran, can lie between the two
  const since = before?.attempt === attempt - 1 ? arrives : before?.end
  return {
    repository,
    id: last.id,
    attempt,
    number: last.run_number,
    workflow: last.path,
    workflowId: last.workflow_id,
    event: last.event,
    branch: last.branch,
    branchKind: last.branchKind,
    push: last.push,
    created,
    arrives,
    done: end ? hasEnded(end) : jobs.every((job) => job.status === 'completed'),
    cancelled: conclusion === 'cancelled',
    skipped: conclusion === 'skipped',
    lost: before === null && row?.status === 'completed' && row.conclusion === 'success' && jobs.length === 0,
    // an attempt ends before the next one begins, so the last one tells it if its own row does not
    unread: since === undefined ? null : { from: since, to: latestEndOf(end ?? last) },
  }
}

/**
 * Rule 2.4: whether an older attempt was cancelled, or skipped as a whole. Only its jobs can tell. If all of them were
 * skipped, somebody can have cancelled it before the first one began. But if GitHub skipped the last attempt as a whole,
 * the same conditions had skipped this one. `isAll`: none of its jobs is missing.
 */
function conclusionOf(jobs: readonly StoredJob[], isAll: boolean, last: StoredRun): 'cancelled' | 'skipped' | null {
  if (jobs.some((job) => job.conclusion === 'cancelled')) return 'cancelled'
  const isSkipped = isAll && jobs.length > 0 && jobs.every((job) => job.conclusion === 'skipped')
  if (!isSkipped) return null
  return last.conclusion === 'skipped' ? 'skipped' : 'cancelled'
}

const RESULTS = new Map<string | null, Job['result']>([
  ['success', 'success'],
  ['failure', 'failure'],
  ['timed_out', 'failure'],
  ['cancelled', 'cancelled'],
])

function toJob(run: Run, row: StoredJob): Job {
  const created = Date.parse(row.created_at)
  const completed = row.completed_at === null ? null : Date.parse(row.completed_at)
  const where = whereOf(row)
  const started = where === 'none' || row.started_at === null ? null : Date.parse(row.started_at)
  const group = row.runner_group_name?.toLowerCase() || null
  return {
    run: -1,
    id: row.id,
    name: row.name,
    labels: labelsOfJob(row.labels, group, run.id, run.attempt),
    group,
    runner: row.runner_name || null,
    where,
    // 1.3: without a runner, and ended when it was created: the jobs that it needs had not ended
    ready: started !== null ? Math.min(created, started) : completed !== null && completed <= created ? null : created,
    started,
    ended: completed === null ? null : Math.max(completed, started ?? completed),
    result: RESULTS.get(row.conclusion) ?? 'other',
    open: row.status === 'completed' ? null : row.status,
  }
}

/** 1.3 and 1.4. A job that succeeded has run, also if GitHub does not say where. */
function whereOf(row: StoredJob): Where {
  if (!row.runner_name) return row.conclusion === 'success' ? 'unclear' : 'none'
  if (row.runner_id === null) return 'unclear'
  if (row.runner_id < GITHUB_RUNNER_ID) return 'own'
  if (!row.runner_name.endsWith(String(row.runner_id))) return 'unclear'
  const larger = row.runner_group_name !== 'GitHub Actions' || row.labels.some((label) => /-x?large$/i.test(label))
  return larger ? 'larger' : 'github'
}

/** 1.5: lower case, sorted, without the id of the run and the number of the attempt directly after it. */
export function labelsOfJob(labels: readonly string[], group: string | null, run: number, attempt: number): string[] {
  const id = String(run)
  const own = () => new RegExp(`(?<!\\d)${id}(?!\\d)(?:[^a-z0-9]?${attempt}(?!\\d))?`, 'g')
  // Hardly any label has the id. A regular expression for every job would take half the time of a report.
  const without = (label: string) => (label.includes(id) ? label.replace(own(), '') : label)
  const clean = new Set(labels.map((label) => without(label.toLowerCase())).filter((label) => label !== ''))
  if (clean.size > 0) return [...clean].toSorted()
  return group === null ? [] : [`group:${group.toLowerCase()}`]
}
