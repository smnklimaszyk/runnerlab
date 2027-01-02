// An invented company: everything that really happened in its GitHub Actions, as the truth from which test/github/server.ts
// makes GitHub's answers at any moment. The same seed always gives the same company.
import { createHash } from 'node:crypto'
import type { Ms } from '../../src/core/contract.ts'

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

export interface TrueJob {
  id: number
  name: string
  labels: string[]
  steps: string[]
  /** When GitHub created the row: its last needed job had ended. */
  ready: Ms
  /** null: it was cancelled while it waited. */
  start: Ms | null
  end: Ms
  conclusion: 'success' | 'failure' | 'cancelled' | 'skipped'
  runner: { id: number; name: string; group: string } | null
}
export interface TrueAttempt {
  started: Ms
  jobs: TrueJob[]
}
export interface TrueRun {
  id: number
  repository: number
  workflow: { id: number; path: string }
  number: number
  event: string
  branch: string
  sha: string
  title: string
  person: string
  created: Ms
  attempts: TrueAttempt[]
}
export interface TrueRepository {
  id: number
  name: string
  /** Names that it had before. GitHub redirects them. */
  before: string[]
  private: boolean
  requiredChecks: string[]
  /** Nobody can change it any more. */
  archived?: boolean
}
export interface Company {
  repositories: TrueRepository[]
  runs: TrueRun[]
  /** Texts that must never be stored: people, addresses, titles, branches, commits. */
  personal: Set<string>
  slots: number
}

/** A job made by hand: a minute on a runner of the team. */
export const aTrueJob = (fields: Partial<TrueJob> & Pick<TrueJob, 'ready'>): TrueJob => ({
  id: 1,
  name: 'test',
  labels: ['self-hosted', 'linux'],
  steps: [],
  start: fields.ready + 5 * SECOND,
  end: fields.ready + MINUTE,
  conclusion: 'success',
  runner: { id: 7, name: 'ci-1-1', group: 'Default' },
  ...fields,
})
/** A run made by hand, with one job. */
export const aTrueRun = (fields: Partial<TrueRun> & Pick<TrueRun, 'created'>): TrueRun => ({
  id: 900_001,
  repository: 42,
  workflow: { id: 1, path: '.github/workflows/ci.yml' },
  number: 1,
  event: 'pull_request',
  branch: 'feature/x',
  sha: 'c'.repeat(40),
  title: 'A change',
  person: 'ann',
  attempts: [{ started: fields.created, jobs: [aTrueJob({ ready: fields.created })] }],
  ...fields,
})
/** Runs of one workflow at regular times, each with one job and a commit of its own. */
export const steadyRuns = (repository: number, from: Ms, to: Ms, every: Ms): TrueRun[] =>
  Array.from({ length: Math.ceil((to - from) / every) }, (_, i) => {
    const [created, id] = [from + i * every, repository * 100_000 + i]
    const jobs = [aTrueJob({ id: 90_000_000 + id, ready: created })]
    const workflow = { id: repository * 10, path: '.github/workflows/ci.yml' }
    const attempts = [{ started: created, jobs }]
    return aTrueRun({ id, repository, workflow, number: i + 1, sha: `${id}`.padStart(40, '0'), created, attempts })
  })
/** A company with the runs of a test. Its repositories are acme/shop with the id 42, acme/api with 43, and these others. */
export const aCompany = (runs: TrueRun[], others: { id: number; name: string }[] = []): Company => ({
  repositories: [{ id: 42, name: 'acme/shop' }, { id: 43, name: 'acme/api' }, ...others].map((repository) => ({
    ...repository,
    before: [],
    private: true,
    requiredChecks: [],
  })),
  runs: runs.toSorted((a, b) => a.created - b.created),
  personal: new Set(),
  slots: 1,
})

export interface CompanyOptions {
  /** The moment at which the invented history ends. */
  until: Ms
  days: number
  pushesPerDay: number
  slots?: number
  /** Every job gets a runner with a new name, as with runners that end after one job. */
  newRunnerNames?: boolean
}

