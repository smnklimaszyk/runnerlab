import type { History, Job, LabelSet, OwnPool, Stretch } from '../contract.ts'
import { familyOf } from '../names.ts'
import { MOST_SERVERS } from '../thresholds.ts'

// Rule 5.6: what the record says about the runners, for the first settings.

/** The highest number of these jobs that ran at once, over all time or during a part of it, without open ones. */
export function mostAtOnce(jobs: readonly Job[], during?: Stretch): number {
  const steps: [time: number, change: number][] = []
  for (const { started, ended } of jobs) {
    if (started === null || ended === null) continue
    const from = Math.max(started, during?.from ?? started)
    const to = Math.min(ended, during?.to ?? ended)
    if (from < to) steps.push([from, 1], [to, -1])
  }
  // a job that ends when another begins has already left
  steps.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  let now = 0
  let most = 0
  for (const [, change] of steps) most = Math.max(most, (now += change))
  return most
}

/** The pools of own runners, and all other sets of labels for which an entry in the settings can help. */
export function recordedRunners(history: History): { own: OwnPool[]; others: LabelSet[] } {
  const groups = { own: new Map<string, Job[]>(), larger: new Map<string, Job[]>(), none: new Map<string, Job[]>() }
  const known = new Set<string>()
  for (const job of history.jobs) {
    const labels = JSON.stringify(job.labels)
    if (job.where !== 'none' && job.where !== 'unclear') known.add(labels)
    // these belong to no pool (rule 2.8)
    if (job.where === 'github' || job.where === 'unclear') continue
    const same = groups[job.where].get(labels)
    if (same) same.push(job)
    else groups[job.where].set(labels, [job])
  }
  // where a job without a runner should have run is told by the other jobs with its labels
  const nowhere = [...groups.none].filter(([labels]) => !known.has(labels))
  const jobsOf = (some: readonly (readonly [string, Job[]])[]) => some.map(([, jobs]) => jobs).toSorted(bySize)
  return { own: toPools(jobsOf([...groups.own])), others: jobsOf([...groups.larger, ...nowhere]).map(toSet) }
}

const labelsOf = ([job]: readonly Job[]) => job?.labels ?? []
/** Most jobs first. All jobs of a group have the same labels. */
const bySize = (a: readonly Job[], b: readonly Job[]) =>
  b.length - a.length || (labelsOf(a).join() < labelsOf(b).join() ? -1 : 1)

const toSet = (jobs: readonly Job[]): LabelSet => ({
  labels: labelsOf(jobs),
  jobs: jobs.length,
  atOnce: mostAtOnce(jobs),
  names: new Set(jobs.flatMap(({ runner }) => runner ?? [])).size,
})

/** GitHub gives every own runner one label of each kind. Runners that differ in one cannot replace each other. */
const SYSTEMS = ['linux', 'macos', 'windows']
const PROCESSORS = ['x64', 'arm64', 'arm']

function toPools(groups: readonly Job[][]): OwnPool[] {
  const pools: { system: string | undefined; processor: string | undefined; groups: Job[][] }[] = []
  const isSame = (a: string | undefined, b: string | undefined) => a === undefined || b === undefined || a === b
  for (const jobs of groups) {
    const labels = labelsOf(jobs)
    const [system, processor] = [SYSTEMS, PROCESSORS].map((kind) => kind.find((label) => labels.includes(label)))
    const pool = pools.find((other) => isSame(other.system, system) && isSame(other.processor, processor))
    if (pool) {
      pool.groups.push(jobs)
      pool.system ??= system
      pool.processor ??= processor
    } else pools.push({ system, processor, groups: [jobs] })
  }
  const [first] = pools
  const nameOf = ({ system, processor }: (typeof pools)[0]) =>
    [system === first?.system ? [] : (system ?? []), processor === first?.processor ? [] : (processor ?? [])]
      .flat()
      .join('-')
  return pools.map((pool) => {
    const jobs = pool.groups.flat()
    return {
      name: pool === first ? 'own' : nameOf(pool),
      sets: pool.groups.map(toSet),
      runnerNames: guessRunnerNames(jobs),
      selfHostedOnly: guessSelfHostedOnly(jobs),
    }
  })
}

/** The servers, if the names of their runners differ only in the last part: `ci-1-a` and `ci-1-b` are on `ci-1`. */
function guessRunnerNames(jobs: readonly Job[]): Map<string, string[]> | null {
  const names = new Set(jobs.flatMap(({ runner }) => runner ?? []))
  const servers = new Map<string, { server: string; names: number }>()
  for (const name of names) {
    const [, server, mark] = /^(.+)([-_.])[^-_.]+$/.exec(name) ?? []
    if (server === undefined) continue
    const pattern = `${server}${mark}*`
    servers.set(pattern, { server, names: (servers.get(pattern)?.names ?? 0) + 1 })
  }
  const several = [...servers].filter(([, found]) => found.names > 1).toSorted((a, b) => (a[0] < b[0] ? -1 : 1))
  if (several.length < 2 || several.length > MOST_SERVERS) return null
  return new Map(several.map(([pattern, { server }]) => [server, [pattern]]))
}

/** Jobs that probably need something that only these runners have. */
function guessSelfHostedOnly(jobs: readonly Job[]): string[] {
  const names = jobs.map((job) => familyOf(job.name))
  return [...new Set(names)].filter((name) => /deploy|release|publish/i.test(name)).toSorted()
}
