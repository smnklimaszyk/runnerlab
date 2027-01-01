import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { writeFile } from '../src/archive/files.ts'
import { calendar } from '../src/cli/calendar.ts'
import { main } from '../src/cli/main.ts'
import { EXIT } from '../src/cli/problems.ts'
import type { Result, StoredRow } from '../src/core/contract.ts'
import { API, company, NOW, SHOP } from './truth.ts'
import { aWorld, type TestOptions, type TestWorld } from './world.ts'

const DAY = 86_400_000

// One import of both repositories, of which every test gets a copy.
let root = ''
const base = () => ({ folder: path.join(root, 'work'), archive: path.join(root, 'archive') })
beforeAll(async () => {
  root = mkdtempSync(path.join(tmpdir(), 'runnerlab-report-'))
  mkdirSync(base().folder)
  await main(aWorld(company, { now: NOW, like: base(), args: ['import', 'acme/shop', 'acme/api'] }))
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

function copyOf({ folder, archive }: Pick<TestWorld, 'folder' | 'archive'>) {
  const copy = aWorld(company, { now: NOW })
  cpSync(folder, copy.folder, { recursive: true })
  cpSync(archive, copy.archive, { recursive: true })
  return copy
}

/** A command in a copy of the folder and the archive, or in those of an earlier command. */
async function run(command: string, options: Partial<TestOptions> & { settings?: string } = {}) {
  const { settings, like = copyOf(base()), ...rest } = options
  const world = aWorld(company, { now: NOW, ...rest, like, args: command.split(' ') })
  if (settings !== undefined) writeFileSync(path.join(world.folder, 'runnerlab.yml'), settings)
  const exit = await main(world)
  return { ...world.printed, exit, world, asked: world.asked }
}
const settingsOf = ({ folder }: Pick<TestWorld, 'folder'>) => readFileSync(path.join(folder, 'runnerlab.yml'), 'utf8')
const resultOf = (out: string) => JSON.parse(out) as Result
const FULL = `version: 1
timeZone: Europe/Berlin
repositories:
  - name: acme/shop
    doneWhen: [build, lint]
  - name: acme/api
    doneWhen: [test]
pools:
  - name: own
    labels: [linux, self-hosted, x64]
  - name: deploy
    labels: [deploy, linux, self-hosted, x64]
`

describe('report --json', () => {
  test('prints nothing but JSON and asks nothing, also in a terminal', async () => {
    const { out, err, exit, asked } = await run('report --json', { answers: [] })
    expect(exit).toBe(EXIT.done)
    expect(asked).toEqual([])
    expect(err).toBe('')
    const result = resultOf(out)
    expect(result.runnerlab).toEqual({ version: '0.1.0', date: '2026-12-31' })
    expect(result.period.days).toHaveLength(20)
    expect(result.period.days.at(-1)).toBe('2026-12-29')
    expect(result.repositories.map(({ name }) => name)).toEqual(['acme/shop', 'acme/api'])
    expect(result.repositories[1]?.badDayMinutes).toEqual({ missing: 'doneWhen is missing' })
  })
  test('the same jobs, minutes and pull requests as really happened', async () => {
    const result = resultOf((await run('report --json', { settings: FULL })).out)
    const days = calendar(NOW - 60 * DAY, NOW, 'Europe/Berlin').filter(({ date }) => result.period.days.includes(date))
    const inPeriod = (time: number) => days.some(({ start, end }) => time >= start && time < end)
    const jobs = company.runs.flatMap(({ attempts }) =>
      attempts.flatMap(({ started, jobs: all }) =>
        // a copy in a partial re-run has a start before its attempt
        all.filter((job) => job.conclusion !== 'skipped' && !(job.start !== null && job.start < started)),
      ),
    )
    const ran = jobs.filter((job) => job.end > job.ready && inPeriod(job.ready))
    const sum = (part: (pool: Result['pools'][0]) => number) => result.pools.reduce((all, pool) => all + part(pool), 0)
    expect(sum((pool) => pool.jobs)).toBe(ran.length)
    const minutes = ran.reduce((all, job) => all + (job.start === null ? 0 : job.end - job.start), 0) / 60_000
    expect(Math.abs(sum((pool) => pool.runMinutes) - minutes)).toBeLessThanOrEqual(result.pools.length)
    const commits = new Set(
      company.runs
        .filter((one) => one.repository === SHOP && one.event === 'pull_request' && inPeriod(one.created))
        .map(({ sha }) => sha),
    )
    expect(result.repositories[0]?.pushes.all).toBe(commits.size)
  })
  test('is JSON with two spaces', async () => {
    const { out } = await run('report --json --from 2026-12-28')
    expect(out).toBe(`${JSON.stringify(resultOf(out), null, 2)}\n`)
  })
  test('--from and --to', async () => {
    const { out } = await run('report --json --from 2026-12-07 --to 2026-12-09')
    const { period, tests } = resultOf(out)
    expect(period).toMatchObject({ days: ['2026-12-07', '2026-12-08', '2026-12-09'], left: [] })
    expect(tests[0]).toMatchObject({ name: 'history complete', passed: true, deletedRuns: 0 })
  })
  test('--from before the oldest saved run adds no days', async () => {
    const { period } = resultOf((await run('report --json --from 2025-01-01')).out)
    // the history begins on Saturday, 31 October
    expect(period.saved).toEqual({ from: '2026-10-31', to: '2026-12-29' })
    expect(period.days).toHaveLength(42)
    expect(period.days[0]).toBe('2026-11-02')
    const { out } = await run('report --from 2025-01-01', { settings: FULL })
    expect(out.replaceAll(/\s+/g, ' ')).toContain('The saved history goes from 31 October to 29 December.')
  })
  test('a day that ends just now is over', async () => {
    const midnight = Date.parse('2026-12-31T00:00:00+01:00')
    const left = ['not read'].map((why) => ({ day: '2026-12-30', why, repositories: ['acme/shop', 'acme/api'] }))
    expect(resultOf((await run('report --json', { now: midnight })).out).period.left).toEqual(left)
    expect(resultOf((await run('report --json', { now: midnight - 1 })).out).period.left).toEqual([])
  })
  test('days after the last import are named, up to yesterday or --to', async () => {
    // Monday, 4 January 2027
    const now = NOW + 5 * DAY
    const { period, tests } = resultOf((await run('report --json', { now })).out)
    expect(period.days.at(-1)).toBe('2026-12-29')
    expect(period.left).toEqual(
      ['2026-12-30', '2026-12-31', '2027-01-01'].map((day) => ({
        day,
        why: 'not read',
        repositories: ['acme/shop', 'acme/api'],
      })),
    )
    expect(tests[0]).toMatchObject({ name: 'history complete', passed: false })
    const until = resultOf((await run('report --json --to 2026-12-29', { now })).out)
    expect(until.period.left).toEqual([])
    expect(until.tests[0]).toMatchObject({ name: 'history complete', passed: true })
  })
})

describe('report', () => {
  test('in words, 80 columns wide', async () => {
    const { out, err, exit } = await run('report', { settings: FULL })
    expect(exit).toBe(EXIT.done)
    expect(err).toBe('')
    expect(out).toMatch(/^What was recorded on 20 working days, 2 to 29 December 2026\n/)
    expect(out).toMatch(/\nacme\/shop +\d+ min +\d+ min +\d+\nacme\/api +\d+ min +\d+ min +\d+\n/)
    expect(out).toMatch(/\nown \+ deploy +[\d,]+ +[\d,]+ +\d+ +[\d mins]+\n/)
    expect(out).toMatch(/\nGitHub standard +[\d,]+ +[\d,]+ +\d+ +[\d mins]+\n/)
    expect(out).toContain('Runner Lab 0.1.0 of 31 December 2026')
    for (const line of out.split('\n')) expect(line.length).toBeLessThanOrEqual(80)
    expect(out).not.toContain('day by day')
    expect((await run('report', { settings: FULL, answers: [], columns: 80 })).out).toBe(out)
    expect((await run('report', { settings: FULL, answers: [], columns: 79 })).out).not.toBe(out)
  })
  test('--all shows every table', async () => {
    const { out } = await run('report --all', { settings: FULL })
    expect(out).toMatch(/acme\/shop, day by day.*acme\/api, day by day.*Most jobs at once/s)
  })
  test('the first complete day is still to come', async () => {
    const early = NOW - 60 * DAY + 3_600_000
    const world = aWorld(company, { now: early, args: ['import', 'acme/shop'] })
    await main(world)
    const { out, exit } = await run('report', { now: early, like: world })
    expect(out).toMatch(/^No complete working day yet\n/)
    expect(exit).toBe(EXIT.done)
  })
})

describe('the questions', () => {
  test('one for every repository without doneWhen; Enter takes the guess; the answer is saved and not asked again', async () => {
    const first = await run('report', { answers: [''] })
    expect(first.exit).toBe(EXIT.done)
    expect(first.asked).toEqual(['    Answer: '])
    expect(first.err).toMatch(
      /Jobs that must be green before merging.* {2}acme\/api {3}\[build, lint, test\]\n.*Saved in runnerlab\.yml/s,
    )
    expect(settingsOf(first.world)).toMatch(/name: acme\/api\n {4}doneWhen: \[build, lint, test\]\n/)
    expect(first.out).toMatch(/\nacme\/api +\d+ min/)
    const second = await run('report', { answers: [], like: first.world })
    expect(second.asked).toEqual([])
    expect(second.out).toBe(first.out)
  })
  test('a question mark lists the names, a wrong name is asked again, capital letters do not matter', async () => {
    const { err, asked, world } = await run('report', { answers: ['?', 'test, e2e', 'Test, LINT'] })
    expect(asked).toHaveLength(3)
    expect(err).toMatch(/\n {2}.*__proto__, .*build, constructor.*\n {2}links, lint, .*test/s)
    expect(err).toContain('No job of acme/api is called "e2e".')
    expect(settingsOf(world)).toMatch(/name: acme\/api\n {4}doneWhen: \[test, lint\]\n/)
  })
  test('a hyphen leaves it open, also if there is a guess', async () => {
    const { err, asked, world, out } = await run('report', { answers: ['-'] })
    expect(asked).toHaveLength(1)
    expect(err.replaceAll(/\s+/g, ' ')).toBe(
      'Jobs that must be green before merging (Enter takes the guess in brackets: the jobs that ran in nearly every ' +
        'green pull request. Put commas between names. ? lists all names, - leaves it open) acme/api [build, lint, ' +
        'test] Not in the guess, because it ran less often: links. ',
    )
    expect(settingsOf(world)).toBe(settingsOf(base()))
    expect(out).toMatch(/\nacme\/api +- +- +-\n/)
  })
  /** The report of acme/api if it had only such runs. */
  const only = async (isThere: (run: (typeof company.runs)[0]) => boolean) => {
    const runs = company.runs.filter((one) => one.repository === API && isThere(one))
    expect(runs.length).toBeGreaterThan(0)
    const world = aWorld({ ...company, runs }, { now: NOW, args: ['import', 'acme/api'] })
    await main(world)
    const { asked, out } = await run('report', { like: world, answers: [''] })
    return { asked, out: out.replaceAll(/\s+/g, ' '), settings: settingsOf(world) }
  }
  test('without a guess Enter leaves it open', async () => {
    // only the merge queue ran, and guesses come from pull requests
    const { asked, settings } = await only(({ event }) => event !== 'pull_request' && event !== 'push')
    expect(asked).toEqual(['  acme/api   [unknown] '])
    expect(settings).toMatch(/doneWhen: #/)
  })
  test('nobody is asked about a repository without pull requests', async () => {
    const { asked, out } = await only(({ event }) => event === 'schedule')
    expect(asked).toEqual([])
    expect(out).toContain('ok acme/api had no pull request in this time, so it needs no required jobs.')
  })
  test('nobody is asked without a terminal', async () => {
    const { asked, out } = await run('report')
    expect(asked).toEqual([])
    expect(out).toMatch(/\nacme\/api +- +- +-\n/)
  })
  test('a name with a comma in its brackets is one name', async () => {
    const settings = 'version: 1\nrepositories:\n  - name: acme/shop\n'
    const { err, asked, world } = await run('report', { answers: ['?', 'Test (1, 2), LINT'], settings })
    expect(asked).toHaveLength(2)
    expect(err).toMatch(/\n {2}.*lint, .*test/)
    expect(err).not.toContain('(1, 2)')
    expect(settingsOf(world)).toBe(`${settings}    doneWhen: ["test (1, 2)", lint]\n`)
  })
  test('a file that cannot be changed safely stays as it is, and the lines for it are printed', async () => {
    const settings = 'version: 1\nrepositories:\n  - name: acme/api\n    doneWhen: null\n'
    const { exit, asked, err, out, world } = await run('report', { answers: [''], settings })
    expect(exit).toBe(EXIT.done)
    expect(asked).toHaveLength(1)
    expect(settingsOf(world)).toBe(settings)
    expect(err).toMatch(
      /could not be changed\. Write there, .*:\n {2}- name: acme\/api\n {4}doneWhen: \[build, lint, test\]\n/s,
    )
    expect(out).toMatch(/\nacme\/api +\d+ min/)
  })
  test('a file that is gone when the answer comes', async () => {
    const world = aWorld(company, { now: NOW, args: ['report'], like: copyOf(base()) })
    const ask = () => {
      rmSync(path.join(world.folder, 'runnerlab.yml'))
      return Promise.resolve('test')
    }
    expect(await main({ ...world, terminal: { columns: () => 80, ask } })).toBe(EXIT.done)
    expect(world.printed.err).toMatch(/could not be changed \(ENOENT.*\)\. Write there.*doneWhen: \[test\]\n/s)
    expect(world.printed.out).toMatch(/\nacme\/api +\d+ min/)
  })
})

describe('repositories', () => {
  test('one that was renamed is found by its old name', async () => {
    const { out, err } = await run('report --json', { settings: FULL.replace('acme/shop', 'acme/Store') })
    // the archive knows only the new name, because it was renamed before the first import
    expect(resultOf(out).withoutHistory).toEqual(['acme/Store'])
    expect(err).toContain('runnerlab import acme/Store')

    const before = {
      ...company,
      repositories: company.repositories.map((r) => (r.id === SHOP ? { ...r, name: 'acme/store', before: [] } : r)),
    }
    const world = aWorld(before, { now: NOW - DAY, args: ['import', 'acme/store', 'acme/api'] })
    await main(world)
    await main(aWorld(company, { now: NOW, args: ['import', 'acme/store', 'acme/api'], like: world }))
    const later = await run('report --json', { like: world })
    expect(later.err).toBe('')
    expect(resultOf(later.out).withoutHistory).toEqual([])
    expect(resultOf(later.out).repositories.map(({ name, pushes }) => [name, pushes.all > 0])).toEqual([
      ['acme/store', true],
      ['acme/api', true],
    ])

    const without = await run('report --json', {
      like: world,
      settings: 'version: 1\nrepositories: [name: acme/api]\n',
    })
    expect(without.err).toMatch(/^acme\/shop is saved, but not in runnerlab\.yml/)
  })
  test('of two with the same name the one that was imported last', async () => {
    const named = (names: Record<number, string>) => ({
      ...company,
      repositories: [
        ...company.repositories.map((r) => ({ ...r, name: names[r.id] ?? '', before: [] })),
        { id: 44, name: 'acme/web', before: [], private: true, requiredChecks: [] },
      ],
    })
    // a team renames Acme/Shop on 1 December and begins again with a new acme/shop
    const world = aWorld(named({ [SHOP]: 'Acme/Shop', [API]: 'acme/other' }), {
      now: NOW - 29 * DAY,
      args: ['import', 'acme/shop'],
    })
    await main(world)
    const later = named({ [SHOP]: 'acme/old', [API]: 'acme/shop' })
    await main(aWorld(later, { now: NOW, args: ['import', 'acme/shop'], like: world }))
    const { out, err } = await run('report --json', { like: world })
    const { period, repositories } = resultOf(out)
    expect(period.days.at(-1)).toBe('2026-12-29')
    const commits = new Set(
      company.runs
        .filter((one) => one.repository === API && one.event === 'pull_request')
        .filter(({ created }) => period.days.includes(new Date(created).toISOString().slice(0, 10)))
        .map(({ sha }) => sha),
    )
    // runnerlab.yml still has the name as it was written at the first import
    expect(repositories.map(({ name, pushes }) => [name, pushes.all])).toEqual([['Acme/Shop', commits.size]])
    const hint =
      'Another repository that was called Acme/Shop is saved too (id 42, last read on 1 December 2026). This report is ' +
      'about the one that was read last.\n'
    expect(err).toBe(hint)
    // also if it is one of several
    await main(aWorld(later, { now: NOW, args: ['import', 'acme/web'], like: world }))
    const both = 'version: 1\nrepositories:\n  - name: acme/web\n  - name: acme/shop\n'
    expect((await run('report --json', { like: world, settings: both })).err).toBe(hint)
    // neither is in the file, which refuses two entries with this name
    const neither = 'version: 1\nrepositories:\n  - name: acme/web\n'
    expect((await run('report --json', { like: world, settings: neither })).err).toBe(
      'Acme/Shop is saved, but not in runnerlab.yml. To see more, add under repositories if it is still imported:\n' +
        '  - name: Acme/Shop\n',
    )
    expect((await run('report --json', { like: world, settings: 'version: 1\n' })).err).toBe(
      'runnerlab.yml names no repositories. Add them under repositories:\n  - name: Acme/Shop\n  - name: acme/web\n',
    )
    // one that nobody has read for more than 30 days does not hide the other one
    const [copy, now] = [copyOf(world), NOW + 2 * DAY]
    await main(aWorld(later, { now, args: ['import', 'acme/shop', 'acme/web'], like: copy }))
    expect((await run('report --json', { like: copy, settings: neither, now })).err).toBe(
      'acme/shop is saved, but not in runnerlab.yml. To see more, add under repositories if it is still imported:\n' +
        '  - name: acme/shop\n',
    )

    // both have this name only in the past
    await main(
      aWorld(named({ [SHOP]: 'acme/old', [API]: 'acme/new' }), { now: NOW, args: ['import', 'acme/new'], like: world }),
    )
    writeFileSync(path.join(world.folder, 'runnerlab.yml'), 'version: 1\nrepositories:\n  - name: Acme/Shop\n')
    const past = resultOf((await run('report --json', { like: world })).out)
    expect(past.repositories.map(({ name, pushes }) => [name, pushes.all])).toEqual([['Acme/Shop', commits.size]])
  })
  test('the same one under its old and its new name counts once', async () => {
    const world = aWorld(company, { now: NOW - DAY, args: ['import', 'acme/shop'] })
    await main(world)
    const renamed = company.repositories.map((r) => (r.id === SHOP ? { ...r, name: 'acme/store' } : r))
    await main(aWorld({ ...company, repositories: renamed }, { now: NOW, args: ['import', 'acme/store'], like: world }))
    const settings = 'version: 1\nrepositories:\n  - name: acme/shop\n  - name: acme/store\n'
    const { out, err } = await run('report --json', { like: world, settings })
    const jobsOf = (text: string) => resultOf(text).pools.reduce((sum, pool) => sum + pool.jobs, 0)
    expect(err).toBe('acme/store in runnerlab.yml is the same repository as acme/shop.\n')
    expect(resultOf(out).repositories.map(({ name }) => name)).toEqual(['acme/shop'])
    const once = await run('report --json', { like: world, settings: settings.replace('  - name: acme/store\n', '') })
    expect(jobsOf(out)).toBe(jobsOf(once.out))
  })
  test('one without history is named with its command, the others are reported', async () => {
    const settings = FULL.replace('pools:', '  - name: acme/web\npools:')
    const { out, err, exit } = await run('report', { settings, answers: [] })
    expect(exit).toBe(EXIT.done)
    expect(out).toMatch(/\nacme\/shop +\d+ min/)
    expect(err).toContain(
      'No import has read a whole day of acme/web yet, so the report is without it.\nNext:\n  runnerlab import acme/web\n',
    )
  })
  test('only one without history: its command', async () => {
    const { out, err, exit } = await run('report', { settings: 'version: 1\nrepositories: [{ name: acme/web }]\n' })
    expect([out, exit]).toEqual(['', EXIT.failed])
    expect(err).toBe('No import has read a whole day of these repositories yet. Next:\n  runnerlab import acme/web\n')
  })
  test('without a repository in the settings: the lines that they need', async () => {
    const { out, err, exit } = await run('report', { settings: 'version: 1\n' })
    expect([out, exit]).toEqual(['', EXIT.usage])
    const needed = 'runnerlab.yml names no repositories. Add them under repositories:\n'
    expect(err).toBe(`${needed}  - name: acme/shop\n  - name: acme/api\n`)
    const nothing = await run('report', {
      like: aWorld(company, { now: NOW }),
      settings: 'version: 1\nrepositories:\n',
    })
    expect([nothing.err, nothing.exit]).toEqual([`${needed}  - name: owner/name\n`, EXIT.usage])
  })
  test('without any history there is no report', async () => {
    const world = aWorld(company, { now: NOW })
    writeFileSync(path.join(world.folder, 'runnerlab.yml'), FULL)
    const { out, err, exit } = await run('report', { like: world })
    expect([out, exit]).toEqual(['', EXIT.failed])
    expect(err).toMatch(/runnerlab import acme\/shop acme\/api\n/)
  })
  test('one that is saved but not in the settings is named', async () => {
    const settings = FULL.replace('  - name: acme/api\n    doneWhen: [test]\n', '')
    const { out, err } = await run('report', { settings })
    expect(out).not.toContain('acme/api')
    expect(err).toMatch(/acme\/api is saved, but not in runnerlab\.yml/)
  })
})

test('a required job whose name has a character that nobody sees', async () => {
  const [from, to] = ['build', '👷\u200D♂️ build']
  const renamed = {
    ...company,
    repositories: company.repositories.map((r) => (r.id === SHOP ? { ...r, requiredChecks: [to] } : r)),
    runs: company.runs.map((one) => ({
      ...one,
      attempts: one.attempts.map((attempt) => ({
        ...attempt,
        jobs: attempt.jobs.map((job) => (job.name === from && one.repository === SHOP ? { ...job, name: to } : job)),
      })),
    })),
  }
  const world = aWorld(renamed, { now: NOW, args: ['import', 'acme/shop', 'acme/api'] })
  await main(world)
  expect(settingsOf(world)).toContain('doneWhen: [👷♂️ build] #')
  const { out, err, asked } = await run('report', { like: world, answers: ['?', '-'] })
  expect(asked).toHaveLength(2)
  expect(out).toMatch(/\nacme\/shop +\d+ min/)
  // the question is about acme/api, so it does not list the jobs of acme/shop
  expect(err).toMatch(/ build, /)
  expect(err).not.toContain('👷')
})

describe('what a user should know', () => {
  test('without runnerlab.yml: the first command', async () => {
    const world = aWorld(company, { now: NOW })
    const { err, exit } = await run('report', { like: world })
    expect(exit).toBe(EXIT.usage)
    expect(err).toMatch(/no runnerlab\.yml in this folder.*The first import writes it.*runnerlab import owner\/name/s)
  })
  test('without runnerlab.yml, but with a history: it is in another folder', async () => {
    const world = copyOf(base())
    rmSync(path.join(world.folder, 'runnerlab.yml'))
    const { err, exit } = await run('report', { like: world })
    expect(exit).toBe(EXIT.usage)
    expect(err).toBe(
      'There is no runnerlab.yml in this folder. The first import writes it into the folder in which it runs, when the ' +
        'newest 35 days are saved. Go to that folder, or write it here:\n  runnerlab import acme/shop acme/api\n',
    )
  })
  test('without runnerlab.yml, because nothing ever ran: the same import again would not write it either', async () => {
    const world = aWorld({ ...company, runs: [] }, { now: NOW, args: ['import', 'acme/shop', 'acme/api'] })
    expect(await main(world)).toBe(EXIT.done)
    const { err, exit } = await run('report', { like: world })
    expect(exit).toBe(EXIT.usage)
    expect(err).toBe(
      'There is no runnerlab.yml in this folder, because no run of acme/shop or acme/api is saved yet. The next import ' +
        'that finds one writes it.\n',
    )
  })
  test('a mistake in runnerlab.yml with its line', async () => {
    const { err, exit } = await run('report', { settings: FULL.replace('version: 1', 'version: 1\ntarget: 3') })
    expect(exit).toBe(EXIT.usage)
    expect(err).toMatch(/^runnerlab\.yml, line 2: .*target/)
  })
  test('a damaged file is named and not used, and the days of its month need another import', async () => {
    const world = copyOf(base())
    const files = readdirSync(world.archive, { recursive: true, encoding: 'utf8' })
    const file = files.find((name) => /43.2026-12.*\.gz$/.test(name)) ?? ''
    writeFileSync(path.join(world.archive, file), 'broken')
    const { out, err, exit } = await run('report --json', { like: world })
    expect(exit).toBe(EXIT.done)
    expect(err).toContain(file)
    const { period } = resultOf(out)
    expect(period.days.at(-1)).toBe('2026-11-30')
    expect(new Set(period.left.map(({ why, repositories }) => `${why}: ${repositories.join()}`))).toEqual(
      new Set(['not read: acme/api']),
    )
    await main(aWorld(company, { now: NOW, like: world, args: ['import', 'acme/api'] }))
    expect(resultOf((await run('report --json', { like: world })).out).period.days.at(-1)).toBe('2026-12-29')
  })
  test('a row of a newer version is counted and not used', async () => {
    const world = copyOf(base())
    const { out } = await run('report --json', { like: world })
    const month = path.join(world.archive, 'v1', 'github', 'github.com', String(SHOP), '2026-12')
    const newer = [{ machine: { id: 1 } }] as unknown as StoredRow[]
    writeFile(month, newer, '9.0.0')
    expect(await run('report --json', { like: world })).toMatchObject({
      exit: EXIT.done,
      out,
      err: 'Rows of the archive that a newer version of Runner Lab wrote are not used: 1. Please update.\n',
    })
  })
  test('two repositories without history, and two that are saved but not in the settings', async () => {
    const settings = `version: 1\nrepositories:\n  - name: acme/web\n  - name: acme/app\n  - name: acme/shop\n`
    const { err } = await run('report --json', { settings })
    expect(err).toContain(
      'No import has read a whole day of acme/web and acme/app yet, so the report is without them. Next:\n',
    )
    expect(err).toContain('  runnerlab import acme/web acme/app\n')
    const world = copyOf(base())
    const third = { id: 44, name: 'acme/web', before: [], private: true, requiredChecks: [] }
    const team = { ...company, repositories: [...company.repositories, third] }
    await main(aWorld(team, { now: NOW, args: ['import', 'acme/web'], like: world }))
    const one = 'version: 1\nrepositories:\n  - name: acme/web\n'
    expect((await run('report --json', { like: world, settings: one })).err).toBe(
      'acme/shop and acme/api are saved, but not in runnerlab.yml. To see more, add under repositories if they are ' +
        'still imported:\n  - name: acme/shop\n  - name: acme/api\n',
    )
    // nothing ran in acme/web yet, so a report would show nothing of it
    expect((await run('report --json', { like: world, settings: FULL })).err).toBe('')
  })
  test('one that nobody imports any more is not to be added: with it no new day would count', async () => {
    const settings = 'version: 1\nrepositories:\n  - name: acme/shop\n'
    const errorsAfter = async (time: number) => {
      const world = copyOf(base())
      await main(aWorld(company, { now: NOW + time, args: ['import', 'acme/shop'], like: world }))
      return (await run('report --json', { like: world, settings, now: NOW + time })).err
    }
    const hint =
      'acme/api is saved, but not in runnerlab.yml. To see more, add under repositories if it is still imported:\n'
    expect(await errorsAfter(30 * DAY)).toContain(hint)
    expect(await errorsAfter(30 * DAY + 1000)).toBe('')
    // nobody has imported the other one since either
    expect((await run('report --json', { settings, now: NOW + 60 * DAY })).err).toContain(hint)
  })
  test('a repository of which no day was read completely has no name yet', async () => {
    const world = copyOf(base())
    const place = path.join(world.archive, 'v1/github/github.com')
    cpSync(path.join(place, '43'), path.join(place, '41'), { recursive: true })
    for (const file of readdirSync(path.join(place, '41'), { recursive: true, encoding: 'utf8' }))
      if (file.endsWith('.gz')) rmSync(path.join(place, '41', file))
    const { exit, err } = await run('report --json', {
      like: world,
      settings: 'version: 1\nrepositories: [{ name: acme/shop }]\n',
    })
    expect(exit).toBe(EXIT.done)
    expect(err).toMatch(/^acme\/api is saved, but not in runnerlab\.yml/)
  })
  test('an old version and an old import, to the moment', async () => {
    const released = Date.parse('2026-12-31')
    const at = async (now: number) => (await run('report --json', { now })).err
    expect(await at(released + 90 * DAY)).not.toContain('This version')
    expect(await at(released + 90 * DAY + 1)).toContain('This version')
    expect(await at(NOW + 30 * DAY)).toBe('')
    expect(await at(NOW + 30 * DAY + 1)).toContain('Import again')
  })
  test('an old version and an old import', async () => {
    const later = await run('report', { now: NOW + 91 * DAY })
    expect(later.err).toBe(
      'The saved history ends on 30 December 2026. Import again before GitHub deletes what is missing:\n' +
        '  runnerlab import acme/shop acme/api\n' +
        'This version of Runner Lab is from 31 December 2026. Look for a newer one:\n' +
        '  https://github.com/smnklimaszyk/runnerlab/releases\n',
    )
    expect((await run('report', { now: NOW + 20 * DAY })).err).toBe('')
  })
  test('the end of the saved history is not the day of the import', async () => {
    const world = aWorld(company, {
      now: NOW,
      args: ['import', 'acme/shop', '--from', '2026-11-02', '--to', '2026-11-20'],
    })
    await main(world)
    const { err } = await run('report', { like: world })
    expect(err).toMatch(/^The saved history ends on 20 November 2026\. Import again /)
  })
  test('one repository that the daily import forgets', async () => {
    const world = aWorld(company, { now: NOW - 41 * DAY, args: ['import', 'acme/shop', 'acme/api'] })
    await main(world)
    await main(aWorld(company, { now: NOW, args: ['import', 'acme/shop'], like: world }))
    const { out, err } = await run('report', { like: world })
    expect(out.replaceAll(/\s+/g, ' ')).toContain('not read to their end by an import (acme/api).')
    expect(err).toBe(
      'The saved history of acme/api ends on 19 November 2026. Import again before GitHub deletes what is missing:\n' +
        '  runnerlab import acme/api\n' +
        'If a repository no longer exists, take it out of runnerlab.yml: as long as it is there, no new day counts.\n',
    )
  })
})