/** Random numbers from a seed (the generator "mulberry32"). */
export function randomFrom(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Names that have broken programs before: keys of every object, quotes, escape sequences, right-to-left marks. */
export const HOSTILE_NAMES = [
  'constructor',
  '__proto__',
  'say "hi": [a, b] # no comment',
  "it's *&!%@`",
  'red \u001b[31m and \u0007 bell',
  'abc\u202Edef\u2066',
  '🚀 deploy – größer',
  '- not a list',
  'x'.repeat(300),
]

interface Template {
  name: string
  minutes: number
  labels: string[]
  needs?: string[]
  steps?: string[]
}
const OWN = ['self-hosted', 'linux', 'X64']
const HOSTED = ['ubuntu-latest']

const WORKFLOWS = {
  ci: {
    path: '.github/workflows/ci.yml',
    jobs: [
      { name: 'lint', minutes: 2, labels: OWN },
      { name: 'test (1, 2)', minutes: 9, labels: OWN },
      { name: 'test (2, 2)', minutes: 11, labels: OWN, steps: ['Set up', 'runnerlab/1 cpuSeconds=60 memoryMb=900'] },
      { name: 'build', minutes: 4, labels: OWN, needs: ['lint', 'test (1, 2)', 'test (2, 2)'] },
    ],
  },
  docs: { path: '.github/workflows/docs.yml', jobs: [{ name: 'links', minutes: 1, labels: HOSTED }] },
  release: {
    path: '.github/workflows/release.yml',
    jobs: [
      { name: 'package', minutes: 6, labels: OWN },
      { name: 'deploy', minutes: 3, labels: [...OWN, 'deploy'], needs: ['package'] },
    ],
  },
  odd: {
    path: '.github/workflows/odd names.yml',
    jobs: HOSTILE_NAMES.map((name) => ({ name, minutes: 1, labels: HOSTED })),
  },
} satisfies Record<string, { path: string; jobs: Template[] }>
type WorkflowName = keyof typeof WORKFLOWS

export function inventCompany(seed: number, options: CompanyOptions): Company {
  const random = randomFrom(seed)
  const pick = <T>(values: readonly T[]): T => values[Math.floor(random() * values.length)] as T
  const between = (low: number, high: number) => low + random() * (high - low)
  const seconds = (value: number) => Math.round(value / SECOND) * SECOND
  const personal = new Set(['ann-example', 'bob-example', 'ann@example.com', 'bob@example.com'])

  const repositories: TrueRepository[] = [
    { id: 42, name: 'acme/shop', before: ['acme/store'], private: true, requiredChecks: ['build', 'coverage'] },
    { id: 43, name: 'acme/api', before: [], private: false, requiredChecks: [] },
  ]

  interface Planned {
    repository: number
    workflow: WorkflowName
    event: string
    branch: string
    sha: string
    title: string
    person: string
    created: Ms
  }
  const planned: Planned[] = []
  const commit = (repository: number, created: Ms, branch: string, events: [WorkflowName, string][]) => {
    const sha = createHash('sha1').update(`${seed}:${planned.length}`).digest('hex')
    const title = `Change number ${planned.length} for the customer`
    const person = pick(['ann', 'bob'])
    for (const text of [sha, title]) personal.add(text)
    if (branch !== 'main') personal.add(branch)
    for (const [workflow, event] of events) {
      planned.push({
        repository,
        workflow,
        event,
        branch,
        sha,
        title,
        person,
        created: created + seconds(between(0, 4000)),
      })
    }
  }
  const firstDay = Math.floor((options.until - options.days * DAY) / DAY) * DAY
  for (let day = firstDay; day < options.until; day += DAY) {
    const weekend = [0, 6].includes(new Date(day).getUTCDay())
    const pushes = weekend ? Math.round(options.pushesPerDay / 10) : options.pushesPerDay
    for (let i = 0; i < pushes; i++) {
      const repository = random() < 0.7 ? 42 : 43
      const time = day + seconds(between(7 * HOUR, 18 * HOUR))
      const branch = `feature/${pick(['ann', 'bob'])}-${Math.floor(random() * 1e6)}`
      commit(repository, time, branch, [
        ['ci', 'pull_request'],
        ['docs', 'pull_request'],
      ])
      if (random() < 0.4) {
        const queue = `gh-readonly-queue/main/pr-${Math.floor(random() * 1e6)}`
        commit(repository, time + HOUR, queue, [['ci', 'merge_group']])
        commit(repository, time + 2 * HOUR, 'main', [['release', 'push']])
      }
    }
    if (day % (7 * DAY) === 0) commit(43, day + 3 * HOUR, 'main', [['odd', 'schedule']])
  }

  // Runs in the order of their creation, with numbers per workflow and repository.
  const numbers = new Map<string, number>()
  const runs = planned
    .filter(({ created }) => created < options.until)
    .toSorted((a, b) => a.created - b.created)
    .map((plan, i): TrueRun => {
      const key = `${plan.repository}:${plan.workflow}`
      const number = (numbers.get(key) ?? 0) + 1
      numbers.set(key, number)
      const { workflow: name, ...rest } = plan
      const workflow = {
        id: plan.repository * 100 + Object.keys(WORKFLOWS).indexOf(name),
        path: WORKFLOWS[name].path,
      }
      return { ...rest, id: 20_000_000_000 + i * 1000 + Math.floor(random() * 900), workflow, number, attempts: [] }
    })

  runJobs(runs, options, random)
  return { repositories, runs, personal, slots: options.slots ?? 12 }
}

/** Lets every job run: own jobs one after another on the slots, the oldest waiting job first. */
function runJobs(runs: TrueRun[], options: CompanyOptions, random: () => number): void {
  const slots = Array.from({ length: options.slots ?? 12 }, () => 0)
  const nameOfPath = new Map(Object.entries(WORKFLOWS).map(([name, { path }]) => [path, name as WorkflowName]))
  let jobId = 50_000_000_000
  let hostedId = 1_000_000_000
  interface Waiting {
    run: TrueRun
    template: Template
    ready: Ms
    attempt: number
  }
  const waiting: Waiting[] = []
  /** When a newer push cancels the first attempt of a run. */
  const cancels = new Map<TrueRun, Ms>()
  const templates = (run: TrueRun): Template[] => WORKFLOWS[nameOfPath.get(run.workflow.path) ?? 'ci'].jobs
  const release = (run: TrueRun, attempt: number, now: Ms) => {
    const done = run.attempts[attempt]?.jobs ?? []
    const ended = new Map(done.map((job) => [job.name, job]))
    const queued = new Set(waiting.filter((w) => w.run === run && w.attempt === attempt).map((w) => w.template.name))
    for (const template of templates(run)) {
      if (ended.has(template.name) || queued.has(template.name)) continue
      const needs = (template.needs ?? []).map((name) => ended.get(name))
      if (needs.includes(undefined)) continue
      if (needs.some((job) => job?.conclusion !== 'success')) {
        const at = Math.max(now, ...needs.map((job) => job?.end ?? 0))
        // the end of the run, and not a failure, is why such a job was never ready
        const isCancelled = needs.some((job) => job?.conclusion === 'cancelled')
        const end = isCancelled
          ? ({ start: null, conclusion: 'cancelled' } as const)
          : ({ start: at, conclusion: 'skipped' } as const)
        done.push({ ...blank(template), id: ++jobId, ready: at, end: at, ...end })
        continue
      }
      waiting.push({ run, template, attempt, ready: Math.max(now, ...needs.map((job) => job?.end ?? 0)) + SECOND })
    }
  }
  const blank = (template: Template) => ({
    name: template.name,
    labels: template.labels,
    steps: template.steps ?? ['Set up job', 'Greet Ann Example'],
    runner: null,
  })

  const arrivals = [...runs]
  const repeats: { run: TrueRun; at: Ms }[] = []
  while (arrivals.length || waiting.length || repeats.length) {
    waiting.sort((a, b) => a.ready - b.ready)
    repeats.sort((a, b) => a.at - b.at)
    const next = Math.min(arrivals[0]?.created ?? Infinity, waiting[0]?.ready ?? Infinity, repeats[0]?.at ?? Infinity)
    if (arrivals[0]?.created === next) {
      const run = arrivals.shift() as TrueRun
      const skipped = run.workflow.path.endsWith('docs.yml') && random() < 0.8
      run.attempts.push({ started: run.created, jobs: [] })
      if (skipped) {
        for (const template of templates(run)) {
          const at = run.created
          run.attempts[0]?.jobs.push({
            ...blank(template),
            id: ++jobId,
            ready: at,
            start: at,
            end: at,
            conclusion: 'skipped',
          })
        }
      } else release(run, 0, run.created)
      if (run.event === 'pull_request' && !skipped && random() < 0.08) {
        // at once, before a runner takes the first job, or while the jobs run
        const after = random() < 0.3 ? 3 * SECOND : Math.round((1 + 11 * random()) * 60) * SECOND
        cancels.set(run, run.created + after)
      }
      continue
    }
    if (repeats[0]?.at === next) {
      const { run } = repeats.shift() as { run: TrueRun }
      // "Re-run failed jobs": GitHub copies the rows of the good ones under new ids, with their old times.
      const old = run.attempts.at(-1)?.jobs ?? []
      const copies = old
        .filter((job) => job.conclusion === 'success')
        .map((job) => ({ ...job, id: ++jobId, ready: next }))
      run.attempts.push({ started: next, jobs: copies })
      release(run, run.attempts.length - 1, next)
      continue
    }
    const { run, template, ready, attempt } = waiting.shift() as Waiting
    const jobs = run.attempts[attempt]?.jobs as TrueJob[]
    const time = Math.round(template.minutes * (0.8 + 0.4 * random()) * 60) * SECOND
    const hosted = template.labels.includes('ubuntu-latest')
    const free = hosted ? 0 : Math.min(...slots)
    const start = Math.max(ready + 3 * SECOND, free)
    let cancel = attempt === 0 ? (cancels.get(run) ?? Infinity) : Infinity
    // somebody gives up after half an hour in the queue
    if (start - ready > 30 * MINUTE && random() < 0.2) cancel = Math.min(cancel, ready + 30 * MINUTE)
    if (start >= cancel) {
      const never = { ready: Math.min(ready, cancel), start: null, end: cancel, conclusion: 'cancelled' } as const
      jobs.push({ ...blank(template), id: ++jobId, ...never })
    } else {
      const end = Math.min(start + time, cancel)
      const conclusion = end === cancel ? 'cancelled' : random() < 0.04 ? 'failure' : 'success'
      let runner
      if (hosted) {
        hostedId++
        runner = { id: hostedId, name: `GitHub Actions ${hostedId}`, group: 'GitHub Actions' }
      } else {
        const slot = slots.indexOf(free)
        slots[slot] = end
        const name = `ci-${Math.floor(slot / 4) + 1}-${(slot % 4) + 1}`
        runner = options.newRunnerNames
          ? { id: ++jobId % 900_000_000, name: `${name}-${Math.floor(random() * 1e9).toString(36)}`, group: 'Default' }
          : { id: slot + 1, name, group: 'Default' }
      }
      jobs.push({ ...blank(template), id: ++jobId, ready, start, end, conclusion, runner })
    }
    release(run, attempt, Math.min(start, cancel))
    // failed jobs are repeated once the whole attempt has ended
    const isWhole = jobs.length === templates(run).length
    if (isWhole && jobs.some((job) => job.conclusion === 'failure') && random() < 0.5) {
      const days = attempt === 0 && random() < 0.2 ? 20 * random() : 0
      const whole = Math.max(...jobs.map((job) => job.end))
      repeats.push({ run, at: whole + Math.round(days * 24 * 60) * MINUTE + 5 * MINUTE })
    }
  }
}
