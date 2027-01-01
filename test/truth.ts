import { createHash } from 'node:crypto'
import type { Ms, StoredJob, StoredRun } from '../src/core/contract.ts'
import { type Company, inventCompany, type TrueRun } from './github/company.ts'
import { rawJob, rawRun } from './github/server.ts'
import { contentOf, type TestWorld } from './world.ts'

// The invented company of the tests of an import, and what must be in the archive afterwards: every field of every row,
// from GitHub's answer and not from the program.

const DAY = 86_400_000
export const NOW = Date.parse('2026-12-30T14:00:00Z')
export const SHOP = 42
export const API = 43
/** Its history begins 60 days before NOW and goes on for 40 days. */
export const company: Company = inventCompany(7, { until: NOW + 40 * DAY, days: 100, pushesPerDay: 6 })

/** What GitHub knows of a repository at a moment: the last attempt of every run and every job, with their state. */
export function truthOf(repository: number, now: Ms) {
  const runs = company.runs.filter((run) => run.repository === repository && run.created <= now)
  const rows = runs.map((run) => ({ run, row: rowOfRun(run, now) }))
  const jobs = rows
    .filter(({ row }) => row['conclusion'] !== 'skipped' || Number(row['run_attempt']) > 1)
    .flatMap(({ run }) => run.attempts.flatMap((_, i) => rowsOfJobs(run, i, now)))
  return {
    runs: new Map(rows.map(({ run, row }) => [run.id, row])),
    jobs: new Map(jobs.map((row) => [Number(row['id']), row])),
  }
}

const words = (text: string) => text.split(/\s+/)
/** Fields that are stored as GitHub sends them. */
const RUN = words(`id run_number run_attempt workflow_id path event status conclusion
  created_at run_started_at updated_at`)
const JOB = words(`id run_id run_attempt labels status conclusion
  created_at started_at completed_at runner_id runner_name runner_group_name`)
/** The characters of the invented names that nobody sees. */
const INVISIBLE = ['\u001B', '\u0007', '\u202E', '\u2066']
const only = (row: Record<string, unknown>, names: readonly string[]): Record<string, unknown> =>
  Object.fromEntries(names.map((name) => [name, row[name]]))

/** The runs of a commit begin within seconds, so they are one push. */
const pushes = new Map<string, number>()
for (const { repository, sha, id } of company.runs)
  if (!pushes.has(`${repository}:${sha}`)) pushes.set(`${repository}:${sha}`, id)

function rowOfRun(run: TrueRun, now: Ms): Record<string, unknown> {
  const { repository, branch, sha } = run
  return {
    ...only(rawRun(company, run, now), RUN),
    push: pushes.get(`${repository}:${sha}`),
    branch: createHash('sha256').update(`${repository}:${branch}`).digest('hex').slice(0, 16),
    branchKind: branch.startsWith('gh-readonly-queue/') ? 'merge queue' : branch === 'main' ? 'default' : 'other',
  }
}

function rowsOfJobs(run: TrueRun, attempt: number, now: Ms): Record<string, unknown>[] {
  const { started, jobs } = run.attempts[attempt] ?? { started: Infinity, jobs: [] }
  if (started > now) return []
  return jobs
    .filter((job) => job.ready <= now)
    .map((job) => {
      const step = job.start !== null && job.start <= now && job.steps.findLast((name) => name.startsWith('runnerlab/'))
      return {
        ...only(rawJob(run, attempt, job, now), JOB),
        name: INVISIBLE.reduce((name, character) => name.replaceAll(character, ''), job.name),
        ...(step && { step }),
      }
    })
}

export function savedOf(world: Pick<TestWorld, 'archive'>, repository: number) {
  const { runs = [], jobs = [] } = contentOf(world.archive).get(repository) ?? {}
  return {
    // the runs are sorted by id and attempt, so the last attempt stays
    runs: new Map<number, StoredRun>(runs.map((run) => [run.id, run])),
    jobs: new Map<number, StoredJob>(jobs.map((job) => [job.id, job])),
  }
}

export const isAboutJobs = ({ url }: { url: URL }) => url.pathname.endsWith('/jobs')
