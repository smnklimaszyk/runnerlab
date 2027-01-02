import type { History, Job, Ms, Stretch } from '../contract.ts'
import { AFTER_FAILURE, LATE_START, TIME_TO_STOP } from '../thresholds.ts'
import type { Found } from './find.ts'
import { createdAt, idOf, isRequest, isToBranch, isUnknown, type NamedRows, type Rows } from './rows.ts'
import { type Source, sourcesOf } from './sources.ts'

/** Why a push does not count. Of several reasons the first one is told. */
const REASONS = ['only some', 'not ended', 'cancelled', 'no jobs', 'job missing', 'nothing ran'] as const
type Reason = (typeof REASONS)[number]

/** The runs of one commit for a pull request, or for the merge queue: what a person waits for (rules 2.6 and 2.7). */
export interface Push {
  repository: number
  id: number
  /** The creation of its first run. */
  created: Ms
  /** The end of its last job that must be green. null if it does not count. */
  ended: Ms | null
  counts: true | Reason
  /** The names in `doneWhen` that one of its jobs has. */
  had: string[]
  /** Those that none has, although a workflow ran that has them in other pushes, or its file did not exist. */
  lacked: string[]
  /** One of its runs with a required job began long after it. */
  late: boolean
  /** One of its runs with a required job was repeated. */
  repeated: boolean
}

/** Rule 2.6: the pull requests of all repositories by creation. `during` are the days of the report. */
export const pushesOf = (found: readonly Found[], during: Stretch): Push[] => measured(found, 'requests', during)

/** Rule 2.7: what the merge queue tested, by creation. */
export const mergesOf = (found: readonly Found[], during: Stretch): Push[] => measured(found, 'merges', during)

/** Whether a repository has runs before a merge. Without them there is no job that must be green. */
export const hasRequests = (history: History, repository: number): boolean =>
  history.runs.some(
    (run) =>
      run.repository === repository && (run.branchKind === 'merge queue' || isRequest({ run }) || isToBranch({ run })),
  )

function measured(all: readonly Found[], kind: 'requests' | 'merges', during: Stretch): Push[] {
  const pushes = all.flatMap((found) => {
    const sources = sourcesOf(found, kind, during)
    const again = new Set(found.runs.flatMap(({ run }) => (run.attempt > 1 ? run.id : [])))
    const isRepeated = ({ run, required }: NamedRows) => required.length > 0 && again.has(run.id)
    return found[kind].map((push) => ({
      ...measure(push, sources, found.parts.has(idOf(push))),
      repeated: push.some(isRepeated),
    }))
  })
  return pushes.toSorted((a, b) => a.created - b.created || a.id - b.id)
}

function measure(push: readonly NamedRows[], sources: readonly Source[], isPart: boolean): Omit<Push, 'repeated'> {
  const runs = withoutReplaced(push)
  const created = createdAt(push)
  const required = runs.flatMap((rows) => rows.required)
  const names = new Set(runs.flatMap((rows) => rows.names))
  const perhaps = new Set(runs.flatMap((rows) => rows.perhaps))
  const isSkipped = (workflow: number) => runs.every(({ run }) => run.workflowId !== workflow || run.skipped)
  const canHaveJob = (workflow: number) => sources.some(({ workflows }) => workflows.has(workflow))
  // another workflow can have a job of the same name, and the slower one of them tells when the push was done
  const without = runs.filter((rows) => {
    const own = sources.filter(({ workflows }) => workflows.has(rows.run.workflowId))
    return !isSkipped(rows.run.workflowId) && own.some(({ name }) => ![...rows.names, ...rows.perhaps].includes(name))
  })
  const lacked = sources
    .filter(({ name }) => !names.has(name) && !perhaps.has(name))
    .map((source) => ({ ...source, from: runs.filter(({ run }) => source.workflows.has(run.workflowId)) }))
    .filter(({ from, first, last }) =>
      from.length > 0
        ? from.every((rows) => without.includes(rows) && rows.run.done && !rows.run.cancelled && !isUnknown(rows))
        : created < first || created > last,
    )

  const isTrue: Record<Reason, boolean> = {
    'only some': isPart,
    'not ended':
      required.some(({ open, ended }) => open !== null || ended === null) || without.some(({ run }) => !run.done),
    cancelled: runs.some(hasGivenUpJob) || without.some(isGivenUp),
    'no jobs': without.some(isUnknown) || runs.some(({ run }) => run.unread !== null && canHaveJob(run.workflowId)),
    'job missing': lacked.length > 0,
    'nothing ran': !required.some(({ started }) => started !== null),
  }
  const reason = REASONS.find((why) => isTrue[why])
  // the jobs of a run that GitHub skipped as a whole are not needed. Its rows are only known if somebody repeated it
  const needed = runs.filter(({ run }) => !run.skipped)
  const ends = needed.flatMap((rows) => [...rows.required.map(({ ended }) => ended ?? 0), ...rows.notRun])
  return {
    repository: push[0]?.run.repository ?? 0,
    id: idOf(push),
    created,
    ended: reason === undefined ? ends.reduce((last, end) => Math.max(last, end), 0) : null,
    counts: reason ?? true,
    had: sources.map(({ name }) => name).filter((name) => names.has(name)),
    lacked: lacked.map(({ name }) => name),
    late: needed.some((rows) => rows.required.length + rows.notRun.length > 0 && isLate(rows, created)),
  }
}

