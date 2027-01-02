import type { PoolFacts, PushCounts, RepositoryFacts, Result, Value } from '../src/core/contract.ts'

// An invented result for the tests of the words and of the terminal.

export const recorded = (value: number): Value => ({ low: value, high: value, origin: 'recorded' })
export const NONE: Value = { missing: 'none in this period' }
const NO_TIMES = { usualMinutes: NONE, nineOfTenMinutes: NONE }

/** So many pushes, or states of the merge queue. All of them count, unless the test says otherwise. */
export const counts = (all: number, fields: Partial<PushCounts> = {}): PushCounts => ({
  all,
  counted: all,
  startedLate: 0,
  repeated: 0,
  onlySome: 0,
  notEnded: 0,
  cancelled: 0,
  noJobs: 0,
  jobMissing: 0,
  missingNames: [],
  nothingRan: 0,
  ...fields,
})

/** Working days from Monday, 30 November 2026 on. */
export const workingDays = (count: number): string[] =>
  Array.from({ length: count }, (_, i) =>
    new Date(Date.parse('2026-11-30') + (i + 2 * Math.floor(i / 5)) * 86_400_000).toISOString().slice(0, 10),
  )

export function aRepository(
  name: string,
  fields: Partial<RepositoryFacts> = {},
  days = workingDays(20),
): RepositoryFacts {
  return {
    name,
    doneWhen: ['test'],
    unknown: [],
    badDayMinutes: recorded(51),
    daysLeftOut: 1,
    groups: 20,
    usualMinutes: recorded(21),
    pushes: counts(700, { counted: 640, cancelled: 50, nothingRan: 10 }),
    days: days.map((day, i) => ({ day, counted: 32, minutes: recorded(30 + i) })),
    weekend: { counted: 0, ...NO_TIMES },
    mergeQueue: { states: counts(0), ...NO_TIMES },
    ...fields,
  }
}

const OWN = { names: ['own'], kind: 'entered' as const }

/** The runners of a team: jobs wait from 9 to 12, and 9 of 10 of them less than 6 minutes. */
export function aPoolRow(fields: Partial<PoolFacts> = {}): PoolFacts {
  return {
    ...OWN,
    jobs: 3120,
    runMinutes: 41_234,
    neverRan: 0,
    usualWaitSeconds: recorded(12),
    nineOfTenWaitSeconds: recorded(340),
    days: workingDays(20).map((day, i) => ({ day, mostAtOnce: i === 3 ? 32 : 20 })),
    hours: hoursOfWaiting((hour) => (hour >= 9 && hour < 12 ? 4 * (hour - 8) : 0)),
    ...fields,
  }
}

export const hoursOfWaiting = (jobs: (hour: number) => number): PoolFacts['hours'] =>
  Array.from({ length: 24 }, (_, hour) => ({ hour, waiting: jobs(hour) }))

export function aResult(fields: Partial<Result> = {}): Result {
  const days = workingDays(20)
  const repositories = fields.repositories ?? [aRepository('acme/shop')]
  return {
    format: 1,
    calculation: 1,
    runnerlab: { version: '0.1.0', date: '2026-12-31' },
    timeZone: 'Europe/Berlin',
    period: { days, left: [] },
    repositories,
    withoutHistory: [],
    withoutRuns: [],
    pools: [aPoolRow()],
    jobs: Array.from({ length: 7 }, (_, i) => ({
      repository: 'acme/shop',
      workflow: '.github/workflows/ci.yml',
      name: `job ${i + 1}`,
      pool: OWN,
      jobs: 1000 - i,
      runMinutes: 9000 - 1000 * i,
      waitMinutes: 90 - 10 * i,
    })),
    tests: [
      { name: 'history complete', passed: true, runs: 9600, deletedRuns: 0, unsure: [] },
      { name: 'enough days', passed: true, needed: 10 },
      ...repositories.map(({ name, unknown, pushes: { all, counted } }) => ({
        name: 'required jobs known' as const,
        passed: all === 0 ? unknown.length === 0 : typeof counted === 'number' && counted >= 10,
        repository: name,
        needed: 10,
      })),
    ],
    withoutPool: { labels: [], unclear: 0 },
    leftOut: { skipped: 812, copies: 14, neverReady: 3, otherDays: { jobs: 214, runMinutes: 1630 } },
    ...fields,
  }
}
