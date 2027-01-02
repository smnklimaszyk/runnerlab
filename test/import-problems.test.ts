import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { runImport } from '../src/cli/import.ts'
import { main } from '../src/cli/main.ts'
import { EXIT, Problem } from '../src/cli/problems.ts'
import { diskError, onEvery } from './disk.ts'
import { API, company, isAboutJobs, NOW, savedOf, SHOP, truthOf } from './truth.ts'
import { aWorld, contentOf, type TestWorld } from './world.ts'

const DAY = 86_400_000

const problemOf = (promise: Promise<unknown>) =>
  promise.then(
    () => {
      throw new Error('no problem')
    },
    (error: unknown) => {
      if (error instanceof Problem) return error
      throw error
    },
  )

describe('GitHub deletes runs', () => {
  test('history that was lost between two imports has its own exit code, once', async () => {
    const first = aWorld(company, { now: NOW, retentionDays: 5 })
    expect(await runImport(first, ['acme/shop'], {})).toBe(EXIT.done)
    const second = aWorld(company, { now: NOW + 30 * DAY, retentionDays: 5, like: first })
    expect(await runImport(second, ['acme/shop'], {})).toBe(EXIT.lost)
    expect(second.printed.err).toMatch(/At least \d+ runs of acme\/shop were deleted on GitHub before this import/)
    const third = aWorld(company, { now: NOW + 31 * DAY, retentionDays: 5, like: first })
    expect(await runImport(third, ['acme/shop'], {})).toBe(EXIT.done)
  })
  test('a run that disappears while the import runs is counted and does not stop it', async () => {
    const run = company.runs.find((r) => r.repository === API && r.workflow.path.endsWith('ci.yml'))
    const fault = ({ url }: { url: URL }) =>
      url.pathname.includes(String(run?.id)) ? Response.json({ message: 'Not Found' }, { status: 404 }) : undefined
    const world = aWorld(company, { now: NOW, fault })
    expect(await runImport(world, ['acme/api'], {})).toBe(EXIT.done)
    expect(world.printed.out).toContain('GitHub deleted 1 run before its jobs could be read.')
    expect(savedOf(world, API).runs.get(run?.id ?? 0)?.jobs).toBe(null)
  })
})

describe('an import that does not get to its end saves what it has read', () => {
  const jobsAsked = (n: number, then: () => Response | Error) => {
    let count = 0
    return ({ url }: { url: URL }) => (url.pathname.endsWith('/jobs') && ++count > n ? then() : undefined)
  }
  const goesOn = async (stopped: TestWorld, atLeast: number) => {
    const saved = savedOf(stopped, SHOP)
    expect(saved.runs.size).toBeGreaterThanOrEqual(atLeast)
    const next = aWorld(company, { now: NOW, like: stopped })
    expect(await runImport(next, ['acme/shop'], {})).toBe(EXIT.done)
    const asked = next.requests.filter(isAboutJobs).length
    const all = [...truthOf(SHOP, NOW).runs.values()].filter(({ conclusion }) => conclusion !== 'skipped').length
    expect(asked).toBeLessThanOrEqual(all - atLeast + 20)
    expect(savedOf(next, SHOP)).toEqual(truthOf(SHOP, NOW))
  }

  test('GitHub answers only with errors from some moment on', async () => {
    const world = aWorld(company, { now: NOW, fault: jobsAsked(150, () => new Response('', { status: 502 })) })
    expect(await runImport(world, ['acme/shop'], {})).toBe(EXIT.failed)
    expect(world.printed.err).toMatch(/GitHub does not answer.*What was read is saved/s)
    await goesOn(world, 150)
  })
  test('one run whose jobs GitHub cannot show, and the import says so', async () => {
    const run = company.runs.find((r) => r.repository === SHOP && r.workflow.path.endsWith('ci.yml'))
    const fault = ({ url }: { url: URL }) =>
      url.pathname.includes(String(run?.id)) ? new Response('', { status: 500 }) : undefined
    const world = aWorld(company, { now: NOW, fault })
    expect(await runImport(world, ['acme/shop'], {})).toBe(EXIT.failed)
    expect(world.printed.err).toMatch(/did not show the jobs of 1 run\./)
    const [saved, truth] = [savedOf(world, SHOP), truthOf(SHOP, NOW)]
    expect([saved.runs.size, saved.runs.get(run?.id ?? 0)?.jobs]).toEqual([truth.runs.size, null])
    await goesOn(world, 200)
  })
  test('Ctrl+C', async () => {
    const world: TestWorld = aWorld(company, {
      now: NOW,
      fault: jobsAsked(100, () => {
        world.stop()
        return new Error('aborted')
      }),
    })
    expect(await runImport(world, ['acme/shop'], {})).toBe(EXIT.stopped)
    expect(world.printed.err).toMatch(/Stopped\. What was read is saved/)
    await goesOn(world, 100)
  })
  test('the token may no longer see the repository: GitHub then says "not found" for everything', async () => {
    let count = 0
    const fault = ({ url }: { url: URL }) => {
      if (url.pathname.endsWith('/jobs')) count++
      return count > 100 ? Response.json({ message: 'Not Found' }, { status: 404 }) : undefined
    }
    const world = aWorld(company, { now: NOW, fault })
    expect(await runImport(world, ['acme/shop'], {})).toBe(EXIT.failed)
    expect(world.printed.err).toMatch(/does not find acme\/shop.*What was read is saved/s)
    await goesOn(world, 100)
  })
  test('the disk is full', async () => {
    const world = aWorld(company, { now: NOW, args: ['import', 'acme/shop'] })
    let files = 0
    onEvery('renameSync', (_, to) => {
      if (String(to).endsWith('.gz') && files++ >= 3) throw diskError('ENOSPC')
    })
    expect(await main(world)).toBe(EXIT.failed)
    // not that everything is saved that was read
    expect(world.printed.err).toMatch(/^Cannot write .*: ENOSPC: an invented fault\n$/)
    files = -1_000_000
    await goesOn(world, 200)
  })
  test('a mistake in the program, which the message asks to report', async () => {
    const world = aWorld(company, { now: NOW, args: ['import', 'acme/shop'] })
    let files = 0
    onEvery('renameSync', (_, to) => {
      if (String(to).endsWith('.gz') && files++ === 3) throw new TypeError('an invented mistake')
    })
    expect(await main(world)).toBe(EXIT.failed)
    expect(world.printed.err).toMatch(
      /^TypeError: an invented mistake\n.*\n\nThis is a mistake in Runner Lab 0\.1\.0\. /s,
    )
    await goesOn(world, 200)
  })
  test('the token is taken away', async () => {
    const world = aWorld(company, {
      now: NOW,
      fault: jobsAsked(100, () => Response.json({ message: 'Bad credentials' }, { status: 401 })),
    })
    expect(await runImport(world, ['acme/shop'], {})).toBe(EXIT.failed)
    expect(world.printed.err).toMatch(/does not accept this token/)
    await goesOn(world, 100)
  })
})

