import type { Ms, Stretch } from '../contract.ts'
import { FIRST_NUMBER, SOME_PUSHES } from '../thresholds.ts'
import type { Found } from './find.ts'
import { branchOf, createdAt, firstOfBranches, hasRunOf, idOf, type NamedRows } from './rows.ts'

// Rule 2.6: which workflows have the required jobs, and since when.

/** Where a name in `doneWhen` comes from. */
export interface Source {
  name: string
  /** The workflows that had it. */
  workflows: ReadonlySet<number>
  /** The creation of the first and of the last push for which their files existed, as far as the runs tell. */
  first: Ms
  last: Ms
}

/** What all runs of a repository tell about these workflows. */
interface Known {
  workflows: ReadonlySet<number>
  /** Runs from before the history are not missing. */
  canBeNew: boolean
  /** The creation of the last push, or state of the merge queue, that ran one of them. */
  lastRun: Ms
}

export function sourcesOf(
  { names, runs: all, requests, merges, parts }: Found,
  kind: 'requests' | 'merges',
  during: Stretch,
): Source[] {
  const pushes = { requests, merges }[kind]
  const lowest = new Map<number, number>()
  for (const { run } of all) lowest.set(run.workflowId, Math.min(run.number, lowest.get(run.workflowId) ?? run.number))
  // a workflow that stopped running for pull requests and still runs for the merge queue was not deleted
  const lastRun = new Map<number, Ms>()
  for (const push of [...requests, ...merges]) {
    for (const { run } of push) lastRun.set(run.workflowId, Math.max(createdAt(push), lastRun.get(run.workflowId) ?? 0))
  }
  const runs = pushes.flat()
  // a file that only ran by a schedule, for example, is new for pull requests when they start it too
  const [beganAtAll, beganHere] = [all, runs].map((some) => {
    const began = new Map<number, Ms>()
    for (const { run } of some) if (!began.has(run.workflowId)) began.set(run.workflowId, run.created)
    return began
  })
  const isNewHere = (workflow: number) => (beganAtAll?.get(workflow) ?? 0) < (beganHere?.get(workflow) ?? 0)
  const isNow = ({ run }: NamedRows) => run.created >= during.from && run.created < during.to
  const workflowsOf = (some: readonly NamedRows[]) => new Set(some.map(({ run }) => run.workflowId))
  const both = [...requests, ...merges].flat()
  const sources = names.map((name) => {
    const has = (rows: NamedRows) => rows.names.includes(name)
    // the job can have been in another file before the days of the report
    const some = both.filter(has)
    const now = workflowsOf(some.filter(isNow))
    const known = now.size > 0 ? now : workflowsOf(some)
    // pull requests do not need a job that only the merge queue has
    return { name, workflows: workflowsOf(runs.filter((rows) => known.has(rows.run.workflowId) && has(rows))) }
  })
  // a pull request that is closed or gets a label often starts only some of the workflows, or only those without such jobs
  const every = new Set(sources.flatMap(({ workflows }) => [...workflows]))
  const whole = pushes.filter((push) => !parts.has(idOf(push)))
  const withAny = whole.filter((push) => hasRunOf(push, every))
  const first = firstOfBranches(whole)
  return sources.map(({ name, workflows }) => {
    const known = {
      workflows,
      canBeNew: [...workflows].every((workflow) => (lowest.get(workflow) ?? 0) <= FIRST_NUMBER || isNewHere(workflow)),
      lastRun: Math.max(...Array.from(workflows, (workflow) => lastRun.get(workflow) ?? 0)),
    }
    const life = lifeOf(known, withAny)
    // if all these files were deleted at once, only new branches show it
    return { name, workflows, first: life.first, last: Math.min(life.last, lifeOf(known, first).last) }
  })
}

/**
 * Rule 2.6: GitHub does not say when a workflow file was added or deleted. But a workflow with a `paths` filter can run
 * seldom, so only many pushes with a run beside many without one tell that there was no file.
 */
function lifeOf({ workflows, canBeNew, lastRun }: Known, pushes: readonly NamedRows[][]) {
  const end = pushes.length
  const ran = pushes.map((push) => hasRunOf(push, workflows))
  const before = [0]
  for (const [i, did] of ran.entries()) before.push((before[i] ?? 0) + (did ? 1 : 0))
  const isPart = (from: number, to: number, part: number) =>
    part * ((before[to] ?? 0) - (before[from] ?? 0)) >= to - from
  const isHalf = (from: number, to: number) => isPart(from, to, 2)

  const once = ran.indexOf(true)
  // the first branch is often the one on which somebody wrote the file, long before the others got it
  const others = ran.findIndex((did, i) => did && branchOf(pushes[i]) !== branchOf(pushes[once]))
  const since = others === -1 ? once : others
  const last = pushes.findLastIndex((push) => createdAt(push) <= lastRun)
  const canBeDeleted = (from: number) => end - 1 - last > SOME_PUSHES && last + 1 - from > SOME_PUSHES
  // the pushes after it was deleted do not tell whether it was new
  const until = canBeDeleted(since) ? last + 1 : end
  const isNew = canBeNew && isHalf(since, until)
  const first = isNew ? ran.findIndex((did, i) => did && i >= since && isHalf(i, Math.min(i + SOME_PUSHES, until))) : 0
  // since somebody gave it a `paths` filter it can run seldom, however often it ran before
  const wasOften = isPart(Math.max(first, last + 1 - 2 * SOME_PUSHES), last + 1, 3)
  const isDeleted = canBeDeleted(first) && isHalf(first, last + 1) && wasOften
  return {
    first: ran.slice(0, first).includes(false) ? createdAt(pushes[first]) : -Infinity,
    last: isDeleted ? lastRun : Infinity,
  }
}
