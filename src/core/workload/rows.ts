import type { History, Job, Ms, Run, SkippedJob } from '../contract.ts'
import { isNamed, standsFor } from '../names.ts'

// The runs of a repository with their jobs, and which of them belong together (rules 2.6 and 2.7).

/** A run with its rows. */
export interface Rows {
  run: Run
  jobs: Job[]
  skipped: SkippedJob[]
}

export interface NamedRows extends Rows {
  /** Its jobs that must be green. */
  required: Job[]
  /** When GitHub skipped such jobs. */
  notRun: Ms[]
  /** The names in `doneWhen` that its rows have. */
  names: string[]
  /** Those for which the row of a skipped matrix, or of a skipped call of a workflow, can stand. */
  perhaps: string[]
}

export function byRepository(history: History): Rows[][] {
  const all = history.runs.map((run): Rows => ({ run, jobs: [], skipped: [] }))
  for (const job of history.jobs) all[job.run]?.jobs.push(job)
  for (const job of history.skipped) all[job.run]?.skipped.push(job)
  const repositories = history.repositories.map((): Rows[] => [])
  for (const rows of all) repositories[rows.run.repository]?.push(rows)
  return repositories
}

export function withNames(all: readonly Rows[], doneWhen: readonly string[]): NamedRows[] {
  const named = remember((name) => doneWhen.filter((entry) => isNamed(entry, name)))
  const required = all.map(({ jobs }) => jobs.filter(({ name }) => named(name).length > 0))
  /** The names of the required jobs that each workflow had, and of those that were there beside each skipped row. */
  const [had, beside] = [new Map<number, Set<string>>(), new Map<string, Set<string>>()]
  for (const [i, { run, skipped }] of all.entries()) {
    add(had, run.workflowId, required[i])
    for (const { name } of skipped) add(beside, name, required[i])
  }
  // The row of a skipped matrix only stands for jobs that its workflow had in other runs. A job runs or is skipped: if a
  // run has the job itself, the row belongs to another one.
  const perhapsIn = new Map(
    [...had].map(([workflow, names]) => {
      const isMeant = (row: string) => (name: string) => standsFor(row, name) && !beside.get(row)?.has(name)
      return [workflow, remember((row) => unique([...names].filter(isMeant(row)).flatMap(named)))]
    }),
  )
  return all.map((rows, i) => {
    const perhaps = ({ name }: SkippedJob) => perhapsIn.get(rows.run.workflowId)?.(name) ?? []
    const isRequired = (row: SkippedJob) => named(row.name).length > 0 || perhaps(row).length > 0
    return {
      ...rows,
      required: required[i] ?? [],
      notRun: rows.skipped.filter(isRequired).map(({ at }) => at),
      names: unique([...(required[i] ?? []), ...rows.skipped].flatMap(({ name }) => named(name))),
      perhaps: unique(rows.skipped.flatMap(perhaps)),
    }
  })
}

const unique = (names: readonly string[]) => [...new Set(names)]

function add<T>(map: Map<T, Set<string>>, key: T, jobs: readonly Job[] = []): void {
  const names = map.get(key) ?? new Set()
  for (const { name } of jobs) names.add(name)
  map.set(key, names)
}

/** Many jobs have the same name, and looking at a name takes time. */
function remember<T>(find: (name: string) => T): (name: string) => T {
  const known = new Map<string, T>()
  return (name) => {
    const found = known.get(name) ?? find(name)
    known.set(name, found)
    return found
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Which of them belong together.

export const hasRunOf = (push: readonly NamedRows[], workflows: ReadonlySet<number>) =>
  push.some(({ run }) => workflows.has(run.workflowId))

export const idOf = (push: readonly NamedRows[]) => push[0]?.run.push ?? 0
export const createdAt = (push: readonly NamedRows[] | undefined): Ms => push?.[0]?.run.created ?? 0
export const branchOf = (push: readonly NamedRows[] | undefined) => push?.[0]?.run.branch
export const firstOfBranches = (pushes: readonly NamedRows[][]) =>
  [...Map.groupBy(pushes, branchOf).values()].flatMap((some) => some.slice(0, 1))

/** The runs of every push. */
const byPush = (runs: readonly NamedRows[]): NamedRows[][] => [...Map.groupBy(runs, ({ run }) => run.push).values()]

const firstAttempts = (runs: readonly NamedRows[], isQueue: boolean) =>
  runs.filter(({ run }) => run.attempt === 1 && (run.branchKind === 'merge queue') === isQueue)

export const runsOfQueue = (runs: readonly NamedRows[]) => byPush(firstAttempts(runs, true))

export const isRequest = ({ run }: { run: Run }) => run.event === 'pull_request' || run.event === 'pull_request_target'
export const isToBranch = ({ run }: { run: Run }) => run.event === 'push' && run.branchKind !== 'default'

const beforeMerge = (runs: readonly NamedRows[]) =>
  firstAttempts(runs, false).filter((run) => isRequest(run) || isToBranch(run))

/** The runs for every push to a branch, whether there was a pull request or not. */
export const runsOfBranches = (runs: readonly NamedRows[]) => byPush(beforeMerge(runs))

/** The runs for pull requests and for the pushes to their branches, or only the latter if no other run has such a job. */
export function runsOfRequests(runs: readonly NamedRows[]): NamedRows[][] {
  const first = beforeMerge(runs)
  const hasJob = ({ required }: NamedRows) => required.length > 0
  const requests = first.filter(isRequest)
  const withJob = requests.filter(hasJob)
  const toBranches = first.filter(isToBranch)
  if (requests.length === 0 || (withJob.length === 0 && toBranches.some(hasJob))) return byPush(toBranches)
  // the trigger can have changed from one event to the other
  const begin = withJob[0]?.run.created ?? -Infinity
  const end = withJob.at(-1)?.run.created ?? Infinity
  const isAlone = (push: readonly NamedRows[]) =>
    (createdAt(push) < begin || createdAt(push) > end) && push.some(hasJob)
  return byPush(first).filter((push) => push.some(isRequest) || isAlone(push))
}

/**
 * Whether nobody knows which jobs a run had: GitHub's record has none of them although it was not skipped, for example
 * because of a mistake in its file, or GitHub did not show all of them (rule 1.6).
 */
export const isUnknown = ({ run, jobs, skipped }: Rows) =>
  run.unread !== null || (!run.skipped && jobs.length + skipped.length === 0)
