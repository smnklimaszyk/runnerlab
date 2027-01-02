import type { History, Job, Ms, PoolSettings, ReadStretch, Run, Stretch } from '../src/core/contract.ts'

// Records for tests of the calculation. Every test names only what it is about.

export const SECOND = 1000
export const MINUTE = 60 * SECOND
export const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR
/** A Monday, 09:00 UTC. */
export const MONDAY = Date.parse('2026-12-07T09:00:00Z')

export type JobFields = Partial<Omit<Job, 'run'>>
/** `skips` are jobs that GitHub skipped: their name and the time. */
export type RunFields = Partial<Run> & { jobs?: JobFields[]; skips?: { name?: string; at?: Ms }[] }

/** Runs one minute apart, each with one job that waits 10 s and runs for a minute, unless the test says otherwise. */
export function aHistory(runs: readonly RunFields[], repositories = ['acme/shop', 'acme/api']): History {
  const all = runs.map(({ jobs = [{}], skips = [], ...fields }, i) => {
    const created = fields.created ?? MONDAY + i * MINUTE
    const run: Run = {
      repository: 0,
      id: i + 1,
      attempt: 1,
      number: i + 1,
      workflow: '.github/workflows/ci.yml',
      workflowId: 10,
      event: 'pull_request',
      branch: `branch ${i}`,
      branchKind: 'other',
      push: fields.id ?? i + 1,
      created,
      arrives: created,
      done: true,
      cancelled: false,
      skipped: false,
      lost: false,
      unread: null,
      ...fields,
    }
    return { run, jobs, skips }
  })
  const sorted = all.toSorted((a, b) => a.run.created - b.run.created || a.run.id - b.run.id)
  return {
    repositories,
    runs: sorted.map(({ run }) => run),
    jobs: sorted.flatMap(({ run, jobs }, place) => jobs.map((fields, j) => aRecord(place, run, j, fields))),
    skipped: sorted.flatMap(({ run, skips }, place) =>
      skips.map((fields) => ({ run: place, name: 'test', at: run.created + 5 * SECOND, ...fields })),
    ),
    copies: [],
  }
}

function aRecord(place: number, run: Run, index: number, fields: JobFields): Job {
  const ready = fields.ready === undefined ? run.arrives : fields.ready
  const started = fields.started === undefined ? (ready ?? run.arrives) + 10 * SECOND : fields.started
  return {
    run: place,
    id: run.id * 100 + index,
    name: 'test',
    labels: ['linux', 'self-hosted'],
    group: 'default',
    runner: started === null ? null : 'ci-1',
    where: started === null ? 'none' : 'own',
    ready,
    started,
    ended: (started ?? ready ?? run.arrives) + MINUTE,
    result: 'success',
    open: null,
    ...fields,
  }
}

/** What imports have read of each repository: long after the days of the test, unless it says when. */
export type ReadFields = readonly (readonly (Stretch & { at?: Ms })[])[]
export const aReading = (read: ReadFields): ReadStretch[][] =>
  read.map((some) => some.map((one) => ({ at: MONDAY + 1000 * DAY, ...one })))

export const aPool = (fields: Partial<PoolSettings> & { labels?: string[] }): PoolSettings => {
  const { labels = ['linux', 'self-hosted'], ...rest } = fields
  return {
    name: 'own',
    kind: 'fixed',
    sizes: [{ labels, perServer: 8 }],
    group: null,
    servers: [{ from: null, count: 4 }],
    runnerNames: new Map(),
    ...rest,
  }
}

export const at = (time: string): Ms => Date.parse(`2026-12-${time}:00Z`)
