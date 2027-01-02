import { createHash } from 'node:crypto'
import type { BranchKind, StoredJob, StoredRun } from '../core/contract.ts'
import { cleanName } from '../core/names.ts'
import { PUSH_TIME } from '../core/thresholds.ts'
import type { GitHubJob, GitHubRun } from './answers.ts'

// Rule 1.10: what is stored of GitHub's answers. GitHub deletes runs, so what is left out here is lost for ever, and what
// is kept stays for years: a change of this file needs a new version of the archive.

const cleanOrNull = (name: string | null) => (name === null ? null : cleanName(name))

/** The id of the first run of the push of every run: the runs of one commit within two minutes of the first. */
export function pushesOf(runs: readonly Pick<GitHubRun, 'id' | 'head_sha' | 'created_at'>[]): Map<number, number> {
  const pushes = new Map<number, number>()
  const latest = new Map<string, { push: number; created: number }>()
  const sorted = runs
    .map((run) => ({ id: run.id, sha: run.head_sha, created: Date.parse(run.created_at) }))
    .toSorted((a, b) => a.created - b.created || a.id - b.id)
  for (const { id, sha, created } of sorted) {
    const push = latest.get(sha)
    if (push && created - push.created <= PUSH_TIME) {
      pushes.set(id, push.push)
    } else {
      latest.set(sha, { push: id, created })
      pushes.set(id, id)
    }
  }
  return pushes
}

/** The branches of the merge queues of GitHub, Mergify and Trunk. */
const QUEUES = /^(gh-readonly-queue|mergify\/merge-queue|trunk-merge)\//

function branchKind(event: string, branch: string | null, defaultBranch: string): BranchKind {
  if (event === 'merge_group' || QUEUES.test(branch ?? '')) return 'merge queue'
  if (!event.startsWith('pull_request') && branch === defaultBranch) return 'default'
  return 'other'
}

/** The same for all runs of one branch. Forks can have branches with the same name, so the id of the repository is in it. */
const hashOfBranch = ({ head_repository: repository, head_branch: name }: GitHubRun) =>
  repository && name !== null
    ? createHash('sha256').update(`${repository.id}:${name}`).digest('hex').slice(0, 16)
    : null

/** GitHub can name the branch behind the file: `.github/workflows/ci.yml@refs/heads/main`. */
const withoutBranch = (path: string) => path.replace(/(\.ya?ml)@.*$/s, '$1').replace(/@refs\/.*$/s, '')

export function reduceRun(run: GitHubRun, repository: { defaultBranch: string }, push: number): StoredRun {
  return {
    id: run.id,
    run_number: run.run_number,
    run_attempt: run.run_attempt,
    workflow_id: run.workflow_id,
    path: withoutBranch(cleanName(run.path)),
    event: run.event,
    status: run.status,
    conclusion: run.conclusion,
    created_at: run.created_at,
    run_started_at: run.run_started_at,
    updated_at: run.updated_at,
    push,
    branch: hashOfBranch(run),
    branchKind: branchKind(run.event, run.head_branch, repository.defaultBranch),
  }
}

export function reduceJob(job: GitHubJob): StoredJob {
  const step = job.steps?.findLast(({ name }) => name.startsWith('runnerlab/'))
  return {
    id: job.id,
    run_id: job.run_id,
    run_attempt: job.run_attempt,
    name: cleanName(job.name),
    labels: job.labels.map(cleanName),
    status: job.status,
    conclusion: job.conclusion,
    created_at: job.created_at,
    started_at: job.started_at,
    completed_at: job.completed_at,
    runner_id: job.runner_id,
    runner_name: cleanOrNull(job.runner_name),
    runner_group_name: cleanOrNull(job.runner_group_name),
    ...(step && { step: cleanName(step.name) }),
  }
}
