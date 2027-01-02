// Answers like https://api.github.com for an invented company: the same fields, limits and habits, seen in planning and
// in GitHub's documentation. `fetch` of a program under test is replaced by the one that createGitHub returns.
import type { Ms } from '../../src/core/contract.ts'
import type { Company, TrueJob, TrueRepository, TrueRun } from './company.ts'

const DAY = 86_400_000
const HOUR = 3_600_000
/** When it deletes the logs of a run, it writes a new `updated_at` into its row. */
const LOGS_KEPT = 90 * DAY
const text = (time: Ms) => `${new Date(time).toISOString().slice(0, 19)}Z`

const personOf = (name: string) => ({ login: `${name}-example`, id: name.length * 1000, type: 'User' })

export function rawRun(company: Company, run: TrueRun, now: Ms): Record<string, unknown> {
  const attempts = run.attempts.filter(({ started }) => started <= now)
  const attempt = attempts.at(-1) ?? { started: run.created, jobs: [] }
  const open = attempt.jobs.filter((job) => job.end > now)
  const results = new Set(attempt.jobs.map((job) => job.conclusion))
  const result = ['failure', 'cancelled', 'success', 'skipped'].find((name) =>
    results.has(name as TrueJob['conclusion']),
  )
  const repository = company.repositories.find(({ id }) => id === run.repository)
  const started = open.some((job) => job.start !== null && job.start <= now)
  const changed = Math.max(run.created, attempt.started, ...attempt.jobs.map((job) => Math.min(now, job.end)))
  const isOld = open.length === 0 && changed + LOGS_KEPT <= now
  return {
    id: run.id,
    name: 'A workflow',
    node_id: 'WFR_x',
    check_suite_id: run.id + 1,
    head_branch: run.branch,
    head_sha: run.sha,
    path: run.workflow.path,
    display_title: run.title,
    run_number: run.number,
    event: run.event,
    status: open.length === 0 ? 'completed' : started ? 'in_progress' : 'queued',
    conclusion: open.length === 0 ? (result ?? 'success') : null,
    workflow_id: run.workflow.id,
    html_url: `https://github.com/${repository?.name}/actions/runs/${run.id}`,
    pull_requests: [{ number: 7, head: { ref: run.branch, sha: run.sha } }],
    created_at: text(run.created),
    updated_at: text(isOld ? changed + LOGS_KEPT : changed),
    actor: personOf(run.person),
    run_attempt: Math.max(1, attempts.length),
    run_started_at: text(attempt.started),
    triggering_actor: personOf(run.person),
    head_commit: { id: run.sha, message: run.title, author: { name: run.person, email: `${run.person}@example.com` } },
    repository: { id: run.repository, full_name: repository?.name, owner: { login: 'acme' } },
    head_repository: { id: run.repository, full_name: repository?.name, owner: { login: 'acme' } },
  }
}

export function rawJob(run: TrueRun, attempt: number, job: TrueJob | undefined, now: Ms): Record<string, unknown> {
  if (!job) throw new Error('the invented run has no such job')
  const ended = job.end <= now
  const started = job.start !== null && job.start <= now
  const runner = started ? job.runner : null
  return {
    id: job.id,
    run_id: run.id,
    workflow_name: 'A workflow',
    head_branch: run.branch,
    head_sha: run.sha,
    run_attempt: attempt + 1,
    status: ended ? 'completed' : started ? 'in_progress' : 'queued',
    conclusion: ended ? job.conclusion : null,
    created_at: text(job.ready),
    // a waiting job has the time of its creation here
    started_at: text(started && job.start !== null ? job.start : job.ready),
    completed_at: ended ? text(job.end) : null,
    name: job.name,
    steps: started ? job.steps.map((name, i) => ({ name, number: i + 1, status: 'completed' })) : [],
    labels: job.labels,
    runner_id: runner?.id ?? (ended ? 0 : null),
    runner_name: runner?.name ?? (ended ? '' : null),
    runner_group_id: runner ? 1 : null,
    runner_group_name: runner?.group ?? (ended ? '' : null),
  }
}

export interface Request {
  url: URL
  method: string
  headers: Headers
}
export interface GitHubOptions {
  now(): Ms
  /** GitHub deletes runs that are older. */
  retentionDays?: number
  limit?: number
  /** Something else than the ordinary answer: an answer, an error to throw, or undefined. */
  fault?(request: Request, count: number): Response | Error | undefined
  /** Rows of a list that GitHub counts but does not show. Their page is then shorter. */
  hides?(row: Record<string, unknown>): boolean
}
export interface InventedGitHub {
  fetch: typeof fetch
  requests: Request[]
}

