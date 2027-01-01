import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { runImport } from '../src/cli/import.ts'
import { EXIT } from '../src/cli/problems.ts'
import { GitHubProblem } from '../src/github/client.ts'
import { aCompany, steadyRuns, type TrueRun } from './github/company.ts'
import type { Request } from './github/server.ts'
import { API, isAboutJobs, NOW, savedOf, SHOP } from './truth.ts'
import { aWorld, contentOf, type TestOptions, type TestWorld } from './world.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const OLD = 44
const NAMES = ['acme/shop', 'acme/old-tool', 'acme/api']

/** Ten days with five runs a day in each of the three repositories. */
const company = aCompany(
  [SHOP, OLD, API].flatMap((repository) => steadyRuns(repository, NOW - 10 * DAY, NOW, 24 * 12 * MINUTE)),
  [{ id: OLD, name: 'acme/old-tool' }],
)
const world = (options: Partial<TestOptions> = {}) => aWorld(company, { now: NOW, ...options })
/** How many runs are saved with all their jobs. */
const numberSaved = (one: Pick<TestWorld, 'archive'>) =>
  [SHOP, OLD, API].map((id) => [...savedOf(one, id).runs.values()].filter(({ jobs }) => jobs === undefined).length)

const isAbout = (name: string, { url }: Request) => `${url.pathname}/`.startsWith(`/repos/${name}/`)
const status = (code: number, message = '') => Response.json({ message }, { status: code })
const LOOK =
  'or the token may not see it. Look at the name, at the repositories of the token, and whether the organisation has ' +
  'approved it: https://github.com/settings/personal-access-tokens'
const GONE = 'If it no longer exists, take it out of this command and of runnerlab.yml.'
const NOT_FOUND = `GitHub does not find acme/old-tool, ${LOOK}\n${GONE}`

