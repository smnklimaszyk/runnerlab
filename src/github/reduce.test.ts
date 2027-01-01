import { createHash } from 'node:crypto'
import { describe, expect, test } from 'vitest'
import { inventCompany } from '../../test/github/company.ts'
import { rawJob, rawRun } from '../../test/github/server.ts'
import { gitHubJob, gitHubRun } from './answers.ts'
import { pushesOf, reduceJob, reduceRun } from './reduce.ts'

const now = Date.parse('2026-12-08T12:00:00Z')
const company = inventCompany(1, { until: now, days: 6, pushesPerDay: 12 })
const shop = { defaultBranch: 'main' }
const first = company.runs[0]
if (!first) throw new Error('the invented company has no runs')
const run = (fields: object) => gitHubRun.parse({ ...rawRun(company, first, now), ...fields })
const job = (fields: object) => gitHubJob.parse({ ...rawJob(first, 0, first.attempts[0]?.jobs[0], now), ...fields })

describe('1.10: what is stored', () => {
  test('only the listed fields of a run', () => {
    expect(Object.keys(reduceRun(run({}), shop, 1)).join(' ')).toBe(
      'id run_number run_attempt workflow_id path event status conclusion created_at run_started_at updated_at push ' +
        'branch branchKind',
    )
  })

  test('only the listed fields of a job', () => {
    expect(Object.keys(reduceJob(job({}))).join(' ')).toBe(
      'id run_id run_attempt name labels status conclusion created_at started_at completed_at runner_id runner_name ' +
        'runner_group_name',
    )
  })

  test('no person, address, title, branch or commit', () => {
    const rows = company.runs.flatMap((r) => [
      reduceRun(gitHubRun.parse(rawRun(company, r, now)), shop, r.id),
      ...r.attempts.flatMap((a, i) => a.jobs.map((j) => reduceJob(gitHubJob.parse(rawJob(r, i, j, now))))),
    ])
    const text = JSON.stringify(rows)
    expect(rows.length).toBeGreaterThan(300)
    expect(company.personal.size).toBeGreaterThan(100)
    expect([...company.personal].filter((word) => text.includes(word))).toEqual([])
    expect(text).not.toMatch(/ann|bob|example/i)
  })

  test('the branch is a hash that belongs to its repository: many people call the branch of their fork the same', () => {
    const hash = (id: number) => createHash('sha256').update(`${id}:patch-1`).digest('hex').slice(0, 16)
    const branch = (fields: object) => reduceRun(run({ head_branch: 'patch-1', ...fields }), shop, 1).branch
    expect(branch({})).toBe(hash(42))
    expect(branch({ head_repository: { id: 111 } })).toBe(hash(111))
    expect(branch({ head_repository: { id: 222 } })).toBe(hash(222))
    expect(branch({ head_repository: null })).toBe(null)
    expect(branch({ head_repository: undefined })).toBe(null)
    expect(branch({ head_branch: null })).toBe(null)
  })

  test.each([
    ['merge_group', 'gh-readonly-queue/main/pr-1', 'merge queue'],
    ['push', 'gh-readonly-queue/main/pr-1', 'merge queue'],
    ['push', 'mergify/merge-queue/0a1b', 'merge queue'],
    ['pull_request', 'trunk-merge/pr-7', 'merge queue'],
    ['push', 'main', 'default'],
    ['schedule', 'main', 'default'],
    ['pull_request', 'main', 'other'],
    ['pull_request_target', 'main', 'other'],
    ['push', 'main-2', 'other'],
    ['push', 'mergify/bp/main/pr-1', 'other'],
  ])('%s on %s is of the kind "%s"', (event, head_branch, kind) => {
    expect(reduceRun(run({ event, head_branch }), shop, 1).branchKind).toBe(kind)
  })

  test.each([
    ['.github/workflows/ci.yml', '.github/workflows/ci.yml'],
    ['acme/shop/.github/workflows/ci.yml@main', 'acme/shop/.github/workflows/ci.yml'],
    ['.github/workflows/ci.yaml@refs/heads/ann@home', '.github/workflows/ci.yaml'],
    ['.github/workflows/ci@2.yml', '.github/workflows/ci@2.yml'],
    ['dynamic/checks@refs/pull/7/merge', 'dynamic/checks'],
  ])('the path %s is kept as %s, without a branch', (path, kept) => {
    expect(reduceRun(run({ path }), shop, 1).path).toBe(kept)
  })

  test('our own measuring step is kept, other steps are not', () => {
    const steps = [{ name: 'Greet Ann' }, { name: 'runnerlab/1 cpuSeconds=60' }]
    expect(reduceJob(job({ steps })).step).toBe('runnerlab/1 cpuSeconds=60')
    expect(reduceJob(job({ steps: [{ name: 'use runnerlab/1' }] }))).not.toHaveProperty('step')
    const twice = ['runnerlab/1 cpuSeconds=60', 'Upload', 'runnerlab/1 cpuSeconds=90', 'Bye'].map((name) => ({ name }))
    expect(reduceJob(job({ steps: twice })).step).toBe('runnerlab/1 cpuSeconds=90')
  })

  test('the names of a job, its labels, its runner and its group are cleaned', () => {
    const fields = { name: 'd\u0007', labels: ['a\u0007'], runner_name: 'b\u0007', runner_group_name: 'c\u0007' }
    const clean = { name: 'd', labels: ['a'], runner_name: 'b', runner_group_name: 'c' }
    expect(reduceJob(job(fields))).toMatchObject(clean)
  })
  test('the path of a workflow and our own step are cleaned', () => {
    expect(reduceRun(run({ path: '.github/workflows/c\u0007i.yml' }), shop, 1).path).toBe('.github/workflows/ci.yml')
    const steps = [{ name: 'runnerlab/1 \u202EcpuSeconds=60' }]
    expect(reduceJob(job({ steps })).step).toBe('runnerlab/1 cpuSeconds=60')
  })
})

describe('1.10: pushes', () => {
  const at = (seconds: number, id: number, head_sha = 'a') => ({
    id,
    head_sha,
    created_at: new Date(now + seconds * 1000).toISOString(),
  })
  test('the runs of a commit within two minutes of the first belong together', () => {
    const runs = [at(0, 1), at(100, 2), at(120, 3), at(121, 4), at(240, 5), at(242, 6)]
    expect([...pushesOf(runs)]).toEqual([
      [1, 1],
      [2, 1],
      [3, 1],
      [4, 4],
      [5, 4],
      [6, 6],
    ])
  })
  test('two commits in the same second stay two pushes', () => {
    expect([...pushesOf([at(0, 1), at(0, 2, 'b'), at(1, 3), at(1, 4, 'b')])]).toEqual([
      [1, 1],
      [2, 2],
      [3, 1],
      [4, 2],
    ])
  })
  test('the order of the list does not matter, also for runs of the same second', () => {
    expect(pushesOf([at(100, 2), at(0, 1)]).get(2)).toBe(1)
    expect(pushesOf([at(0, 2), at(0, 1)])).toEqual(
      new Map([
        [1, 1],
        [2, 1],
      ]),
    )
  })
})

describe('answers of GitHub', () => {
  test('a time is always written in the same way', () => {
    expect(run({ created_at: '2026-12-07T10:00:00.250+01:00' }).created_at).toBe('2026-12-07T09:00:00Z')
  })
  test.each([
    ['labels', { labels: undefined }],
    ['created_at', { created_at: 'yesterday' }],
    ['id', { id: 'x' }],
  ])('a job with a wrong %s is refused', (field, fields) => {
    expect(() => job(fields)).toThrow(field)
  })
})
