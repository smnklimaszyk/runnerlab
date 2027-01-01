import type { Guess, History, Job } from '../contract.ts'
import { familyOf } from '../names.ts'
import { ENOUGH_PUSHES, GUESS_PERCENT, GUESS_PUSHES } from '../thresholds.ts'
import { partsOf } from './parts.ts'
import {
  byRepository,
  firstOfBranches,
  hasRunOf,
  idOf,
  isUnknown,
  type NamedRows,
  type Rows,
  runsOfBranches,
  runsOfRequests,
  withNames,
} from './rows.ts'

/**
 * Rule 5.6: the families of jobs that ran in at least 90% of the newest pushes of a repository, and the others. A job
 * that needs others does not run after a failure, so pushes with a job that failed, was cancelled or has not ended say
 * nothing about it. Neither do those with a run whose jobs are not known, those that started only some of the workflows
 * (rule 2.6), nor those that only ran what starts later, for example when a pull request is closed.
 */
export function guessDoneWhen(history: History, repository: number): Guess {
  const runs = withNames(byRepository(history)[repository] ?? [], [])
  const parts = partsOf(runs, ({ jobs }) => jobs)
  const isWhole = (push: readonly NamedRows[]) => !parts.has(idOf(push))
  const requests = runsOfRequests(runs).filter(isWhole)
  // the tests can run for the push, and nothing but a label for the pull request
  const all = requests.length > 0 ? requests : runsOfBranches(runs).filter(isWhole)
  const newest = all.slice(-GUESS_PUSHES)
  const workflows = oftenAtFirst(newest)
  const some = newest.filter((push) => hasRunOf(push, workflows))
  const isGood = (job: Job) => job.open === null && job.result !== 'failure' && job.result !== 'cancelled'
  const good = some.filter((push) => push.every((rows) => rows.run.done && !isUnknown(rows) && rows.jobs.every(isGood)))
  const pushes = good.length >= ENOUGH_PUSHES ? good : some
  const often = [...familiesIn(pushes)].filter(([, count]) => count * 100 >= GUESS_PERCENT * pushes.length)
  const jobs = often.map(([family]) => family).toSorted()
  const others = [...familiesIn(newest)].filter(([family]) => !jobs.includes(family))
  return {
    jobs,
    others: others.toSorted(([a, count], [b, other]) => other - count || (a < b ? -1 : 1)).map(([family]) => family),
  }
}

/** The workflows that ran in at least half of the first pushes of the branches. */
function oftenAtFirst(pushes: readonly NamedRows[][]): Set<number> {
  const first = firstOfBranches(pushes)
  const count = new Map<number, number>()
  for (const push of first) {
    for (const workflow of new Set(push.map(({ run }) => run.workflowId))) {
      count.set(workflow, (count.get(workflow) ?? 0) + 1)
    }
  }
  return new Set([...count].filter(([, ran]) => 2 * ran >= first.length).map(([workflow]) => workflow))
}

/** In how many of these pushes each family ran. */
function familiesIn(pushes: readonly (readonly Rows[])[]): Map<string, number> {
  const count = new Map<string, number>()
  for (const push of pushes) {
    const ran = push.flatMap(({ jobs }) => jobs).filter((job) => job.started !== null)
    for (const family of new Set(ran.map((job) => familyOf(job.name)))) count.set(family, (count.get(family) ?? 0) + 1)
  }
  return count
}
