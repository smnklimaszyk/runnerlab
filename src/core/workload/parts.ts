import type { Job, Ms } from '../contract.ts'
import { BRANCH_TIME } from '../thresholds.ts'
import { branchOf, createdAt, idOf, isRequest, type NamedRows, runsOfBranches } from './rows.ts'

/** The jobs of a run that matter: the required ones, or all. */
type JobsOf = (rows: NamedRows) => readonly Job[]

/**
 * Rule 2.6: the ids of the pushes that started only some of the workflows, for example because somebody edited the title
 * of a pull request. Their branch ran a workflow shortly before that they did not run, and that usually takes longer
 * than those that they ran. Workflows that never had a job that matters are not looked at.
 */
export function partsOf(runs: readonly NamedRows[], jobsOf: JobsOf): Set<number> {
  const pushes = runsOfBranches(runs)
  const usual = usualTimes(pushes.flat(), jobsOf)
  // when a branch ran a workflow last, for a pull request and for a push
  const forRequest = new Map<string, Ms>()
  const forPush = new Map<string, Ms>()
  const parts = new Set<number>()
  for (const push of pushes) {
    const [branch, created] = [branchOf(push), createdAt(push)]
    const ran = push.map(({ run }) => run).filter(({ workflowId, skipped }) => usual.has(workflowId) && !skipped)
    // nobody knows the branch, or none of them ran
    if (!branch || ran.length === 0) continue
    const own = new Set(ran.map(({ workflowId }) => workflowId))
    const longest = Math.max(...Array.from(own, (workflow) => usual.get(workflow) ?? 0))
    // for the event `push` GitHub only compares the new changes, so a commit can need fewer workflows than the last one
    const isCommit = push.some((rows) => !isRequest(rows))
    const ranBefore = (workflow: number) =>
      [forRequest, ...(isCommit ? [] : [forPush])].some(
        (last) => created - (last.get(`${branch} ${workflow}`) ?? -Infinity) <= BRANCH_TIME,
      )
    if ([...usual].some(([workflow, time]) => time > longest && ranBefore(workflow))) parts.add(idOf(push))
    for (const run of ran) (isRequest({ run }) ? forRequest : forPush).set(`${branch} ${run.workflowId}`, created)
  }
  return parts
}

/** For every workflow that had such jobs the middle value of its times, from the creation of a run to the end of the last. */
function usualTimes(runs: readonly NamedRows[], jobsOf: JobsOf): ReadonlyMap<number, Ms> {
  const times = new Map<number, Ms[]>()
  for (const rows of runs) {
    const jobs = jobsOf(rows)
    if (jobs.length === 0) continue
    const { workflowId, created, cancelled } = rows.run
    const ends = jobs.flatMap(({ started, ended }) => (started !== null && ended !== null ? ended : []))
    const some = times.get(workflowId) ?? []
    if (ends.length > 0 && !cancelled) some.push(Math.max(...ends) - created)
    times.set(workflowId, some)
  }
  const middle = (some: readonly Ms[]) => some.toSorted((a, b) => a - b)[Math.floor((some.length - 1) / 2)] ?? 0
  return new Map([...times].map(([workflow, some]) => [workflow, middle(some)]))
}
