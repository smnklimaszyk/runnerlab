import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { runImport } from '../src/cli/import.ts'
import { main } from '../src/cli/main.ts'
import { EXIT } from '../src/cli/problems.ts'
import { diskError, onEvery } from './disk.ts'
import { aCompany, steadyRuns } from './github/company.ts'
import type { Request } from './github/server.ts'
import { API, company, isAboutJobs, NOW, savedOf, SHOP, truthOf } from './truth.ts'
import { aWorld, type TestOptions, type TestWorld } from './world.ts'

// The first import writes runnerlab.yml. It can take hours, and a report needs the file, so it comes as soon as it helps.

const DAY = 86_400_000
const fileOf = (world: Pick<TestWorld, 'folder'>) => path.join(world.folder, 'runnerlab.yml')
const isAboutRules = ({ url }: Request) => url.pathname.includes('/rules/')
const EARLY =
  'Wrote runnerlab.yml into this folder. The newest 35 days are saved, so in a second terminal "runnerlab report" ' +
  'already works.\n'
const AT_THE_END = 'Wrote runnerlab.yml into this folder. Next: runnerlab report\n'
const GOES_ON = 'What was read is saved. The same command goes on from there'

/** An import that does something at its nth request for jobs. */
function atJob(
  n: number,
  then: (world: TestWorld) => Response | Error | undefined,
  options: Partial<TestOptions> = {},
) {
  let jobs = 0
  const world: TestWorld = aWorld(company, {
    now: NOW,
    fault: (request) => (isAboutJobs(request) && ++jobs === n ? then(world) : undefined),
    ...options,
  })
  return world
}
const stop = (world: TestWorld) => {
  world.stop()
  return new Error('aborted')
}
const runs = company.runs.filter((run) => run.repository === SHOP && run.created <= NOW)
const isLoaded = (run: (typeof runs)[0]) => truthOf(SHOP, NOW).runs.get(run.id)?.['conclusion'] !== 'skipped'
/** So many runs of the newest 35 days are asked for their jobs. */
const newest = runs.filter((run) => run.created >= (Math.floor(NOW / DAY) - 34) * DAY && isLoaded(run)).length

