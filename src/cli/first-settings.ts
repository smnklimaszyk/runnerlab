import { readMonths } from '../archive/archive.ts'
import { isNamed } from '../core/names.ts'
import { guessDoneWhen } from '../core/workload/guess.ts'
import { recordedRunners } from '../core/workload/runners.ts'
import type { Client } from '../github/client.ts'
import { requiredChecks } from '../github/lists.ts'
import { mapHistory } from '../github/map.ts'
import { firstSettings } from '../settings/first.ts'
import { isOfOne } from './left-out.ts'
import { createSettings } from './settings.ts'
import type { Work } from './work.ts'
import type { World } from './world.ts'

/** The checks that the rules of each repository demand, by its id. They are only a help, so some can be missing. */
export type Required = ReadonlyMap<number, readonly string[]>

export async function askRequired(client: Client, works: readonly Work[]): Promise<Required> {
  const required = new Map<number, string[]>()
  for (const { repository } of works) {
    try {
      required.set(repository.id, await requiredChecks(client, repository))
    } catch (error) {
      if (!isOfOne(error)) throw error
    }
  }
  return required
}

/**
 * Writes the first `runnerlab.yml` from what is saved, without the repositories in which nothing ran. Returns false if
 * nothing is saved, or if another import was faster.
 */
export function writeFirstSettings(world: World, root: string, works: readonly Work[], required: Required): boolean {
  const history = mapHistory(
    works.map(({ place, repository }) => ({ name: repository.name, months: readMonths(root, place) })),
  )
  if (history.runs.length === 0) return false
  const withRuns = new Set(history.runs.map(({ repository }) => repository))
  const repositories = works.flatMap(({ repository: { id, name } }, i) => {
    if (!withRuns.has(i)) return []
    const jobs = new Set(history.jobs.filter((job) => history.runs[job.run]?.repository === i).map((job) => job.name))
    const checks = required.get(id) ?? []
    const isJob = (check: string) => [...jobs].some((job) => isNamed(check, job))
    return {
      name,
      doneWhen: checks.filter(isJob),
      noJobs: checks.filter((check) => !isJob(check)),
      guess: guessDoneWhen(history, i),
    }
  })
  const text = firstSettings({ timeZone: world.timeZone, repositories, ...recordedRunners(history) })
  return createSettings(world, text)
}
