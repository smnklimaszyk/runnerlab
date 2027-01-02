import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { parse } from 'yaml'

// This project is public, so strangers can start its workflows with a pull request. These rules hold for every workflow
// that is added later (design, section 13).

/** When each workflow runs, and what its jobs may do. A new one needs a line here, which somebody has to agree to. */
const AGREED: Record<string, { on: unknown; permissions: Record<string, string> }> = {
  'ci.yml': { on: { pull_request: null, push: { tags: ['v*'] } }, permissions: { contents: 'read' } },
}

const FOLDER = path.join(import.meta.dirname, '../.github/workflows')
const HOSTED = ['ubuntu-latest', 'macos-latest', 'windows-latest']

interface Job {
  permissions?: Record<string, string>
  'runs-on': string
  'timeout-minutes'?: number
  strategy?: { matrix: Record<string, unknown[]> }
  steps: { uses?: string; run?: string; with?: Record<string, unknown> }[]
}

interface Workflow {
  on: Record<string, unknown>
  permissions?: unknown
  jobs: Record<string, Job>
}

const files = readdirSync(FOLDER)

test('there are only workflows that were agreed to', () => {
  expect(files.toSorted()).toEqual(Object.keys(AGREED).toSorted())
})

describe.each(files)('%s', (file) => {
  const text = readFileSync(path.join(FOLDER, file), 'utf8')
  const workflow = parse(text) as Workflow
  const jobs = Object.entries(workflow.jobs)
  const steps = jobs.flatMap(([, job]) => job.steps)

  test('runs only when it was agreed to', () => {
    expect(workflow.on).toEqual(AGREED[file]?.on)
  })

  test('has only the rights that were agreed to', () => {
    expect(workflow.permissions).toEqual({})
    for (const [name, job] of jobs) expect(job.permissions, name).toEqual(AGREED[file]?.permissions)
    const checkouts = steps.filter(({ uses }) => uses?.startsWith('actions/checkout@'))
    for (const step of checkouts) expect(step.with).toEqual({ 'persist-credentials': false })
  })

  test("runs on GitHub's runners only, and not for ever", () => {
    for (const [name, job] of jobs) {
      const wanted = job['runs-on'] === '${{ matrix.os }}' ? job.strategy?.matrix['os'] : [job['runs-on']]
      expect(HOSTED, name).toEqual(expect.arrayContaining(wanted ?? ['unknown']))
      expect(job['timeout-minutes'], name).toBeLessThanOrEqual(30)
    }
  })

  test('uses every action at one commit, with its version beside it', () => {
    const lines = text.split('\n').filter((line) => /^\s*(- )?uses:/.test(line))
    expect(lines).toHaveLength(steps.filter(({ uses }) => uses !== undefined).length)
    for (const line of lines) expect(line).toMatch(/uses: [\w.-]+\/[\w.-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/)
  })

  test('puts no text of a pull request into a command', () => {
    for (const { run } of steps) expect(run ?? '').not.toContain('${{')
  })
})
