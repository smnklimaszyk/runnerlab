import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { runImport } from '../src/cli/import.ts'
import { EXIT } from '../src/cli/problems.ts'
import { aCompany, aTrueJob, aTrueRun, type Company, steadyRuns } from './github/company.ts'
import type { Request } from './github/server.ts'
import { API, company, isAboutJobs, NOW, SHOP } from './truth.ts'
import { aWorld, contentOf, type TestWorld } from './world.ts'

const HOUR = 3_600_000
const DAY = 24 * HOUR
const ADVICE =
  'In private repositories the runs can be kept longer: raise the retention now (Settings, Actions, General). It counts ' +
  'only for new runs, and artifacts are then kept and billed longer too.'

/** The last line, if it is about how long GitHub keeps the runs. */
const hintOf = ({ printed }: TestWorld) => /(GitHub still has|In private repositories) .*(?=\n$)/.exec(printed.out)?.[0]

afterEach(() => {
  vi.restoreAllMocks()
})

describe('what it prints', () => {
  test('first runs, requests and time, at the end what was saved and how long GitHub keeps it', async () => {
    const world = aWorld(company, { now: NOW, retentionDays: 40 })
    // the client measures its requests with this clock, and an answer takes 400 ms in this world
    vi.spyOn(performance, 'now').mockImplementation(() => world.clock.now)
    await runImport(world, ['acme/shop'], {})
    const oldest = company.runs.find((run) => run.repository === SHOP && run.created >= NOW - 40 * DAY)
    const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', timeZone: 'Europe/Berlin' })
    const since = day.format(oldest?.created)
    const [runs, requests] = world.printed.out.split('\n')
    expect(runs).toMatch(new RegExp(`^acme/shop: \\d+ runs since ${since}, all of them to be read$`))
    expect(requests).toMatch(/^\d+ requests, one for every run that GitHub did not skip: about \d+ minutes\. /)
    expect(Number.parseInt(requests ?? '')).toBe(world.requests.filter(isAboutJobs).length)
    // on a line of its own the folder can be copied
    expect(world.printed.out).toMatch(/\nSaved \d+ runs with [\d,]+ jobs in\n {2}\S+archive\n/)
    expect(world.printed.out).toContain(`\nGitHub still has your runs since ${since}. ${ADVICE}\n`)
  })
  describe('GitHub has deleted runs, but still has some of 30 November 2025', () => {
    /** Runs whose numbers do not begin with 1. */
    const since = (days: number, every: number, first: number) =>
      steadyRuns(SHOP, NOW - days * DAY, NOW, every).map((run) => ({ ...run, number: run.number + first }))
    test('no advice about the retention if GitHub keeps the runs as long as it can', async () => {
      const world = aWorld(aCompany(since(395, 5 * DAY, 56)), { now: NOW })
      await runImport(world, ['acme/shop'], {})
      expect(world.printed.out).toMatch(/GitHub still has your runs since 30 November 2025\.\n$/)
    })
    test('a single old run that it left over says nothing about how long it keeps them', async () => {
      const old = aTrueRun({ number: 57, created: NOW - 395 * DAY })
      const world = aWorld(aCompany([old, ...since(60, DAY, 3000)]), { now: NOW })
      await runImport(world, ['acme/shop'], {})
      expect(hintOf(world)).toBe(`GitHub still has your runs since 31 October. ${ADVICE}`)
    })
  })
  test.each([
    ['a private one', SHOP, 'acme/shop', ` ${ADVICE}`],
    ['a public one, for which nobody can change it', API, 'acme/api', ''],
  ])('with several repositories it names the one with the shortest history: %s', async (_, short, name, advice) => {
    const young = { ...company, runs: company.runs.filter((r) => r.repository !== short || r.created > NOW - 20 * DAY) }
    const world = aWorld(young, { now: NOW, retentionDays: 40 })
    await runImport(world, ['acme/shop', 'acme/api'], {})
    expect(hintOf(world)?.replace(/1[0-4] December/, 'this day')).toBe(
      `GitHub still has the runs of ${name} since this day.${advice}`,
    )
  })
  test.each([
    ['a private repository: only the advice', true, ADVICE],
    ['a public one: nothing', false, undefined],
  ])('GitHub has deleted no run of %s', async (_, isPrivate, hint) => {
    const young = aCompany(steadyRuns(SHOP, NOW - 9 * DAY, NOW, DAY))
    const repositories = young.repositories.map((repository) => ({ ...repository, private: isPrivate }))
    const world = aWorld({ ...young, repositories }, { now: NOW })
    await runImport(world, ['acme/shop'], {})
    expect(hintOf(world)).toBe(hint)
  })
  test('nothing was deleted: the advice is there as soon as one of several repositories is private', async () => {
    const both = aCompany([SHOP, API].flatMap((repository) => steadyRuns(repository, NOW - 9 * DAY, NOW, DAY)))
    const repositories = both.repositories.map((repository) => ({ ...repository, private: repository.id === API }))
    const world = aWorld({ ...both, repositories }, { now: NOW })
    await runImport(world, ['acme/shop', 'acme/api'], {})
    expect(hintOf(world)).toBe(ADVICE)
  })
  test.each([
    ['one run: it says nothing about it', 2, ADVICE],
    ['two: it names the oldest one', 3, `GitHub still has your runs since 21 December. ${ADVICE}`],
  ])('at the beginning of a workflow is missing %s', async (_, first, hint) => {
    const team = aCompany(steadyRuns(SHOP, NOW - 9 * DAY, NOW, DAY))
    const runs = team.runs.map((run, i) => ({ ...run, number: first + i }))
    const world = aWorld({ ...team, runs }, { now: NOW })
    await runImport(world, ['acme/shop'], {})
    expect(hintOf(world)).toBe(hint)
  })
  test('one run, and later nothing new', async () => {
    const first = aWorld(aCompany([aTrueRun({ created: NOW - DAY })]), { now: NOW })
    await runImport(first, ['acme/shop'], {})
    expect(first.printed.out).toBe(
      'acme/shop: 1 run since 29 December, all of them to be read\n' +
        '1 request, one for every run that GitHub did not skip: less than a minute. Ctrl+C stops at any time, and the ' +
        'same command then goes on from there.\n' +
        `Saved 1 run with 1 job in\n  ${first.archive}\n` +
        `Wrote runnerlab.yml into this folder. Next: runnerlab report\n${ADVICE}\n`,
    )
    const second = aWorld(aCompany([aTrueRun({ created: NOW - DAY })]), { now: NOW + 60_000, like: first })
    await runImport(second, ['acme/shop'], {})
    expect(second.printed.out).toBe(`acme/shop: 1 run since 29 December, all saved already\n${ADVICE}\n`)
  })
  test('a new repository is not the one with the shortest history', async () => {
    const old = steadyRuns(SHOP, NOW - 99 * DAY, NOW, DAY)
    const both = aCompany([...old, ...steadyRuns(API, NOW - 9 * DAY, NOW, DAY)])
    const world = aWorld(both, { now: NOW, retentionDays: 40 })
    await runImport(world, ['acme/shop', 'acme/api'], {})
    expect(hintOf(world)).toBe(`GitHub still has the runs of acme/shop since 21 November. ${ADVICE}`)
  })
  test('a repository with few runs says little about it, because perhaps nobody worked there before', async () => {
    // GitHub has deleted runs of both, but only the first one had some every day
    const busy = steadyRuns(SHOP, NOW - 99 * DAY, NOW, DAY)
    const quiet = steadyRuns(API, NOW - 10 * DAY, NOW, 4 * DAY).map((run) => ({ ...run, number: run.number + 56 }))
    const hintFor = async (...names: string[]) => {
      const world = aWorld(aCompany([...busy, ...quiet]), { now: NOW, retentionDays: 40 })
      await runImport(world, names, {})
      return hintOf(world)
    }
    expect(await hintFor('acme/shop', 'acme/api')).toBe(
      `GitHub still has the runs of acme/shop since 21 November. ${ADVICE}`,
    )
    // without another one it is all that is known
    expect(await hintFor('acme/api')).toBe(`GitHub still has your runs since 20 December. ${ADVICE}`)
  })
  test('whether it has few runs is counted since its oldest one', async () => {
    // one a day for 300 days, and 45 in 200 days
    const runs = [
      ...steadyRuns(SHOP, NOW - 300 * DAY, NOW, DAY),
      ...steadyRuns(API, NOW - 200 * DAY, NOW, (200 * DAY) / 45),
    ].map((run) => ({ ...run, number: run.number + 56 }))
    const world = aWorld(aCompany(runs), { now: NOW })
    await runImport(world, ['acme/shop', 'acme/api'], {})
    expect(hintOf(world)).toBe(`GitHub still has the runs of acme/shop since 5 March. ${ADVICE}`)
  })
  describe('how long GitHub keeps the runs is only a hint', () => {
    const atTheHint = (then: () => Response | Error) => (request: Request) =>
      request.url.pathname.endsWith('/actions/runs') && !request.url.searchParams.has('created') ? then() : undefined
    test('without an answer it is left out, and the import has succeeded', async () => {
      const world = aWorld(company, { now: NOW, fault: atTheHint(() => new Response('', { status: 502 })) })
      expect(await runImport(world, ['acme/shop'], {})).toBe(EXIT.done)
      expect(world.printed.out).not.toContain('GitHub still has')
      expect(world.printed.err).toBe('')
    })
    test('the same with Ctrl+C', async () => {
      const world: TestWorld = aWorld(company, {
        now: NOW,
        fault: atTheHint(() => {
          world.stop()
          return new Error('aborted')
        }),
      })
      expect(await runImport(world, ['acme/shop'], {})).toBe(EXIT.done)
      expect(world.printed.err).toBe('')
    })
  })
  test('a repository that has another name today', async () => {
    const world = aWorld(company, { now: NOW })
    await runImport(world, ['ACME/API', 'acme/store'], {})
    // capital letters make no other name
    expect(world.printed.out.match(/.* is called .*/g)).toEqual([
      'acme/store is called acme/shop today. Use this name in the command and in runnerlab.yml, because the old one ' +
        'only works until another repository gets it.',
    ])
    expect(world.printed.out).toMatch(/^acme\/store is called/)
  })
  describe('a repository gets a new name, and another repository gets its old one', () => {
    const runs = [
      ...steadyRuns(SHOP, NOW - 9 * DAY, NOW + 9 * DAY, DAY),
      ...steadyRuns(99, NOW - 2 * DAY, NOW + 9 * DAY, DAY),
    ]
    /** Their names today. GitHub also finds them under their first ones, as long as no other one is called like that. */
    const called = (shop: string, next: string): Company => ({
      ...aCompany(runs),
      repositories: [
        { id: SHOP, name: shop, before: ['acme/shop'], private: true, requiredChecks: [] },
        { id: 99, name: next, before: ['acme/shop-next'], private: true, requiredChecks: [] },
      ],
    })
    const [old, swapped] = [called('acme/shop', 'acme/shop-next'), called('acme/shop-old', 'acme/Shop')]
    const first = async () => {
      const world = aWorld(old, { now: NOW })
      await runImport(world, ['acme/shop'], {})
      return world
    }
    const importOf = async (team: Company, day: number, names: string[], like: TestWorld) => {
      const world = aWorld(team, { now: NOW + day * DAY, like })
      return [await runImport(world, names, {}), world.printed.err]
    }
    const replaced = (name: string, id: number) =>
      `${name} is another repository than before. The one that had this name (id ${id}) is not imported by this command ` +
      'any more. If it still exists, add its new name to the command.\n'
    const savedIn = (world: TestWorld) =>
      Object.fromEntries([...contentOf(world.archive)].map(([id, { runs: all }]) => [id, all.length]))
    test('until then every import says how it is called today, also if it is the only one', async () => {
      const world = await first()
      for (const day of [1, 2]) {
        const next = aWorld(called('acme/shop-old', 'acme/shop-next'), { now: NOW + day * DAY, like: world })
        expect(await runImport(next, ['acme/shop'], {})).toBe(EXIT.done)
        expect(next.printed.out).toMatch(/^acme\/shop is called acme\/shop-old today\. Use this name in the command/)
      }
    })
    test('the import says once that the same command is now about another one, and that is a failure', async () => {
      const world = await first()
      expect(await importOf(swapped, 2, ['acme/shop'], world)).toEqual([EXIT.failed, replaced('acme/Shop', SHOP)])
      expect(savedIn(world)).toEqual({ [SHOP]: 9, 99: 4 })
      expect(await importOf(swapped, 3, ['acme/shop'], world)).toEqual([EXIT.done, ''])
    })
    test('also if it was imported under its new name in between', async () => {
      const world = await first()
      const between = called('acme/shop-old', 'acme/shop-next')
      expect(await importOf(between, 1, ['acme/shop'], world)).toEqual([EXIT.done, ''])
      expect(await importOf(swapped, 2, ['acme/shop'], world)).toEqual([EXIT.failed, replaced('acme/Shop', SHOP)])
    })
    test('also if the other one was imported before, under the name that it had then', async () => {
      const [world, names] = [await first(), ['acme/shop', 'acme/shop-next']]
      expect(await importOf(old, 1, names, world)).toEqual([EXIT.done, ''])
      expect(await importOf(swapped, 2, names, world)).toEqual([EXIT.failed, replaced('acme/Shop', SHOP)])
      expect(await importOf(swapped, 3, names, world)).toEqual([EXIT.done, ''])
    })
    test('and once more if it gets its name back', async () => {
      const world = await first()
      await importOf(swapped, 2, ['acme/shop'], world)
      expect(await importOf(old, 3, ['acme/shop'], world)).toEqual([EXIT.failed, replaced('acme/shop', 99)])
      expect(await importOf(old, 4, ['acme/shop'], world)).toEqual([EXIT.done, ''])
    })
    test('with both names nothing is lost, so it says nothing', async () => {
      const world = await first()
      expect(await importOf(swapped, 2, ['acme/shop', 'acme/shop-old'], world)).toEqual([EXIT.done, ''])
      expect(savedIn(world)).toEqual({ [SHOP]: 11, 99: 4 })
    })
  })
  test('capital letters in the names at GitHub, in the settings and in the command make no difference', async () => {
    const team = aCompany([aTrueRun({ created: NOW - DAY, repository: 44 })], [{ id: 44, name: 'Acme/Web' }])
    const world = aWorld(team, { now: NOW })
    const settings = 'version: 1\nrepositories:\n  - name: acme/WEB\n'
    writeFileSync(path.join(world.folder, 'runnerlab.yml'), settings)
    expect(await runImport(world, ['acme/web'], {})).toBe(EXIT.done)
    expect(world.printed.out).toMatch(/^Acme\/Web: 1 run since /)
    expect(world.printed.out).not.toContain('does not have')
  })
  test('no line is overwritten if nobody watches', async () => {
    const world = aWorld(company, { now: NOW })
    await runImport(world, ['acme/shop'], {})
    for (const mark of ['\r', '\u001B']) expect(world.printed.err).not.toContain(mark)
    const watched = aWorld(company, { now: NOW, answers: [], columns: 60 })
    await runImport(watched, ['acme/shop'], {})
    const lines = watched.printed.err.split(/\r|\n/)
    expect(lines.length).toBeGreaterThan(20)
    for (const line of lines) expect(line.replaceAll('\u001B[K', '').length).toBeLessThan(60)
    const all = company.runs.filter((run) => run.repository === SHOP && run.created <= NOW).length
    expect(watched.printed.err).toContain(`Reading the list of runs of acme/shop: ${all}`)
  })
  test('a list that is read in parts is counted like in the line below it', async () => {
    const many = aCompany(steadyRuns(SHOP, NOW - 1200 * HOUR, NOW, HOUR))
    const world = aWorld(many, { now: NOW, answers: [] })
    await runImport(world, ['acme/shop'], {})
    const counted = world.printed.err.match(/(?<=Reading the list of runs of acme\/shop: )[\d,]+/g) ?? []
    expect([counted[0], counted.at(-1)]).toEqual(['100', '1,200'])
    expect(world.printed.out).toMatch(/^acme\/shop: 1,200 runs since /)
  })
  test('while jobs are fetched it shows the day, how many runs are done, and how long the rest takes', async () => {
    const world = aWorld(aCompany(steadyRuns(SHOP, NOW - 4 * DAY, NOW, DAY)), { now: NOW, answers: [] })
    await runImport(world, ['acme/shop'], {})
    const lines = world.printed.err.split('\r\u001B[K')
    expect(lines.filter((line) => line.startsWith('acme/shop, '))).toEqual(
      ['29 December', '28 December', '27 December', '26 December'].map(
        (day, i) => `acme/shop, ${day}: ${i} of 4 runs, less than a minute left`,
      ),
    )
  })
  test('a run that was skipped needs no request, so it is saved, but not counted in these lines', async () => {
    const created = NOW - 2 * DAY
    const attempts = [{ started: created, jobs: [aTrueJob({ ready: created, conclusion: 'skipped' })] }]
    const team = aCompany([aTrueRun({ created, attempts }), aTrueRun({ id: 2, number: 2, created: NOW - 3 * DAY })])
    const world = aWorld(team, { now: NOW, answers: [] })
    await runImport(world, ['acme/shop'], {})
    expect(world.printed.err.match(/\d of \d runs/g)).toEqual(['0 of 1 runs', '0 of 1 runs'])
    expect(world.printed.out).toContain('\nSaved 2 runs with 1 job in\n')
  })
  test('without a terminal it says every ten minutes how far it is, and nothing on the error output', async () => {
    const world = aWorld(company, { now: NOW, perRequest: 10_000 })
    const times = [NOW]
    const out = (text: string) => {
      if (/^acme\/shop, .* left\n$/.test(text)) times.push(world.clock.now)
      world.out(text)
    }
    expect(await runImport({ ...world, out }, ['acme/shop'], {})).toBe(EXIT.done)
    // cron sends a mail about every line of the error output
    expect(world.printed.err).toBe('')
    expect(times.length).toBeGreaterThan(4)
    for (const [i, time] of times.slice(1).entries()) expect(time - (times[i] ?? 0)).toBeGreaterThanOrEqual(600_000)
  })
  test('the newest days come first, so a report is soon possible', async () => {
    const world = aWorld(company, { now: NOW })
    await runImport(world, ['acme/shop', 'acme/api'], {})
    const created = new Map(company.runs.map((run) => [String(run.id), run.created]))
    const ages = world.requests.filter(isAboutJobs).map(({ url }) => {
      const id = /runs\/(\d+)\/jobs/.exec(url.pathname)?.[1] ?? ''
      return Math.floor(NOW / DAY) - Math.floor((created.get(id) ?? 0) / DAY)
    })
    const order = [...new Set(ages)]
    expect(order.slice(0, 35)).toEqual(Array.from({ length: 35 }, (_, i) => i))
    expect(order.slice(35)).toEqual(order.slice(35).toSorted((a, b) => b - a))
  })
})