describe('one repository with a problem does not stop the others', () => {
  test.each([
    ['deleted', () => status(404), NOT_FOUND],
    ['forbidden', () => status(403), 'GitHub does not let this token read acme/old-tool. It needs the permissions'],
    ['blocked', () => status(451, 'Repository access blocked'), 'GitHub answered with status 451: Repository access'],
    ['no answer', () => status(502), 'GitHub does not answer, or only with errors (status 502). Try again later.'],
  ])('%s', async (_, answer, message) => {
    let told = ''
    const one = world({
      fault: (request) => {
        if (isAboutJobs(request)) told ||= one.printed.err
        return isAbout('acme/old-tool', request) ? answer() : undefined
      },
    })
    expect(await runImport(one, NAMES, {})).toBe(EXIT.failed)
    expect(numberSaved(one)).toEqual([50, 0, 50])
    // at once, and at the end once more
    expect(told.startsWith(`acme/old-tool is left out. ${message}`)).toBe(true)
    expect(told.includes(GONE)).toBe(message === NOT_FOUND)
    expect(told.match(/is left out/g)).toHaveLength(1)
    expect(one.printed.err).toBe(`${told}Not imported to the end: acme/old-tool.\n`)
  })
  test('only its list cannot be read', async () => {
    const fault = (request: Request) =>
      isAbout('acme/old-tool', request) && request.url.pathname.endsWith('/runs') ? status(502) : undefined
    const one = world({ fault })
    expect(await runImport(one, NAMES, {})).toBe(EXIT.failed)
    expect(numberSaved(one)).toEqual([50, 0, 50])
    expect(one.printed.err).toMatch(/^acme\/old-tool is left out\. GitHub does not answer.*\nNot imported/)
  })
  test('a name that was never right', async () => {
    const one = world()
    expect(await runImport(one, ['acme/none', 'acme/shop', 'acme/nothing'], {})).toBe(EXIT.failed)
    expect(numberSaved(one)).toEqual([50, 0, 0])
    expect(one.printed.err).toMatch(/\nNot imported to the end: acme\/none, acme\/nothing\.\n$/)
  })
  test('while the runs are loaded: what was loaded stays, and only its whole days are noted as read', async () => {
    let jobs = 0
    const one = world({
      fault: (request) => {
        if (isAbout('acme/old-tool', request) && isAboutJobs(request)) jobs++
        return isAbout('acme/old-tool', request) && jobs > 12 ? status(404) : undefined
      },
    })
    expect(await runImport(one, NAMES, {})).toBe(EXIT.failed)
    expect(numberSaved(one)).toEqual([50, 12, 50])
    expect(one.printed.err).toBe(`acme/old-tool is left out. ${NOT_FOUND}\nNot imported to the end: acme/old-tool.\n`)
    expect(one.printed.out).not.toContain('GitHub deleted')
    // the lines at the end are about the others
    expect(one.printed.out).toMatch(/\nIn private repositories the runs can be kept longer: .*\n$/)
    const settings = readFileSync(path.join(one.folder, 'runnerlab.yml'), 'utf8')
    expect(settings.match(/(?<=name: )acme.*/g)).toEqual(['acme/shop', 'acme/api'])
    const { runs = [], reads = [] } = contentOf(one.archive).get(OLD) ?? {}
    const isRead = ({ created }: TrueRun) =>
      reads.some(({ from, to }) => Date.parse(from) <= created && created < Date.parse(to))
    const read = company.runs.filter((run) => run.repository === OLD && isRead(run))
    expect(read.length).toBeGreaterThan(5)
    expect(read.filter(({ id }) => !runs.some((run) => run.id === id))).toEqual([])
    const next = world({ like: one })
    expect(await runImport(next, NAMES, {})).toBe(EXIT.done)
    expect(numberSaved(one)).toEqual([50, 50, 50])
    expect(next.requests.filter(isAboutJobs)).toHaveLength(38)
  })
  test('in the middle of a day with a deleted run: it is told once, and the other one goes on', async () => {
    const today = steadyRuns(SHOP, NOW - 5 * HOUR, NOW, HOUR)
    const team = aCompany([...today, ...steadyRuns(API, NOW - 2 * DAY, NOW - DAY, 6 * HOUR)])
    let jobs = 0
    const one = aWorld(team, {
      now: NOW,
      fault: (request) => {
        if (isAbout('acme/shop', request) && isAboutJobs(request)) jobs++
        if (!isAbout('acme/shop', request) || jobs === 0) return undefined
        const isDeleted = request.url.pathname.includes(`/${today[0]?.id}`)
        return isAboutJobs(request) && !isDeleted ? status(403) : status(404)
      },
    })
    expect(await runImport(one, ['acme/shop', 'acme/api'], {})).toBe(EXIT.failed)
    expect(numberSaved(one)).toEqual([0, 0, 4])
    expect(one.printed.err).toBe(
      `acme/shop is left out. GitHub does not find acme/shop, ${LOOK}\n${GONE}\n` +
        'Not imported to the end: acme/shop.\n',
    )
  })
  test('it is renamed while it is loaded, and another one gets its name', async () => {
    const team = aCompany(steadyRuns(SHOP, NOW - 10 * DAY, NOW, 24 * 12 * MINUTE))
    const [shop] = team.repositories
    if (!shop) throw new Error('no repository')
    let jobs = 0
    const one = aWorld(team, {
      now: NOW,
      fault: (request) => {
        if (isAboutJobs(request) && ++jobs === 20) {
          team.repositories.push({ ...shop, id: 99 })
          shop.name = 'acme/shop-old'
        }
        return undefined
      },
    })
    expect(await runImport(one, ['acme/shop'], {})).toBe(EXIT.failed)
    // the same command would go on with the other one
    expect(one.printed.err).toBe(
      'Another repository is called acme/shop now. Import the old one by its new name.\nWhat was read is saved.\n',
    )
    expect(one.printed.out).not.toContain('GitHub deleted')
    const next = aWorld(team, { now: NOW + HOUR, like: one })
    expect(await runImport(next, ['acme/shop-old'], {})).toBe(EXIT.done)
    expect([savedOf(one, SHOP).runs.size, savedOf(one, SHOP).jobs.size]).toEqual([50, 50])
  })
  test('the hint at the end speaks of the others', async () => {
    const fault = (request: Request) => (isAbout('acme/old-tool', request) ? status(404) : undefined)
    const one = world({ fault, retentionDays: 7 })
    await runImport(one, ['acme/old-tool', 'acme/shop'], {})
    expect(one.printed.out).toContain('GitHub still has the runs of acme/shop since 23 December.')
  })
})