describe('what is wrong before it begins costs nothing', () => {
  test('the archive cannot be opened', async () => {
    const world = aWorld(company, { now: NOW })
    // a file where a folder is needed stops root too
    writeFileSync(world.archive, 'x')
    const blocked = { ...world, env: { ...world.env, RUNNERLAB_ARCHIVE: path.join(world.archive, 'inside') } }
    await expect(runImport(blocked, ['acme/shop'], {})).rejects.toThrow(`Cannot read ${blocked.env.RUNNERLAB_ARCHIVE}`)
    expect(world.requests).toEqual([])
  })
  test.each([
    [[], {}, /runnerlab import owner\/name/],
    [['acme/shop/x'], {}, /"acme\/shop\/x".*owner\/name/],
    [['https://github.com/acme/shop'], {}, /owner\/name/],
    [['acme/shop'], { from: 'yesterday' }, /--from.*2026-12-01/],
    [['acme/shop'], { from: '2026-02-30' }, /--from/],
    [['acme/shop'], { from: '2026-12-10', to: '2026-12-01' }, /--from.*--to/],
    [['shop'], {}, /^Write a repository as owner\/name\. "shop" alone is an owner, and without a terminal nobody can/],
  ] as [string[], { from?: string; to?: string }, RegExp][])('%j %j', async (names, options, message) => {
    const world = aWorld(company, { now: NOW })
    const problem = await problemOf(runImport(world, names, options))
    expect(problem.message).toMatch(message)
    expect(problem.exit).toBe(EXIT.usage)
    expect(world.requests).toEqual([])
  })
  test('--from in the future: only GitHub knows what day it is, so one request is needed', async () => {
    const world = aWorld(company, { now: NOW })
    const problem = await problemOf(runImport(world, ['acme/shop'], { from: '2027-02-01' }))
    expect(problem.message).toBe('--from is in the future.')
    expect(problem.exit).toBe(EXIT.usage)
    expect(world.requests).toHaveLength(1)
  })
  test.each([
    [{ to: '2025-06-30' }, '30 June 2025'],
    [{ from: '2025-01-01', to: '2025-06-30' }, '30 June 2025'],
    // 400 days before now it was 25 November
    [{ to: '2025-11-24' }, '24 November 2025'],
  ])('%j is before everything that GitHub can have', async (options, day) => {
    for (const timeZone of ['Europe/Berlin', 'UTC']) {
      const world = { ...aWorld(company, { now: NOW }), timeZone }
      const problem = await problemOf(runImport(world, ['acme/shop'], options))
      expect(problem.message).toBe(`GitHub keeps no run longer than 400 days, so there is nothing until ${day}.`)
      expect(problem.exit).toBe(EXIT.usage)
    }
  })
  test('the first day that GitHub can have is read', async () => {
    const world = aWorld(company, { now: NOW })
    expect(await runImport(world, ['acme/shop'], { to: '2025-11-25' })).toBe(EXIT.done)
    expect(
      contentOf(world.archive)
        .get(SHOP)
        ?.reads.map(({ from, to }) => [from, to]),
    ).toEqual([['2025-11-25T00:00:00Z', '2025-11-25T23:00:00Z']])
  })
})