test('while GitHub does not answer, a terminal shows when the next try is', async () => {
  let faults = 0
  const world = aWorld(company, {
    now: NOW,
    answers: [],
    fault: () => (faults++ < 3 ? new Response('', { status: 502 }) : undefined),
  })
  await runImport(world, ['acme/shop'], {})
  expect(world.printed.err.match(/next try is in \d+ s/g)).toEqual([1, 2, 4].map((s) => `next try is in ${s} s`))
})

test.each([
  ['asks for a pause', { 'retry-after': '120' }, 'GitHub asks for a pause. It goes on at 15:02.'],
  [
    'allows no more requests in this hour',
    { 'x-ratelimit-limit': '5000', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': `${NOW / 1000 + 1800}` },
    "Runner Lab's requests for this hour are used up. It goes on at 15:30.",
  ],
])('while GitHub %s, a terminal shows when it goes on', async (_, headers, line) => {
  let answers = 0
  const world = aWorld(company, {
    now: NOW,
    answers: [],
    fault: () => (answers++ === 0 ? new Response('{}', { status: 403, headers }) : undefined),
  })
  expect(await runImport(world, ['acme/api'], {})).toBe(EXIT.done)
  expect(world.printed.err).toContain(line)
})

describe('an owner without a repository', () => {
  test('lists the repositories and asks', async () => {
    const world = aWorld(company, { now: NOW, answers: ['5', '2 shop'] })
    expect(await runImport(world, ['acme'], {})).toBe(EXIT.done)
    expect(world.printed.err).toMatch(/1 {2}acme\/shop.*\n *2 {2}acme\/api/)
    expect(world.asked).toHaveLength(2)
    expect(world.printed.err).toContain('There is no number 5.')
    expect([...contentOf(world.archive).keys()]).toEqual([SHOP, API])
  })
  test('Enter takes all of them', async () => {
    const world = aWorld(company, { now: NOW, answers: [''] })
    await runImport(world, ['acme'], {})
    expect([...contentOf(world.archive).keys()]).toEqual([SHOP, API])
  })
  test('archived ones are not offered', async () => {
    const [shop, api] = company.repositories
    if (!shop || !api) throw new Error('no repositories')
    const world = aWorld({ ...company, repositories: [{ ...shop, archived: true }, api] }, { now: NOW, answers: [''] })
    await runImport(world, ['acme'], {})
    expect(world.printed.err).not.toContain('acme/shop')
    expect([...contentOf(world.archive).keys()]).toEqual([API])
  })
  test('more than one page of them', async () => {
    const others = Array.from({ length: 101 }, (_, i) => ({ id: 1000 + i, name: `acme/r${i}` }))
    const world = aWorld(aCompany([], others), { now: NOW, answers: ['103'] })
    expect(await runImport(world, ['acme'], {})).toBe(EXIT.done)
    expect(world.asked).toHaveLength(1)
    expect(world.printed.out).toMatch(/^acme\/r100: no runs in this time/)
  })
})

describe('runnerlab.yml', () => {
  const settingsOf = (world: TestWorld) => readFileSync(path.join(world.folder, 'runnerlab.yml'), 'utf8')

  test('the first import writes it, later ones never change it', async () => {
    const world = aWorld(company, { now: NOW })
    await runImport(world, ['acme/shop'], {})
    const text = settingsOf(world)
    expect(text).toContain('timeZone: Europe/Berlin')
    expect(text).toMatch(/name: acme\/shop\n {4}doneWhen: \[build\] #/)
    expect(text).toMatch(/labels: \[deploy, linux, self-hosted, x64\]/)
    expect(text).toMatch(/\[linux, self-hosted, x64\]: [\d,]+ jobs on 12 runner names/)
    expect(text).toMatch(/runnerNames: # \{ci-1: \[ci-1-\*\], ci-2: \[ci-2-\*\], ci-3: \[ci-3-\*\]\} #/)
    expect(text).toMatch(/selfHostedOnly: # \[deploy\] #/)
    expect(text).not.toContain('ubuntu-latest')
    expect(world.printed.out).toContain('runnerlab report')

    const second = aWorld(company, { now: NOW, like: world })
    await runImport(second, ['acme/api'], {})
    expect(settingsOf(second)).toBe(text)
    expect(second.printed.out).toMatch(/runnerlab\.yml.*acme\/api/)
  })
  test('without required checks the jobs of nearly every push are guessed', async () => {
    const world = aWorld(company, { now: NOW })
    await runImport(world, ['acme/api'], {})
    expect(settingsOf(world)).toMatch(/name: acme\/api\n {4}doneWhen: # \[build, lint, test\] #/)
  })
  test('a file with a mistake does not stop an import', async () => {
    const world = aWorld(company, { now: NOW })
    writeFileSync(path.join(world.folder, 'runnerlab.yml'), 'version: 1\ntarget: 3\n')
    expect(await runImport(world, ['acme/api'], {})).toBe(EXIT.done)
    expect(world.printed.err).toMatch(/runnerlab\.yml.*line 2.*"target"/s)
  })
  test.each([{ from: '2026-12-01' }, { to: '2026-12-01' }])(
    'but it stops one with %j, because the time zone of these days is in the file',
    async (options) => {
      const world = aWorld(company, { now: NOW })
      writeFileSync(path.join(world.folder, 'runnerlab.yml'), 'version: 1\ntarget: 3\n')
      await expect(runImport(world, ['acme/api'], options)).rejects.toThrow(/line 2.*"target"/)
      expect(world.requests).toEqual([])
    },
  )
  test('a repository that stands there under an older name is not missing', async () => {
    const [shop] = company.repositories
    if (!shop) throw new Error('no repositories')
    const before = { ...company, repositories: [{ ...shop, name: 'acme/store', before: [] }] }
    const first = aWorld(before, { now: NOW })
    await runImport(first, ['acme/store'], {})
    expect(settingsOf(first)).toContain('name: acme/store')
    const second = aWorld(company, { now: NOW + DAY, like: first })
    await runImport(second, ['acme/shop'], {})
    expect(second.printed.out).not.toContain('does not have')
  })
  test('repositories in the file that nobody imports any more are named', async () => {
    const repositories = company.repositories.map((one) => (one.id === API ? { ...one, name: 'Acme/Api' } : one))
    const importOf = async (days: number, name: string, like?: TestWorld) => {
      const world = aWorld({ ...company, repositories }, { now: NOW + days * DAY, ...(like && { like }) })
      const names = ['acme/shop', 'acme/API', 'acme/web']
      const settings = `version: 1\nrepositories:\n${names.map((one) => `  - name: ${one}\n`).join('')}`
      writeFileSync(path.join(world.folder, 'runnerlab.yml'), settings)
      expect(await runImport(world, [name], {})).toBe(EXIT.done)
      return world
    }
    const first = await importOf(0, 'acme/api')
    expect(first.printed.err).toBe(
      'acme/shop and acme/web are in runnerlab.yml, but were not imported in the last 30 days. Add them to this ' +
        'command, because GitHub deletes old runs. If they no longer exist, take them out of runnerlab.yml.\n',
    )
    const web =
      'acme/web is in runnerlab.yml, but was not imported in the last 30 days. Add it to this command, because GitHub ' +
      'deletes old runs. If it no longer exists, take it out of runnerlab.yml.\n'
    for (const days of [1, 29]) expect((await importOf(days, 'acme/shop', first)).printed.err).toBe(web)
    expect((await importOf(31, 'acme/shop', first)).printed.err).toMatch(
      /^acme\/API and acme\/web are in runnerlab\.yml, /,
    )
    // the last import tells it, not the first one
    await importOf(32, 'acme/api', first)
    expect((await importOf(33, 'acme/shop', first)).printed.err).toBe(web)
  })
  test.each([41, 99])('of two repositories with one name the last import counts (the first one: %d)', async (id) => {
    const [shop, api] = company.repositories
    if (!shop || !api) throw new Error('no repositories')
    const older = { ...api, id, name: 'acme/api', before: [] }
    const newer = { ...api, before: [] }
    const importOf = async (days: number, name: string, second: typeof api, like?: TestWorld) => {
      const team = { ...company, repositories: [shop, second] }
      const world = aWorld(team, { now: NOW + days * DAY, ...(like && { like }) })
      const settings = 'version: 1\nrepositories:\n  - name: acme/shop\n  - name: acme/api\n'
      writeFileSync(path.join(world.folder, 'runnerlab.yml'), settings)
      await runImport(world, [name], {})
      return world
    }
    const first = await importOf(0, 'acme/api', older)
    await importOf(20, 'acme/api', newer, first)
    expect((await importOf(40, 'acme/shop', newer, first)).printed.err).toBe('')
    expect((await importOf(51, 'acme/shop', newer, first)).printed.err).toMatch(/^acme\/api is in runnerlab\.yml, /)
  })
  describe('but not if the file has an older name', () => {
    const [shop] = company.repositories
    if (!shop) throw new Error('no repositories')
    const settings = 'version: 1\nrepositories:\n  - name: acme/store\n  - name: acme/api\n'
    const importOf = async (days: number, name: string, like?: TestWorld) => {
      // it gets its new name after the first day
      const store = { ...shop, name: 'acme/store', before: [] }
      const repositories = company.repositories.map((one) => (one.id === SHOP && days === 0 ? store : one))
      const world = aWorld({ ...company, repositories }, { now: NOW + days * DAY, ...(like && { like }) })
      writeFileSync(path.join(world.folder, 'runnerlab.yml'), settings)
      expect(await runImport(world, [name], {})).toBe(EXIT.done)
      return world
    }
    test('and another command imports the repository', async () => {
      const first = await importOf(0, 'acme/store')
      await importOf(20, 'acme/api', first)
      for (const days of [20, 31]) expect((await importOf(days, 'acme/store', first)).printed.err).toBe('')
      expect((await importOf(32, 'acme/api', first)).printed.err).toBe('')
    })
    test('and this command too, although no import has ever seen it: then the name has to be changed', async () => {
      const world = aWorld(company, { now: NOW })
      writeFileSync(path.join(world.folder, 'runnerlab.yml'), settings)
      expect(await runImport(world, ['ACME/store', 'acme/api'], {})).toBe(EXIT.done)
      expect(world.printed.err).toBe('')
      expect(world.printed.out).toContain(
        '\nacme/store in runnerlab.yml is called acme/shop today. Change the name there, because a report does not ' +
          'find this repository under the old one.\n',
      )
      // with a second entry the old one would stay, and the next import would ask for it
      expect(world.printed.out).not.toContain('Add under repositories')
    })
    test('but the name that it has today is there too: then the old one has to go', async () => {
      const world = aWorld({ ...company, repositories: [{ ...shop, name: 'Acme/Shop' }] }, { now: NOW })
      const both = 'version: 1\nrepositories:\n  - name: acme/Store\n  - name: acme/shop\n'
      writeFileSync(path.join(world.folder, 'runnerlab.yml'), both)
      expect(await runImport(world, ['acme/store'], {})).toBe(EXIT.done)
      expect(world.printed.err).toBe('')
      expect(world.printed.out).toContain(
        '\nacme/Store in runnerlab.yml is called Acme/Shop today, and that is there too. Take acme/Store out.\n',
      )
      expect(world.printed.out).not.toContain('Add under repositories')
    })
    test('and an import has saved it under this name: a report finds it, so nothing has to be done at once', async () => {
      const first = await importOf(0, 'acme/store')
      const { out } = (await importOf(1, 'acme/store', first)).printed
      expect(out).toMatch(/^acme\/store is called acme\/shop today\. /)
      expect(out).not.toMatch(/Change the name|Add under|Take acme/)
    })
  })
  test('but not one that this import leaves out, because of it there is a message already', async () => {
    const world = aWorld(company, { now: NOW })
    const settings = 'version: 1\nrepositories:\n  - name: acme/shop\n  - name: acme/web\n'
    writeFileSync(path.join(world.folder, 'runnerlab.yml'), settings)
    expect(await runImport(world, ['acme/shop', 'acme/web'], {})).toBe(EXIT.failed)
    expect(world.printed.err).not.toContain('is in runnerlab.yml')
  })
  test('also if the command has an older name of it than the file', async () => {
    const fault = ({ url }: Request) =>
      url.pathname === '/repos/acme/shop/actions/runs' ? new Response('', { status: 403 }) : undefined
    const world = aWorld(company, { now: NOW, fault })
    const settings = 'version: 1\nrepositories:\n  - name: acme/shop\n  - name: acme/api\n'
    writeFileSync(path.join(world.folder, 'runnerlab.yml'), settings)
    expect(await runImport(world, ['acme/store', 'acme/api'], {})).toBe(EXIT.failed)
    expect(world.printed.err).toContain('acme/shop is left out.')
    expect(world.printed.err).not.toContain('is in runnerlab.yml')
  })
  test('it is not written if nothing was saved', async () => {
    const world = aWorld(company, { now: NOW, fault: () => new Response('', { status: 500 }) })
    await expect(runImport(world, ['acme/shop'], {})).rejects.toThrow()
    expect(existsSync(path.join(world.folder, 'runnerlab.yml'))).toBe(false)
  })
})