export function createGitHub(company: Company, options: GitHubOptions): InventedGitHub {
  const requests: Request[] = []
  const limit = options.limit ?? 5000
  let used = 0
  let reset = 0

  const answer = (body: unknown, status = 200, headers: Record<string, string> = {}) => {
    const all = {
      'content-type': 'application/json; charset=utf-8',
      'x-ratelimit-limit': String(limit),
      'x-ratelimit-remaining': String(Math.max(0, limit - used)),
      'x-ratelimit-reset': String(Math.ceil(reset / 1000)),
      'x-ratelimit-resource': 'core',
      ...headers,
    }
    return new Response(JSON.stringify(body), { status, headers: all })
  }

  const respond = (url: URL): Response => {
    const now = options.now()
    const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent)
    const page = Number(url.searchParams.get('page') ?? 1)
    const size = Math.min(100, Number(url.searchParams.get('per_page') ?? 30))
    const cut = <T, U extends Record<string, unknown>>(all: T[], toRow: (one: T) => U) =>
      all
        .slice((page - 1) * size, page * size)
        .map(toRow)
        .filter((row) => !options.hides?.(row))
    const notFound = () => answer({ message: 'Not Found', status: '404' }, 404)
    const listed = (repository: TrueRepository) => ({
      id: repository.id,
      full_name: repository.name,
      private: repository.private,
      archived: repository.archived ?? false,
      pushed_at: text(now),
      default_branch: 'main',
      owner: { login: 'acme' },
    })
    const [kind, owner] = parts
    if (kind === 'orgs' && parts[2] === 'repos') {
      return owner === 'acme' ? answer(cut(company.repositories, listed)) : notFound()
    }
    if (kind === 'user' && parts.length === 1) return answer(personOf('ann'))
    if (kind === 'user' && owner === 'repos') return answer(cut(company.repositories, listed))
    if (kind === 'users' && parts[2] === 'repos') {
      return owner?.endsWith('-example')
        ? answer(
            cut(
              company.repositories.filter((r) => !r.private),
              listed,
            ),
          )
        : notFound()
    }

    let repository: TrueRepository | undefined
    let rest: string[] = []
    if (kind === 'repositories') {
      repository = company.repositories.find(({ id }) => String(id) === owner)
      rest = parts.slice(2)
    } else if (kind === 'repos') {
      const name = `${owner}/${parts[2]}`.toLowerCase()
      repository = company.repositories.find((r) => r.name.toLowerCase() === name)
      rest = parts.slice(3)
      const renamed = repository ? undefined : company.repositories.find((r) => r.before.includes(name))
      if (renamed) {
        const location = `https://api.github.com/repositories/${[renamed.id, ...rest].join('/')}${url.search}`
        return answer({ message: 'Moved Permanently', url: location }, 301, { location })
      }
    }
    if (!repository) return notFound()
    if (rest.length === 0) return answer(listed(repository))

    const oldest = now - (options.retentionDays ?? 400) * DAY
    const runs = company.runs.filter((r) => r.repository === repository.id && r.created <= now && r.created >= oldest)
    if (rest[0] === 'rules' && rest[1] === 'branches') {
      const checks = repository.requiredChecks.map((context) => ({ context }))
      return answer([
        { type: 'deletion' },
        ...(checks.length ? [{ type: 'required_status_checks', parameters: { required_status_checks: checks } }] : []),
      ])
    }
    if (rest[0] !== 'actions' || rest[1] !== 'runs') return notFound()
    if (rest.length === 2) {
      const created = url.searchParams.get('created')
      if (created === null) {
        const rows = page * size > 40_000 ? [] : cut(runs.toReversed(), (run) => rawRun(company, run, now))
        return answer({ total_count: Math.min(40_000, runs.length), workflow_runs: rows })
      }
      const [from = '', to = ''] = created.split('..')
      const found = runs.filter((r) => text(r.created) >= from && text(r.created) <= to).toReversed()
      const rows = page * size > 1000 ? [] : cut(found, (run) => rawRun(company, run, now))
      return answer({ total_count: Math.min(2500, found.length), workflow_runs: rows })
    }
    const run = runs.find(({ id }) => String(id) === rest[2])
    if (run && rest.length === 3) return answer(rawRun(company, run, now))
    if (!run || rest[3] !== 'jobs') return notFound()
    const jobs = run.attempts.flatMap(({ started, jobs: all }, i) =>
      started > now ? [] : all.filter((job) => job.ready <= now).map((job) => rawJob(run, i, job, now)),
    )
    return answer({ total_count: jobs.length, jobs: cut(jobs, (job) => job) })
  }

  const respondTo = async (input: string | URL | globalThis.Request, init?: RequestInit): Promise<Response> => {
    await Promise.resolve()
    const url = new URL(input instanceof Request ? input.url : input)
    const request = { url, method: init?.method ?? 'GET', headers: new Headers(init?.headers) }
    requests.push(request)
    init?.signal?.throwIfAborted()
    if (options.now() >= reset) {
      reset = options.now() + HOUR
      used = 0
    }
    const fault = options.fault?.(request, requests.length)
    if (fault instanceof Error) throw fault
    if (fault) return fault
    if (used >= limit) return answer({ message: 'API rate limit exceeded' }, 403)
    used++
    if (!request.headers.get('authorization')) return answer({ message: 'Requires authentication' }, 401)
    return respond(url)
  }
  /** Every answer of GitHub says what time it is there, also one with an error. */
  const inventedFetch: typeof fetch = async (input, init) => {
    const response = await respondTo(input, init)
    response.headers.set('date', new Date(options.now()).toUTCString())
    return response
  }
  return { fetch: inventedFetch, requests }
}
