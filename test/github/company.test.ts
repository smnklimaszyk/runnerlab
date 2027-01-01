import { expect, test } from 'vitest'
import { inventCompany, type TrueJob } from './company.ts'

// What cannot happen at GitHub must not happen in the invented company. Otherwise tests fail for a reason that no user
// can meet, or are green although the case that they are about is missing.

const until = Date.parse('2026-12-30T00:00:00Z')
const companies = [1, 2, 3, 4].map((seed) => inventCompany(seed, { until, days: 60, pushesPerDay: 10 }))
const attempts = companies.flatMap(({ runs }) =>
  runs.flatMap((run) => run.attempts.map((attempt) => ({ run, attempt }))),
)
const jobs = attempts.flatMap(({ attempt }) => attempt.jobs)

test('a repeated attempt begins after the whole attempt before it has ended', () => {
  const repeated = companies.flatMap(({ runs }) => runs.filter((run) => run.attempts.length > 1))
  expect(repeated.length).toBeGreaterThan(20)
  for (const run of repeated) {
    for (const [i, { started }] of run.attempts.entries()) {
      const before = run.attempts[i - 1]?.jobs ?? []
      for (const { end } of before) expect(started).toBeGreaterThan(end)
    }
  }
})

test('every attempt has every job of its workflow once', () => {
  const names = Map.groupBy(attempts, ({ run }) => run.workflow.path)
  expect(names.size).toBe(4)
  for (const [, same] of names) {
    const sets = same.map(({ attempt }) => attempt.jobs.map(({ name }) => name).toSorted())
    for (const set of sets) expect(set).toEqual(sets[0])
  }
})

test('newer pushes cancel jobs that run, jobs that wait, and jobs that were not ready yet', () => {
  const cancelled = jobs.filter(({ conclusion }) => conclusion === 'cancelled')
  const kinds = Map.groupBy(cancelled, ({ start, ready, end }) =>
    start !== null ? 'running' : end > ready ? 'waiting' : 'not ready',
  )
  for (const kind of ['running', 'waiting', 'not ready'] as const)
    expect(kinds.get(kind)?.length ?? 0, kind).toBeGreaterThan(5)
  for (const { start, runner } of cancelled) expect(runner === null).toBe(start === null)
})

test('a slot has one job at a time', () => {
  for (const { runs } of companies) {
    const own = runs
      .flatMap((run) =>
        run.attempts.flatMap((attempt) => attempt.jobs.filter((job) => (job.start ?? 0) >= attempt.started)),
      )
      .filter((job): job is TrueJob & { start: number } => job.start !== null && job.runner?.group === 'Default')
    expect(own.length).toBeGreaterThan(500)
    for (const [, same] of Map.groupBy(own, ({ runner }) => runner?.name)) {
      const sorted = same.toSorted((a, b) => a.start - b.start)
      for (const [i, { start }] of sorted.entries()) expect(start).toBeGreaterThanOrEqual(sorted[i - 1]?.end ?? 0)
    }
  }
})