describe('the first runnerlab.yml is written', () => {
  test('as soon as the newest 35 days are saved, and then a report works', async () => {
    let before = true
    const world = atJob(newest, (one) => {
      before = existsSync(fileOf(one))
      return undefined
    })
    let told = ''
    const next = atJob(newest + 1, (one) => {
      told = one.printed.out
      return stop(one)
    })
    await runImport(world, ['acme/shop'], {})
    expect(before).toBe(false)
    expect(await runImport(next, ['acme/shop'], {})).toBe(EXIT.stopped)
    expect(told.endsWith(EARLY)).toBe(true)
    expect(next.printed.out).not.toContain(AT_THE_END)
    const report = aWorld(company, { now: NOW, like: next, args: ['report'] })
    expect([await main(report), report.printed.err]).toEqual([EXIT.done, ''])
    expect(report.printed.out).toContain('acme/shop')
  })
  test('once: at the end it is not written again', async () => {
    let early = ''
    const world = atJob(newest + 1, (one) => {
      early = readFileSync(fileOf(one), 'utf8')
      return undefined
    })
    expect(await runImport(world, ['acme/shop'], {})).toBe(EXIT.done)
    expect(world.printed.out.match(/Wrote runnerlab\.yml.*\n/g)).toEqual([EARLY])
    expect(readFileSync(fileOf(world), 'utf8')).toBe(early)
  })
  test.each([
    ['the end of the time is not today', company, { to: '2026-12-28' }],
    ['nothing older is left to read', aCompany(steadyRuns(SHOP, NOW - 9 * DAY, NOW, DAY)), {}],
  ])('at the end if %s', async (_, team, options) => {
    const world = aWorld(team, { now: NOW })
    await runImport(world, ['acme/shop'], options)
    expect(world.printed.out.match(/Wrote runnerlab\.yml.*\n/g)).toEqual([AT_THE_END])
  })
  test('not if an import only of older days is stopped', async () => {
    const world = atJob(3, stop)
    expect(await runImport(world, ['acme/shop'], { to: '2026-11-20' })).toBe(EXIT.stopped)
    expect(existsSync(fileOf(world))).toBe(false)
  })
  test.each([
    ['is stopped', stop, EXIT.stopped],
    ['ends because GitHub refuses the token', () => new Response('{}', { status: 401 }), EXIT.failed],
  ])('not if the import %s before that: the next one knows more, and never changes a file', async (_, then, exit) => {
    const whole = aWorld(company, { now: NOW })
    await runImport(whole, ['acme/shop'], {})
    const first = atJob(3, then)
    expect(await runImport(first, ['acme/shop'], {})).toBe(exit)
    expect(existsSync(fileOf(first))).toBe(false)
    expect(
      first.printed.err.endsWith(`${GOES_ON}, and writes runnerlab.yml when the newest 35 days are saved.\n`),
    ).toBe(true)
    expect(first.requests.findLastIndex(isAboutJobs)).toBe(first.requests.length - 1)
    const second = aWorld(company, { now: NOW, like: first })
    expect(await runImport(second, ['acme/shop'], {})).toBe(EXIT.done)
    expect(readFileSync(fileOf(second), 'utf8')).toBe(readFileSync(fileOf(whole), 'utf8'))
  })
  test('and nothing is said about it if there is one', async () => {
    const world = atJob(3, stop)
    writeFileSync(fileOf(world), 'version: 1\nrepositories:\n  - name: acme/shop\n')
    expect(await runImport(world, ['acme/shop'], {})).toBe(EXIT.stopped)
    expect(world.printed.err).toBe(`Stopped. ${GOES_ON}.\n`)
  })
  test('without the repositories in which nothing ran, and nobody is asked to add them', async () => {
    const shop = steadyRuns(SHOP, NOW - 9 * DAY, NOW, DAY)
    const [names, others] = [['acme/shop', 'acme/empty'], [{ id: 44, name: 'acme/empty' }]]
    const first = aWorld(aCompany(shop, others), { now: NOW })
    await runImport(first, names, {})
    expect(readFileSync(fileOf(first), 'utf8')).toMatch(/acme\/shop(?!.*acme\/empty)/s)
    const second = aWorld(aCompany(shop, others), { now: NOW + DAY, like: first })
    await runImport(second, names, {})
    const report = aWorld(aCompany(shop, others), { now: NOW + DAY, like: first, answers: [''], args: ['report'] })
    expect(await main(report)).toBe(EXIT.done)
    expect(report.asked).toHaveLength(1)
    const said = [first, second, report].map(({ printed }) => printed.out + printed.err).join('')
    expect(said.match(/.*acme\/empty.*/g)).toEqual([
      'acme/empty: no runs in this time',
      'acme/empty: no runs in this time',
    ])
    // until something runs there
    const more = steadyRuns(44, NOW, NOW + DAY, DAY)
    const third = aWorld(aCompany([...shop, ...more], others), { now: NOW + 2 * DAY, like: first })
    await runImport(third, names, {})
    expect(third.printed.out).toContain('runnerlab.yml does not have acme/empty yet.')
  })
  test('but not if nothing ran at all', async () => {
    const world = aWorld(aCompany([]), { now: NOW })
    expect(await runImport(world, ['acme/shop'], {})).toBe(EXIT.done)
    expect([existsSync(fileOf(world)), world.printed.out.includes('Wrote')]).toEqual([false, false])
  })
  test('also in the place of an empty one', async () => {
    const world = aWorld(company, { now: NOW })
    writeFileSync(fileOf(world), '')
    expect(await runImport(world, ['acme/api'], {})).toBe(EXIT.done)
    expect(readFileSync(fileOf(world), 'utf8')).toContain('name: acme/api')
  })
  test('but not in the place of one that somebody has written meanwhile', async () => {
    const other = 'version: 1\nrepositories:\n  - name: acme/shop\n'
    const world = atJob(30, (one) => {
      writeFileSync(fileOf(one), other)
      return undefined
    })
    expect(await runImport(world, ['acme/shop'], {})).toBe(EXIT.done)
    expect(readFileSync(fileOf(world), 'utf8')).toBe(other)
    expect(world.printed.err + (/Wrote/.exec(world.printed.out)?.[0] ?? '')).toBe('')
  })
})