describe('the import ends', () => {
  test('if there is a problem with every repository, with the message as for a single one', async () => {
    const one = world({ fault: (request) => (isAbout('acme/api', request) ? status(403) : status(404)) })
    await expect(runImport(one, ['acme/shop', 'acme/api'], {})).rejects.toThrow(
      /does not let this token read acme\/api/,
    )
    expect(one.printed.err).toBe(`acme/shop is left out. GitHub does not find acme/shop, ${LOOK}\n${GONE}\n`)
  })
  test('if there is a problem with every repository while the runs are loaded', async () => {
    let jobs = 0
    const fault = (request: Request) =>
      isAboutJobs(request) && jobs++ < 20 ? undefined : jobs > 20 ? status(404) : undefined
    const one = world({ fault })
    expect(await runImport(one, ['acme/shop', 'acme/api'], {})).toBe(EXIT.failed)
    expect(numberSaved(one).reduce((sum, runs) => sum + runs, 0)).toBe(20)
    expect(one.printed.err).toMatch(
      /^acme\/\w+ is left out\. .*\nIf .*\nGitHub does not find acme\/\w+, or .*\nWhat was read is saved\.\n$/,
    )
  })
  test('if the token loses its right, also with one run a day: no run is said to be deleted', async () => {
    const team = aCompany(steadyRuns(SHOP, NOW - 10 * DAY, NOW, DAY))
    let jobs = 0
    const one = aWorld(team, {
      now: NOW,
      fault: (request) => (isAboutJobs(request) && jobs++ < 5 ? undefined : jobs > 5 ? status(404) : undefined),
    })
    expect(await runImport(one, ['acme/shop'], {})).toBe(EXIT.failed)
    expect(one.printed.err).toMatch(/^GitHub does not find acme\/shop, or .*\nWhat was read is saved\.\n$/)
    expect(one.printed.out).not.toContain('GitHub deleted')
    expect(numberSaved(one)).toEqual([5, 0, 0])
  })
  test('after three repositories in a row without an answer', async () => {
    const names = ['acme/a', 'acme/b', 'acme/c', 'acme/d', 'acme/e']
    const one = world({ fault: () => new TypeError('fetch failed', { cause: new Error('no network') }) })
    const problem = await runImport(one, names, {}).catch((error: unknown) => error)
    expect(problem).toBeInstanceOf(GitHubProblem)
    expect(String(problem)).toMatch(/GitHub does not answer.*no network/)
    expect(one.printed.err.match(/acme\/\w+ is left out/g)).toEqual(
      ['a', 'b'].map((name) => `acme/${name} is left out`),
    )
    expect(new Set(one.requests.map(({ url }) => url.pathname))).toEqual(
      new Set(['a', 'b', 'c'].map((name) => `/repos/acme/${name}`)),
    )
  })
  test('the same if GitHub falls silent while the lists are read', async () => {
    const names = ['acme/a', 'acme/b', 'acme/c', 'acme/d', 'acme/e']
    const team = aCompany(
      company.runs,
      names.map((name, i) => ({ id: 50 + i, name })),
    )
    let isSilent = false
    const fault = ({ url }: Request) => {
      isSilent ||= url.pathname.endsWith('/actions/runs')
      return isSilent ? status(502) : undefined
    }
    const one = aWorld(team, { now: NOW, fault })
    await expect(runImport(one, names, {})).rejects.toThrow(/GitHub does not answer/)
    expect(one.printed.err.match(/acme\/\w+ is left out/g)).toEqual(
      ['a', 'b'].map((name) => `acme/${name} is left out`),
    )
  })
  test.each([
    ['with a repository', ['a', 'b', 'shop', 'c', 'd'], ['a', 'b', 'c', 'd']],
    ['that it does not find one', ['a', 'b', 'none', 'c', 'd', 'shop'], ['a', 'b', 'none', 'c', 'd']],
  ])('but not if GitHub answers in between: %s', async (_, names, leftOut) => {
    const silent = ['a', 'b', 'c', 'd'].map((name) => `acme/${name}`)
    const one = world({ fault: (request) => (silent.some((name) => isAbout(name, request)) ? status(502) : undefined) })
    const all = names.map((name) => `acme/${name}`)
    expect(await runImport(one, all, {})).toBe(EXIT.failed)
    const last = `Not imported to the end: ${leftOut.map((name) => `acme/${name}`).join(', ')}.\n`
    expect(one.printed.err.endsWith(`\n${last}`)).toBe(true)
    expect(numberSaved(one)).toEqual([50, 0, 0])
  })
  test('but not if GitHub only does not show their lists', async () => {
    const names = ['acme/a', 'acme/b', 'acme/c']
    const team = aCompany(
      company.runs,
      names.map((name, i) => ({ id: 50 + i, name })),
    )
    const isList = (request: Request) =>
      request.url.pathname.endsWith('/actions/runs') && names.some((name) => isAbout(name, request))
    const one = aWorld(team, { now: NOW, fault: (request) => (isList(request) ? status(502) : undefined) })
    expect(await runImport(one, ['acme/shop', ...names, 'acme/api'], {})).toBe(EXIT.failed)
    expect(numberSaved(one)).toEqual([50, 0, 50])
    expect(one.printed.err).toMatch(
      /^acme\/a is left out\. GitHub does not answer, or only with errors \(status 502\)\./,
    )
    expect(one.printed.err).toMatch(/\nNot imported to the end: acme\/a, acme\/b, acme\/c\.\n$/)
  })
  test('at once if GitHub refuses the token', async () => {
    const one = world({ fault: (_, count) => (count > 1 ? status(401) : undefined) })
    await expect(runImport(one, NAMES, {})).rejects.toThrow(/does not accept this token/)
    expect(one.requests).toHaveLength(2)
    expect(one.printed.err).toBe('')
  })
})
