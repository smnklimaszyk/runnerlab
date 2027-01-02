import type { History, Job, PoolName, PoolSettings, Stretch } from '../contract.ts'

/**
 * Rule 2.8: the pool of every job. `of` holds for each job the place of its pool in `pools`. `during` is the time from the
 * first to the last day of the report.
 */
export function assignPools(
  history: History,
  settings: readonly PoolSettings[],
  during: Stretch,
): { pools: PoolName[]; of: number[] } {
  const GITHUB = settings.length
  const NONE = settings.length + 1
  const patterns = settings.map((pool) => [...pool.runnerNames.values()].flat().map(toExpression))

  // Where each job can have run or, if it never got a runner, where it could have run.
  const choices = history.jobs.map((job) => {
    if (job.where === 'github') return [GITHUB]
    const fitting = job.where === 'unclear' ? [] : settings.flatMap((pool, i) => (fits(job, pool) ? [i] : []))
    if (fitting.length === 0) return [NONE]
    return job.started === null ? fitting : byRunnerName(job, fitting, patterns)
  })

  // Pools are one row if nobody can tell in which of them a job of this time ran, directly or through others.
  const joined = settings.map((_, i) => i)
  const rowOf = (pool: number): number => {
    const next = joined[pool] ?? pool
    return next === pool ? pool : rowOf(next)
  }
  const isNow = ({ ready, started, ended }: Job) =>
    started !== null && (ready ?? started) < during.to && (ended ?? Infinity) > during.from
  for (const [i, job] of history.jobs.entries()) {
    const [first = NONE, ...others] = choices[i] ?? []
    if (others.length > 0 && isNow(job)) for (const pool of others) joined[rowOf(pool)] = rowOf(first)
  }

  const ranIn = (job: Job, i: number) => {
    const [first = NONE, ...others] = choices[i] ?? []
    const row = rowOf(first)
    return job.where !== 'unclear' && others.every((pool) => rowOf(pool) === row) ? row : undefined
  }
  const sameJob = nearest(history.jobs, ranIn, (job) => `${nameOf(history, job)}\n${labelsOf(job)}`)
  const sameLabels = nearest(history.jobs, ranIn, (job) => labelsOf(job) || null)
  const rows = choices.map(([first = NONE], i) => sameJob.get(i) ?? sameLabels.get(i) ?? rowOf(first))

  const names = new Map<number, string[]>()
  for (const [i, pool] of settings.entries()) names.set(rowOf(i), [...(names.get(rowOf(i)) ?? []), pool.name])
  const pools: { row: number; pool: PoolName }[] = [...names].map(([row, own]) => ({
    row,
    pool: { names: own, kind: 'entered' },
  }))
  if (rows.includes(GITHUB)) pools.push({ row: GITHUB, pool: { names: [], kind: 'github' } })
  if (rows.includes(NONE)) pools.push({ row: NONE, pool: { names: [], kind: 'no pool' } })
  const place = new Map(pools.map(({ row }, i) => [row, i]))
  return { pools: pools.map(({ pool }) => pool), of: rows.map((row) => place.get(row) ?? -1) }
}

/** Whether an entry in the settings is missing for this job. */
export const needsPool = (job: Job, settings: readonly PoolSettings[]): boolean =>
  job.where !== 'github' && job.where !== 'unclear' && !settings.some((pool) => fits(job, pool))

function fits(job: Job, pool: PoolSettings): boolean {
  if (pool.group !== null) return job.group === pool.group
  return job.labels.length > 0 && pool.sizes.some((size) => job.labels.every((label) => size.labels.includes(label)))
}

/** The pools whose `runnerNames` fit the runner of the job, otherwise those without `runnerNames`, otherwise all. */
function byRunnerName(job: Job, pools: readonly number[], patterns: readonly RegExp[][]): readonly number[] {
  const fitting = pools.filter((pool) => patterns[pool]?.some((pattern) => pattern.test(job.runner ?? '')))
  const open = pools.filter((pool) => patterns[pool]?.length === 0)
  return [fitting, open].find((some) => some.length > 0) ?? pools
}

const toExpression = (pattern: string) =>
  new RegExp(`^${pattern.replaceAll(/[\\^$.|?+()[\]{}]/g, '\\$&').replaceAll('*', '.*')}$`, 's')

/** The name of a job is its name within one workflow of one repository. */
function nameOf(history: History, job: Job): string {
  const run = history.runs[job.run]
  return `${run?.repository}\n${run?.workflow}\n${job.name}`
}

/** What a job asked for, without the group of its runner (rule 1.5): GitHub only names it if the job got a runner. */
const labelsOf = ({ labels }: Job) => labels.filter((label) => !label.startsWith('group:')).join()

/** For the jobs without a runner: where the last job of their kind ran before them, or the first one after them. */
function nearest(
  jobs: readonly Job[],
  ranIn: (job: Job, place: number) => number | undefined,
  kindOf: (job: Job) => string | null,
): Map<number, number> {
  const found = new Map<number, number>()
  const last = new Map<string, number>()
  const early = new Map<string, number[]>()
  for (const [i, job] of jobs.entries()) {
    const kind = kindOf(job)
    if (kind === null) continue
    const row = job.started === null ? last.get(kind) : ranIn(job, i)
    if (job.started === null) {
      if (row !== undefined) found.set(i, row)
      else if (early.has(kind)) early.get(kind)?.push(i)
      else early.set(kind, [i])
    } else if (row !== undefined) {
      last.set(kind, row)
      for (const place of early.get(kind) ?? []) found.set(place, row)
      early.delete(kind)
    }
  }
  return found
}