describe('if it cannot be written', () => {
  const blocked = () => {
    onEvery('linkSync', () => {
      throw diskError('ENOTSUP')
    })
    onEvery('renameSync', (_, to) => {
      if (String(to).endsWith('runnerlab.yml')) throw diskError('EACCES')
    })
  }
  test('all runs are saved all the same, and at the end the import says it', async () => {
    const world = aWorld(company, { now: NOW, args: ['import', 'acme/shop'] })
    blocked()
    expect(await main(world)).toBe(EXIT.failed)
    expect(world.printed.err).toBe(`Cannot write ${fileOf(world)}: EACCES: an invented fault\n`)
    expect(savedOf(world, SHOP)).toEqual(truthOf(SHOP, NOW))
  })
  test('and the import is stopped, it says both', async () => {
    const world = atJob(newest + 1, stop)
    blocked()
    expect(await runImport(world, ['acme/shop'], {})).toBe(EXIT.stopped)
    expect(world.printed.err).toBe(`Cannot write ${fileOf(world)}: EACCES: an invented fault\nStopped. ${GOES_ON}.\n`)
  })
})

describe('the names of the required checks', () => {
  test('are asked for before the first run, and only if there is no runnerlab.yml', async () => {
    const world = aWorld(company, { now: NOW })
    await runImport(world, ['acme/shop', 'acme/api'], {})
    const about = (all: Request[]) => all.filter(isAboutRules).map(({ url }) => url.pathname)
    expect(about(world.requests)).toEqual(['shop', 'api'].map((name) => `/repos/acme/${name}/rules/branches/main`))
    expect(world.requests.findLastIndex(isAboutRules)).toBeLessThan(world.requests.findIndex(isAboutJobs))
    const second = aWorld(company, { now: NOW, like: world })
    await runImport(second, ['acme/shop', 'acme/api'], {})
    expect(about(second.requests)).toEqual([])
  })
  test('a check is only a job if it ran in this repository, and the others are named', async () => {
    const team = aCompany([...steadyRuns(SHOP, NOW - 9 * DAY, NOW, DAY), ...steadyRuns(API, NOW - 9 * DAY, NOW, DAY)])
    for (const run of team.runs) {
      if (run.repository === API) for (const job of run.attempts.flatMap(({ jobs }) => jobs)) job.name = 'lint'
    }
    for (const repository of team.repositories) repository.requiredChecks = ['lint', 'test', 'coverage']
    const world = aWorld(team, { now: NOW })
    await runImport(world, ['acme/shop', 'acme/api'], {})
    expect(readFileSync(fileOf(world), 'utf8').match(/doneWhen.*/g)).toEqual([
      'doneWhen: [test] # required by the rules of this repository. Also required, but no jobs: [lint, coverage]',
      'doneWhen: [lint] # required by the rules of this repository. Also required, but no jobs: [test, coverage]',
    ])
  })
  test('are only a help: without an answer the import goes on, and the file has a guess', async () => {
    const fault = (request: Request) => (isAboutRules(request) ? new Response('', { status: 502 }) : undefined)
    const world = aWorld(company, { now: NOW, fault })
    expect(await runImport(world, ['acme/shop'], {})).toBe(EXIT.done)
    expect(savedOf(world, SHOP)).toEqual(truthOf(SHOP, NOW))
    expect(readFileSync(fileOf(world), 'utf8')).toMatch(/name: acme\/shop\n {4}doneWhen: # \[.*\] # guessed/)
  })
})