/** Whether the first job of a run was created long after the push. */
function isLate({ jobs, skipped }: Rows, pushed: Ms): boolean {
  const begins = [...jobs.flatMap(({ ready }) => ready ?? []), ...skipped.map(({ at }) => at)]
  return begins.length > 0 && begins.every((time) => time - pushed > LATE_START)
}

/**
 * A workflow can start twice for one commit, for example when a label is set. The last run with a required job counts. If
 * it starts for `push` and for `pull_request`, one of the two can stop the other. Then only the other event counts.
 */
function withoutReplaced(push: readonly NamedRows[]): NamedRows[] {
  const last = new Map<string, number>()
  const key = ({ run }: NamedRows) => `${run.workflowId} ${run.event}`
  for (const [i, rows] of push.entries()) {
    if (rows.required.some(({ started, open }) => started !== null || open !== null)) last.set(key(rows), i)
  }
  const left = push.filter((rows, i) => i >= (last.get(key(rows)) ?? 0))
  const isWhole = (rows: NamedRows) => !isGivenUp(rows) && rows.required.some(({ started }) => started !== null)
  const whole = left.filter(isWhole).map(({ run }) => run)
  const isStopped = ({ run }: NamedRows) =>
    whole.some(({ workflowId, event }) => workflowId === run.workflowId && event !== run.event)
  return left.filter((rows) => !isGivenUp(rows) || !isStopped(rows))
}

/** Whether a required job was cancelled, or perhaps skipped because of that, before the result was known. */
function hasGivenUpJob(rows: NamedRows): boolean {
  if (rows.required.some(({ result, ended }) => result === 'cancelled' && !isAfterFailure(ended, rows.jobs)))
    return true
  const stopped = firstStop(rows.jobs)
  // a job with `if: always()` still runs after the others were stopped, but nobody waits for it any more
  const isTooLate = ({ started }: Job) => stopped !== null && started !== null && started >= stopped
  if (!isAfterFailure(stopped, rows.jobs) && rows.required.some(isTooLate)) return true
  return isGivenUp(rows) && rows.notRun.some((at) => stopped === null || at >= stopped - TIME_TO_STOP)
}

/** Whether a run was cancelled, but not because one of its jobs had failed. */
const isGivenUp = ({ run, jobs }: Rows) => run.cancelled && !isAfterFailure(firstStop(jobs), jobs)

/** The end of the first job that was cancelled. */
function firstStop(jobs: readonly Job[]): Ms | null {
  const ends = jobs.flatMap(({ result, ended }) => (result === 'cancelled' && ended !== null ? ended : []))
  return ends.length > 0 ? Math.min(...ends) : null
}

/** Rule 2.4: whether a job of this run had failed up to two minutes before. */
const isAfterFailure = (time: Ms | null, jobs: readonly Job[]) =>
  time !== null &&
  jobs.some(
    ({ result, ended }) => result === 'failure' && ended !== null && ended <= time && time - ended <= AFTER_FAILURE,
  )
