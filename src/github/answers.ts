import * as z from 'zod'
import { HIDDEN_PERCENT } from '../core/thresholds.ts'

// The parts of GitHub's answers that Runner Lab reads. Everything else is dropped here, before anything looks at it.

/** Times are whole seconds in UTC and always written in the same way, so that they can be compared as text. */
const time = z.iso.datetime({ offset: true }).transform((text) => `${new Date(text).toISOString().slice(0, 19)}Z`)

export const gitHubRun = z.object({
  id: z.int(),
  run_number: z.int(),
  run_attempt: z.int().default(1),
  workflow_id: z.int(),
  path: z.string(),
  event: z.string(),
  status: z.string().nullable(),
  conclusion: z.string().nullable(),
  created_at: time,
  run_started_at: time.nullable().default(null),
  updated_at: time,
  head_sha: z.string(),
  head_branch: z.string().nullable(),
  /** The repository of this branch: in a pull request often a fork. */
  head_repository: z.object({ id: z.int() }).nullish(),
})
export type GitHubRun = z.output<typeof gitHubRun>

export const gitHubJob = z.object({
  id: z.int(),
  run_id: z.int(),
  run_attempt: z.int().default(1),
  name: z.string(),
  labels: z.array(z.string()),
  status: z.string(),
  conclusion: z.string().nullable(),
  created_at: time,
  started_at: time.nullable(),
  completed_at: time.nullable(),
  runner_id: z.int().nullable(),
  runner_name: z.string().nullable(),
  runner_group_name: z.string().nullable(),
  steps: z.array(z.object({ name: z.string() })).nullish(),
})
export type GitHubJob = z.output<typeof gitHubJob>

export const gitHubRepository = z.object({
  id: z.int(),
  full_name: z.string(),
  private: z.boolean(),
  archived: z.boolean().default(false),
  pushed_at: time.nullable().default(null),
  default_branch: z.string(),
})

export const listOfRuns = z.object({ total_count: z.int(), workflow_runs: z.array(gitHubRun) })
export const listOfJobs = z.object({ total_count: z.int(), jobs: z.array(gitHubJob) })
export const listOfRepositories = z.array(gitHubRepository)
export const gitHubUser = z.object({ login: z.string() })

const requiredChecksRule = z.object({
  type: z.literal('required_status_checks'),
  parameters: z.object({ required_status_checks: z.array(z.object({ context: z.string() })) }),
})
/** The rules for a branch. Kinds of rules other than required checks are dropped. */
export const branchRules = z
  .array(z.unknown())
  .transform((rules) =>
    rules.map((rule) => requiredChecksRule.safeParse(rule).data).filter((rule) => rule !== undefined),
  )

/** Rules 1.6 and 1.7: whether too many rows are missing. In long lists GitHub often counts one that it does not show. */
export const isMuch = (missing: number, counted: number): boolean => missing * 100 > HIDDEN_PERCENT * counted

/** Rule 1.6: whether too many jobs of a run are missing. `counted`: the field `jobs` of its row. `saved`: so many are there. */
export const lacksJobs = (counted: number | null | undefined, saved: number): boolean =>
  counted === null || (counted !== undefined && isMuch(counted - saved, counted))
