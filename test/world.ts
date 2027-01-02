import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'
import { onTestFinished } from 'vitest'
import { readMonths, readReads, repositoriesIn } from '../src/archive/archive.ts'
import type { World } from '../src/cli/world.ts'
import type { Ms } from '../src/core/contract.ts'
import type { Company } from './github/company.ts'
import { createGitHub, type GitHubOptions, type Request } from './github/server.ts'

export const TOKEN = 'github_pat_11TESTTOKEN0123456789abcdefghijklmnop'

export interface TestWorld extends World {
  /** What was printed so far. */
  printed: { out: string; err: string }
  /** `now`: the time at GitHub. `ahead`: so much more shows the clock of this computer. */
  clock: { now: Ms; ahead: Ms }
  requests: Request[]
  /** The questions that were asked. */
  asked: string[]
  archive: string
  stop(): void
}

export interface TestOptions extends Partial<Omit<GitHubOptions, 'now'>> {
  now: Ms
  args?: string[]
  env?: Record<string, string>
  /** Answers to the questions, one after another. Without them there is no terminal. */
  answers?: string[]
  columns?: number
  /** Another place of an earlier import of the same test. */
  like?: Pick<TestWorld, 'folder' | 'archive'>
  /** How long GitHub needs for an answer. */
  perRequest?: Ms
}

/** A computer with an empty folder, an empty archive and a clock that only moves when somebody waits for something. */
export function aWorld(company: Company, options: TestOptions): TestWorld {
  const { now, args = [], env = { GH_TOKEN: TOKEN }, answers, columns = 80, like, perRequest = 400, ...rest } = options
  const clock = { now, ahead: 0 }
  const github = createGitHub(company, { now: () => clock.now, ...rest })
  const root = like ? '' : mkdtempSync(path.join(tmpdir(), 'runnerlab-test-'))
  if (root) onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  const folder = like?.folder ?? path.join(root, 'work')
  const archive = like?.archive ?? path.join(root, 'archive')
  if (root) mkdirSync(folder)
  const printed = { out: '', err: '' }
  const asked: string[] = []
  const left = [...(answers ?? [])]
  const controller = new AbortController()
  return {
    release: { version: '0.1.0', date: '2026-12-31' },
    args,
    env: { RUNNERLAB_ARCHIVE: archive, ...env },
    platform: 'linux',
    home: root,
    folder,
    timeZone: 'Europe/Berlin',
    now: () => clock.now + clock.ahead,
    sleep: (time, signal) => {
      signal.throwIfAborted()
      clock.now += Math.max(0, time)
      return Promise.resolve()
    },
    fetch: async (input, init) => {
      clock.now += perRequest
      return github.fetch(input, init)
    },
    out: (text) => {
      printed.out += text
    },
    err: (text) => {
      printed.err += text
    },
    terminal: answers
      ? {
          columns: () => columns,
          ask: (question) => {
            asked.push(question)
            const answer = left.shift()
            if (answer === undefined) throw new Error(`nobody answers: ${question}`)
            return Promise.resolve(answer)
          },
        }
      : null,
    ghToken: () => Promise.resolve(null),
    signal: controller.signal,
    printed,
    clock,
    requests: github.requests,
    asked,
    archive,
    stop: () => controller.abort(new Error('stopped')),
  }
}

/** Everything in an archive, by the id of the repository. */
export function contentOf(archive: string) {
  return new Map(
    repositoriesIn(archive).map((place) => {
      const months = [...readMonths(archive, place)]
      const [runs, jobs] = [months.flatMap((month) => month.runs), months.flatMap((month) => month.jobs)]
      return [place.repository, { runs, jobs, ...readReads(archive, place) }]
    }),
  )
}

/** The unpacked text of every file in a folder and the folders in it. */
export function textsIn(folder: string): { file: string; text: string }[] {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const file = path.join(entry.parentPath, entry.name)
      const bytes = readFileSync(file)
      return { file, text: (file.endsWith('.gz') ? gunzipSync(bytes) : bytes).toString() }
    })
}
