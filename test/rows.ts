import type { StoredJob, StoredRead, StoredRun } from '../src/core/contract.ts'

// Rows for tests. Every test names only the fields that it is about.

export const aRun = (fields: Partial<StoredRun>): StoredRun => ({
  id: 1,
  run_number: 1,
  run_attempt: 1,
  workflow_id: 10,
  path: '.github/workflows/ci.yml',
  event: 'pull_request',
  status: 'completed',
  conclusion: 'success',
  created_at: '2026-12-07T09:00:00Z',
  run_started_at: '2026-12-07T09:00:00Z',
  updated_at: '2026-12-07T09:10:00Z',
  push: fields.id ?? 1,
  branch: '0123456789abcdef',
  branchKind: 'other',
  ...fields,
})

export const aJob = (fields: Partial<StoredJob>): StoredJob => ({
  id: 1,
  run_id: 1,
  run_attempt: 1,
  name: 'test',
  labels: ['self-hosted', 'linux'],
  status: 'completed',
  conclusion: 'success',
  created_at: '2026-12-07T09:00:05Z',
  started_at: '2026-12-07T09:01:00Z',
  completed_at: '2026-12-07T09:09:00Z',
  runner_id: 7,
  runner_name: 'ci-1-1',
  runner_group_name: 'Default',
  ...fields,
})

export const aRead = (fields: Partial<StoredRead>): StoredRead => ({
  at: '2026-12-08T03:00:00Z',
  from: '2026-12-07T00:00:00Z',
  to: '2026-12-08T00:00:00Z',
  repository: { id: 42, name: 'acme/shop', private: true },
  ...fields,
})
