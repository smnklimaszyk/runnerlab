import { calendar } from '../src/cli/calendar.ts'
import type { Ms, Result } from '../src/core/contract.ts'
import { recordedFacts } from '../src/core/evidence/facts.ts'
import { randomFrom } from './github/company.ts'
import { aHistory, aPool, HOUR, type JobFields, MINUTE, type RunFields, SECOND } from './history.ts'

// The invented company of the README. Its jobs wait in a real queue for 8 slots, so all numbers fit together.

const TIME_ZONE = 'Europe/Berlin'
const REPOSITORIES = ['acme/shop', 'acme/api']
const SLOTS = ['ci-1-1', 'ci-1-2', 'ci-2-1', 'ci-2-2', 'ci-3-1', 'ci-3-2', 'ci-4-1', 'ci-4-2']

/** Every job with its run time in minutes, from and to, and the job that it needs. */
type Step = [name: string, from: number, to: number, needs?: string]
const SHOP: Step[] = [
  ['lint', 1, 2],
  ['build', 3, 5],
  ['test (1)', 8, 12, 'build'],
  ['test (2)', 8, 12, 'build'],
  ['test (3)', 6, 10, 'build'],
]
const API: Step[] = [
  ['lint', 1, 2],
  ['test', 4, 7],
]

interface Waiting {
  run: RunFields & { jobs: JobFields[] }
  steps: Step[]
  step: Step
  ready: Ms
}

export function sampleResult(runnerlab: Result['runnerlab']): Result {
  const random = randomFrom(11)
  const days = calendar(Date.parse('2026-11-01T23:00:00Z'), Date.parse('2026-11-27T23:00:00Z'), TIME_ZONE)
  const runs: Waiting['run'][] = []
  const waiting: Waiting[] = []
  const add = (repository: number, steps: Step[], day: Ms, fields: RunFields) => {
    // most pushes come around noon
    const created = Math.floor((day + (8 + 5 * (random() + random())) * HOUR) / SECOND) * SECOND
    const number = runs.filter((run) => run.repository === repository).length + 1
    const run = { repository, number, created, arrives: created, workflowId: 10 + repository, ...fields, jobs: [] }
    runs.push(run)
    const first = steps.filter(([, , , needs]) => needs === undefined)
    for (const step of first) waiting.push({ run, steps, step, ready: created + 5 * SECOND })
  }
  for (const { start, weekday } of days) {
    if (weekday >= 5) continue
    for (let i = 0; i < 44 + 12 * random(); i++) add(0, SHOP, start, {})
    for (let i = 0; i < 10 + 6 * random(); i++) add(1, API, start, {})
    for (let i = 0; i < 12; i++) add(0, SHOP, start, { event: 'merge_group', branchKind: 'merge queue' })
  }

  const free = new Map(SLOTS.map((slot) => [slot, 0]))
  while (waiting.length > 0) {
    // the job that waits longest gets the slot that is free first
    waiting.sort((a, b) => b.ready - a.ready)
    const next = waiting.pop()
    const [slot, since] = [...free].toSorted((a, b) => a[1] - b[1])[0] ?? ['', 0]
    if (!next) break
    const { run, steps, step, ready } = next
    const [name, from, to] = step
    const started = Math.max(ready, since) + 3 * SECOND
    const ended = started + Math.round((from + (to - from) * random()) * 60) * SECOND
    run.jobs.push({ name, ready, started, ended, runner: slot })
    free.set(slot, ended)
    for (const after of steps.filter(([, , , needs]) => needs === name)) {
      waiting.push({ run, steps, step: after, ready: ended + 2 * SECOND })
    }
  }
  const history = aHistory(runs, REPOSITORIES)
  const end = (days.at(-1)?.end ?? 0) + MINUTE
  const whole = { from: days[0]?.start ?? 0, to: end, at: end }
  return recordedFacts({
    history,
    doneWhen: [['lint', 'test'], ['test']],
    read: REPOSITORIES.map(() => [whole]),
    pools: [aPool({ name: 'own', labels: ['linux', 'self-hosted'] })],
    days,
    timeZone: TIME_ZONE,
    runnerlab,
    withoutHistory: [],
  })
}
