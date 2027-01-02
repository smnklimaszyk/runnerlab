import { describe, expect, test } from 'vitest'
import { runImport } from '../src/cli/import.ts'
import { main } from '../src/cli/main.ts'
import { EXIT } from '../src/cli/problems.ts'
import { aCompany, aTrueJob, aTrueRun, type Company, steadyRuns, type TrueRun } from './github/company.ts'
import { rawJob, type Request } from './github/server.ts'
import { API, isAboutJobs, NOW, savedOf, SHOP } from './truth.ts'
import { aWorld, contentOf, type TestOptions, type TestWorld } from './world.ts'

// Rule 1.6: GitHub does not show the jobs of some runs, or not all of them. An import then saves the run itself, so that
// nobody takes its day for a complete one, and later imports ask for the jobs again.

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

const dayOf = ({ created }: TrueRun) => Math.floor(created / DAY)
/** Five runs a day until NOW, in the order in which they are loaded: the newest day first. */
const runsOf = (days: number, repository = SHOP) =>
  steadyRuns(repository, NOW - days * DAY, NOW, 24 * 12 * MINUTE).toSorted((a, b) => dayOf(b) - dayOf(a) || a.id - b.id)
const firstOfDays = (runs: readonly TrueRun[]) =>
  runs.filter((run, i) => i === 0 || dayOf(run) !== dayOf(runs[i - 1] ?? run))

const isAboutRun = (run: TrueRun, request: Request) =>
  isAboutJobs(request) && request.url.pathname.includes(`/${run.id}/`)
/** GitHub always answers this if somebody asks for the jobs of one of these runs. */
const refuses = (some: readonly TrueRun[], answer: () => Response | Error) => (request: Request) =>
  some.some((run) => isAboutRun(run, request)) ? answer() : undefined
const status = (code: number) => () => Response.json({ message: '' }, { status: code })
const jobs = (counted: number, rows: Record<string, unknown>[]) => () =>
  Response.json({ total_count: counted, jobs: rows })

/** What an import says of runs whose jobs GitHub did not show. */
const DAYS =
  'reports leave out the days on which they can have run, unless an earlier import had read them after their run had ended.'
const firstTime = (runs: string) =>
  `GitHub did not show the jobs of ${runs}. The next import asks again. Until it gets them, ${DAYS}\n`
const stillMissing = (runs: string) =>
  `GitHub still does not show the jobs of ${runs}. ${DAYS.replace('reports', 'Reports')}\n`

const importOf = async (team: Company, options: Partial<TestOptions> = {}, names = ['acme/shop']) => {
  const world = aWorld(team, { now: NOW, ...options })
  const exit = await runImport(world, names, {})
  return { world, exit, ...world.printed, ...savedOf(world, SHOP), asked: world.requests.filter(isAboutJobs).length }
}
const urlOf = (run: TrueRun) => `https://github.com/acme/shop/actions/runs/${run.id}`
/** The days that a report leaves out and why, and what it warns of. */
const reportOf = async (like: TestWorld, now: number, from: string, to: string) => {
  const args = ['report', '--json', '--from', from, '--to', to]
  const report = aWorld(aCompany([]), { now, like, args })
  expect(await main(report)).toBe(EXIT.done)
  const { period } = JSON.parse(report.printed.out) as { period: { left: { day: string; why: string }[] } }
  return { left: period.left.map(({ day, why }) => [day, why]), err: report.printed.err }
}

const runs = runsOf(10)
const [, second] = runs
if (!second) throw new Error('no runs')
/** A row of a job as GitHub writes it, without what nobody needs here. */
const aRow = (id: number, fields = {}) => ({
  id,
  run_id: second.id,
  name: 'x',
  labels: [],
  status: 'completed',
  conclusion: 'success',
  created_at: '2026-12-30T09:00:00Z',
  started_at: '2026-12-30T09:00:00Z',
  completed_at: '2026-12-30T09:01:00Z',
  runner_id: 1,
  runner_name: 'a',
  runner_group_name: 'b',
  ...fields,
})

describe('1.6: GitHub does not show the jobs of one run', () => {
  test.each([
    ['errors of the server', status(500), null, 'GitHub does not answer, or only with errors (status 500).'],
    ['a missing right', status(403), null, 'GitHub does not let this token read acme/shop. It needs the permissions'],
    ['a form that nobody knows', jobs(1, [aRow(1, { labels: null })]), null, "GitHub's answer has a form that this"],
    ['a status that nobody knows', status(418), null, 'GitHub answered with status 418'],
    ['"not found", although the run is there', status(404), null, 'GitHub does not find these jobs.'],
    ['only one of 300', jobs(300, [aRow(1)]), 300, 'GitHub counts 300 jobs, but showed only 1 of them.'],
    ['none, although it counts one', jobs(1, []), 1, 'GitHub counts 1 job, but showed none.'],
  ])('%s: the import names it, and the next one asks again', async (_, answer, mark, why) => {
    const first = await importOf(aCompany(runs), { fault: refuses([second], answer) })
    expect([first.exit, first.runs.size, first.runs.get(second.id)?.jobs]).toEqual([EXIT.failed, 50, mark])
    expect(first.out).toContain('\nSaved 49 runs with 49 jobs in\n')
    expect(first.err.startsWith(`${firstTime('1 run')}  ${urlOf(second)}\n    ${why}`)).toBe(true)
    expect(first.err.split('\n')).toHaveLength(4)
    const next = await importOf(aCompany(runs), { like: first.world, now: NOW + HOUR })
    expect([next.exit, next.err, next.asked]).toEqual([EXIT.done, '', 1])
    expect(next.runs.get(second.id)).not.toHaveProperty('jobs')
    expect([...next.jobs.values()].filter((job) => job.run_id === second.id && job.name === 'test')).toHaveLength(1)
  })
  test.each([
    ['"not found"', status(404)],
    ['only one of 300', jobs(300, [aRow(1, { run_id: 900_001 })])],
  ])('%s: every import asks again, however old the run is', async (_, answer) => {
    // a day that is so old is read once if all goes well
    const team = aCompany([aTrueRun({ created: NOW - 80 * DAY })])
    const options = { fault: refuses(team.runs, answer) }
    const first = await importOf(team, options)
    const next = await importOf(team, { ...options, like: first.world, now: NOW + DAY })
    const third = await importOf(team, { like: first.world, now: NOW + 2 * DAY })
    expect([first.exit, next.exit, third.exit]).toEqual([EXIT.failed, EXIT.done, EXIT.done])
    expect([next.asked > 0, third.asked, third.jobs.size]).toEqual([true, 1, 1])
    // and then never again
    expect((await importOf(team, { like: first.world, now: NOW + 3 * DAY })).asked).toBe(0)
  })
  test('of many the first five are named, by every import', async () => {
    const some = runs.filter((_, i) => i % 4 === 1)
    const options = { fault: refuses(some, status(404)) }
    const names = some
      .slice(0, 5)
      .map((run) => `  ${urlOf(run)}\n    GitHub does not find these jobs.\n`)
      .join('')
    const first = await importOf(aCompany(runs), options)
    expect(first.err).toBe(`${firstTime('13 runs')}${names}  and 8 more\n`)
    const next = await importOf(aCompany(runs), { ...options, like: first.world, now: NOW + HOUR })
    expect(next.out).toContain(`\n${stillMissing('13 runs')}${names}  and 8 more\n`)
  })
  test.each([
    ['no answer', status(502)],
    ['only one of 300', jobs(300, [aRow(1)])],
  ])('%s, for ever: only the first import fails, because nobody can do anything about it', async (_, answer) => {
    const team = aCompany([...runs])
    const options = { fault: refuses([second], answer) }
    const first = await importOf(team, options)
    const next = await importOf(team, { ...options, like: first.world, now: NOW + DAY })
    expect([first.exit, next.exit, next.err, next.asked > 0]).toEqual([EXIT.failed, EXIT.done, '', true])
    expect(next.out).toContain(`\n${stillMissing('1 run')}  ${urlOf(second)}\n    GitHub `)
    // somebody repeats it, and that is a new problem
    const [once] = second.attempts
    const again = { started: NOW + DAY, jobs: [aTrueJob({ ready: NOW + DAY })] }
    team.runs = team.runs.map((run) => (run === second && once ? { ...run, attempts: [once, again] } : run))
    const third = await importOf(team, { ...options, like: first.world, now: NOW + 2 * DAY })
    expect([third.exit, third.out.includes('GitHub still')]).toEqual([EXIT.failed, false])
    expect(third.err).toMatch(/^GitHub did not show the jobs of 1 run\. /)
  })
  test('only the jobs of its first attempt are missing, and they are saved: a failure only once too', async () => {
    const attempts = [NOW - DAY, NOW + HOUR].map((started, i) => ({
      started,
      jobs: [aTrueJob({ id: i + 1, ready: started })],
    }))
    const team = aCompany([aTrueRun({ created: NOW - DAY, attempts })])
    const { world } = await importOf(team)
    const fault = refuses(team.runs, jobs(2, [aRow(2, { run_id: 900_001, run_attempt: 2 })]))
    const next = await importOf(team, { fault, like: world, now: NOW + DAY })
    const third = await importOf(team, { fault, like: world, now: NOW + 2 * DAY })
    expect([next.exit, next.jobs.size, third.exit, third.err]).toEqual([EXIT.failed, 2, EXIT.done, ''])
    expect(third.out).toContain(stillMissing('1 run'))
  })
  test('it is repeated, and now GitHub shows its jobs: later imports do not list its day for ever', async () => {
    const attempts = [NOW - 20 * DAY, NOW + DAY].map((started, i) => ({
      started,
      jobs: [aTrueJob({ id: i + 1, ready: started })],
    }))
    const team = aCompany([aTrueRun({ created: NOW - 20 * DAY, attempts })])
    const first = await importOf(team, { fault: refuses(team.runs, status(502)) })
    const oldest = []
    for (const days of [2, 60, 61]) {
      const { world } = await importOf(team, { like: first.world, now: NOW + days * DAY })
      const lists = world.requests.flatMap(({ url }) => url.searchParams.get('created')?.slice(0, 20) ?? [])
      oldest.push(Math.min(...lists.map((from) => (Date.parse(from) - NOW) / DAY)))
    }
    // the last import but one has read its day so late that nothing can be new about it
    expect(oldest.map((days) => days > 20)).toEqual([false, false, true])
    expect(savedOf(first.world, SHOP).jobs.size).toBe(2)
  })
  test('an import that is stopped names it too, because the next one takes it for an old problem', async () => {
    const [, , third] = runs
    const world: TestWorld = aWorld(aCompany(runs), {
      now: NOW,
      fault: (request) => {
        if (third && isAboutRun(third, request)) world.stop()
        return refuses([second], status(404))(request)
      },
    })
    expect(await runImport(world, ['acme/shop'], {})).toBe(EXIT.stopped)
    expect(world.printed.err).toBe(
      `${firstTime('1 run')}  ${urlOf(second)}\n    GitHub does not find these jobs.\n` +
        'Stopped. What was read is saved. The same command goes on from there, and writes runnerlab.yml when the newest ' +
        '35 days are saved.\n',
    )
  })
  test('its day stays out of the report, also after GitHub has deleted the run', async () => {
    const all = runsOf(50)
    const bad = all.find((run) => run.created < NOW - 30 * DAY)
    if (!bad) throw new Error('no run')
    const options = { fault: refuses([bad], status(502)), retentionDays: 60 }
    const first = await importOf(aCompany(all), options)
    const later = await importOf(aCompany(all), { ...options, like: first.world, now: NOW + 40 * DAY })
    expect([first.exit, later.exit, later.err]).toEqual([EXIT.failed, EXIT.done, ''])
    const { left } = await reportOf(first.world, NOW + 40 * DAY, '2026-11-16', '2026-12-29')
    expect(left).toEqual([[new Date(bad.created).toISOString().slice(0, 10), 'jobs missing']])
  })
  test('all days on which its jobs can have run stay out: it waited for an approval, and then ran past midnight', async () => {
    // created on Monday morning, and approved on Wednesday evening
    const [created, approved] = [Date.parse('2026-12-14T09:00:00Z'), Date.parse('2026-12-16T21:00:00Z')]
    const jobsOfNight = [0, 1, 2].map((i) =>
      aTrueJob({ id: i + 1, ready: approved + i * HOUR, end: approved + (i + 1) * HOUR }),
    )
    const late = aTrueRun({ created, attempts: [{ started: created, jobs: jobsOfNight }] })
    const { world } = await importOf(aCompany([...runsOf(20), late]), { fault: refuses([late], status(502)) })
    const days = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17'].map((day) => [day, 'jobs missing'])
    expect((await reportOf(world, NOW, '2026-12-10', '2026-12-29')).left).toEqual(days)
  })
  test('only its first day, if it is so old that GitHub has written a new time into its row', async () => {
    const all = runsOf(110)
    const bad = all.find((run) => run.created < NOW - 100 * DAY)
    if (!bad) throw new Error('no run')
    const { world } = await importOf(aCompany(all), { fault: refuses([bad], status(502)) })
    expect((await reportOf(world, NOW, '2026-09-14', '2026-12-29')).left).toEqual([['2026-09-21', 'jobs missing']])
  })
  test('no other day stays out, although a day in UTC has hours of two days in Berlin', async () => {
    const all = runsOf(20)
    // a Tuesday, and the last day that has ended
    const bad = [15, 1].map((days) => all.find((run) => run.created < NOW - days * DAY) ?? second)
    const { world } = await importOf(aCompany(all), { fault: refuses(bad, status(502)) })
    expect(await reportOf(world, NOW, '2026-12-14', '2026-12-29')).toEqual({
      left: [
        ['2026-12-15', 'jobs missing'],
        ['2026-12-29', 'jobs missing'],
      ],
      // it does not say that the history ends too early
      err: '',
    })
  })
})

describe('GitHub does not show the jobs of many runs', () => {
  test('eleven in a row: the import asks whether the repository is there, and goes on', async () => {
    const fault = refuses(runs.slice(20, 31), status(403))
    const { exit, runs: saved, jobs: rows, err, world } = await importOf(aCompany(runs), { fault })
    expect([exit, saved.size, rows.size]).toEqual([EXIT.failed, 50, 39])
    expect(err).toMatch(/^GitHub did not show the jobs of 11 runs\. /)
    const asked = world.requests.filter(({ url }) => url.pathname === '/repos/acme/shop')
    // once at the beginning, and after every third run
    expect(asked).toHaveLength(1 + 3)
  })
  test('twelve in a row: the import ends, and the next one gets further', async () => {
    const options = { fault: refuses(runs.slice(20, 40), status(403)) }
    const first = await importOf(aCompany(runs), options)
    expect([first.exit, first.runs.size, first.jobs.size]).toEqual([EXIT.failed, 32, 20])
    expect(first.err).toMatch(
      /^GitHub did not show the jobs of 12 runs in a row\. GitHub does not let this token read acme\/shop\..*\nWhat was /,
    )
    const next = await importOf(aCompany(runs), { ...options, like: first.world, now: NOW + HOUR })
    expect([next.exit, next.runs.size, next.jobs.size]).toEqual([EXIT.failed, 50, 30])
    expect(next.err).toMatch(/^GitHub did not show the jobs of 8 runs\. /)
    expect(next.out).toContain(`\n${stillMissing('12 runs')}`)
  })
  test('a whole day of them: one more import is enough to get past it, so nothing older is lost', async () => {
    const all = steadyRuns(SHOP, NOW - 5 * DAY, NOW, HOUR)
    const busy = all.filter((run) => dayOf(run) === Math.floor(NOW / DAY) - 2)
    // a run that was skipped as a whole has no jobs that anybody could ask for
    const last = busy.at(-1)
    const bad = busy.filter((run) => run !== last)
    const skipped = all.map((run) => {
      const nothing = [aTrueJob({ ready: run.created, conclusion: 'skipped' })]
      return run === last ? { ...run, attempts: [{ started: run.created, jobs: nothing }] } : run
    })
    const options = { fault: refuses(bad, status(502)) }
    const first = await importOf(aCompany(skipped), options)
    expect(first.exit).toBe(EXIT.failed)
    expect(bad.map(({ id }) => first.runs.get(id)?.jobs)).toEqual(Array.from({ length: 23 }, () => null))
    expect(first.runs.get(last?.id ?? 0)).toMatchObject({ conclusion: 'skipped' })
    expect(first.runs.get(last?.id ?? 0)).not.toHaveProperty('jobs')
    // of the days before it nothing is saved, so the next import knows that it has to read them
    expect(Math.min(...first.runs.keys())).toBe(busy[0]?.id)
    const next = await importOf(aCompany(skipped), { ...options, like: first.world, now: NOW + HOUR })
    expect([next.exit, next.err, next.runs.size, next.jobs.size]).toEqual([EXIT.done, '', 120, 120 - 24])
    // and GitHub shows them in the end
    const third = await importOf(aCompany(skipped), { like: first.world, now: NOW + DAY })
    expect([third.exit, third.jobs.size]).toEqual([EXIT.done, 120 - 1])
  })
  test('only those count for the twelve that it had never asked for', async () => {
    // on one day, so the old ones come first
    const today = steadyRuns(SHOP, NOW - 4 * HOUR, NOW + 4 * HOUR, HOUR / 2)
    const options = { fault: refuses(today, status(403)) }
    const first = await importOf(aCompany(today), options)
    const next = await importOf(aCompany(today), { ...options, like: first.world, now: NOW + 4 * HOUR })
    expect([first, next].map(({ exit, runs: saved }) => [exit, saved.size])).toEqual([
      [EXIT.failed, 8],
      [EXIT.failed, 16],
    ])
    expect(next.err).toMatch(/^GitHub did not show the jobs of 8 runs\. The next import asks again\. /)
  })
  test('one every day, and the first import was stopped: everything that GitHub shows is saved in the end', async () => {
    const all = runsOf(40)
    const bad = firstOfDays(all)
    const fault = refuses(bad, status(502))
    const last = all[100]
    const world: TestWorld = aWorld(aCompany(all), {
      now: NOW,
      fault: (request) => {
        if (last && isAboutRun(last, request)) world.stop()
        return fault(request)
      },
    })
    expect(await runImport(world, ['acme/shop'], {})).toBe(EXIT.stopped)
    const next = await importOf(aCompany(all), { fault, like: world, now: NOW + HOUR })
    expect([next.exit, next.runs.size, next.jobs.size]).toEqual([EXIT.failed, all.length, all.length - bad.length])
    // and from now on they cost little time
    const third = await importOf(aCompany(all), { fault, like: world, now: NOW + DAY })
    expect([third.exit, third.err]).toEqual([EXIT.done, ''])
    expect(third.out).toContain(`\nGitHub still does not show the jobs of ${bad.length} runs.`)
    expect(third.world.clock.now - NOW - DAY).toBeLessThan(5 * MINUTE)
  })
  test.each([1, 5])('repositories with only such runs, %d a day, do not stop the others', async (perDay) => {
    const [ids, old] = [[44, 45, 46], NOW - 20 * DAY]
    const some = ids.flatMap((id) => steadyRuns(id, NOW - 15 * DAY, NOW, DAY / perDay))
    const team = aCompany(
      [...some, ...steadyRuns(SHOP, old, old + DAY, HOUR)],
      ids.map((id) => ({ id, name: `acme/r${id}` })),
    )
    const names = [...ids.map((id) => `acme/r${id}`), 'acme/shop']
    const { exit, jobs: rows, err } = await importOf(team, { fault: refuses(some, status(502)) }, names)
    expect([exit, rows.size]).toEqual([EXIT.failed, 24])
    expect(err).toBe(
      ids
        .map(
          (id) =>
            `acme/r${id} is left out. GitHub did not show the jobs of 12 runs in a row. GitHub does not answer, or only ` +
            'with errors (status 502). Try again later.\n',
        )
        .join('') + 'Not imported to the end: acme/r44, acme/r45, acme/r46.\n',
    )
  })
  test('single ones far apart are not counted together', async () => {
    const some = runs.filter((_, i) => i % 3 === 0)
    const { exit, jobs: rows } = await importOf(aCompany(runs), { fault: refuses(some, status(403)) })
    expect([exit, rows.size]).toEqual([EXIT.failed, 33])
  })
  test('all runs of one repository: it is left out, although the runs of another one lie between them', async () => {
    const others = runsOf(10, API)
    const team = aCompany([...runs, ...others])
    const fault = refuses(others, status(403))
    const { exit, jobs: rows, err, world } = await importOf(team, { fault }, ['acme/shop', 'acme/api'])
    expect([exit, rows.size, savedOf(world, API).jobs.size]).toEqual([EXIT.failed, 50, 0])
    expect(world.requests.filter((request) => others.some((run) => isAboutRun(run, request)))).toHaveLength(12)
    expect(err).toMatch(/^acme\/api is left out\. GitHub did not show the jobs of 12 runs in a row\. .*\nNot imported/)
  })
  test('of a repository that is left out no single runs are named, of the others they are', async () => {
    const others = runsOf(10, API)
    // the third run of acme/api has an answer, so the two before it do not count for the twelve
    const some = [second, ...others.filter((_, i) => i !== 2)]
    const { world, err } = await importOf(aCompany([...runs, ...others]), { fault: refuses(some, status(404)) }, [
      'acme/shop',
      'acme/api',
    ])
    // and the two that are left of this day
    expect(savedOf(world, API).runs.size).toBe(3 + 12 + 2)
    expect(err).toBe(
      'acme/api is left out. GitHub did not show the jobs of 12 runs in a row. GitHub does not find these jobs.\n' +
        `${firstTime('1 run')}  ${urlOf(second)}\n    GitHub does not find these jobs.\n` +
        'Not imported to the end: acme/api.\n',
    )
  })
})

describe('how long an import waits for the jobs of a run', () => {
  /** How often it asked for each of these runs. */
  const asksFor = (some: readonly TrueRun[], { requests }: TestWorld) =>
    some.map((run) => requests.filter((request) => isAboutRun(run, request)).length)
  const bad = firstOfDays(runs)

  test('three times it waits a minute, then it knows that GitHub answers, and only not for these runs', async () => {
    const first = await importOf(aCompany(runs), { fault: refuses(bad, status(502)) })
    expect(asksFor(bad, first.world)).toEqual(bad.map((_, i) => (i < 3 ? 2 + 7 : 2 + 2)))
    // a run that it could not read before is worth one request, because there can be one of every night
    const next = await importOf(aCompany(runs), { fault: refuses(bad, status(502)), like: first.world })
    expect(asksFor(bad, next.world)).toEqual(bad.map(() => 1))
    expect(next.world.clock.now - NOW).toBeLessThan(MINUTE)
  })
  test('of a run that GitHub showed in part it asks for full pages again', async () => {
    const counted = jobs(300, [aRow(1)])
    const first = await importOf(aCompany(runs), { fault: refuses([second], counted) })
    const next = await importOf(aCompany(runs), { fault: refuses([second], counted), like: first.world })
    // three pages, and twice, because rows are missing
    for (const { world } of [first, next]) expect(asksFor([second], world)).toEqual([2 * 3])
  })
  test('an outage then costs three runs at most, because it asks for the repository and waits', async () => {
    let since = Infinity
    const [last] = runs.slice(30)
    const fault = (request: Request) => {
      if (last && isAboutRun(last, request)) since = Math.min(since, one.clock.now)
      const isAway = one.clock.now >= since && one.clock.now < since + MINUTE
      return isAway ? new TypeError('fetch failed') : refuses(bad.slice(0, 4), status(502))(request)
    }
    const one: TestWorld = aWorld(aCompany(runs), { now: NOW, fault })
    expect(await runImport(one, ['acme/shop'], {})).toBe(EXIT.failed)
    // these three, and the four from before
    expect(one.printed.err).toContain('GitHub did not show the jobs of 7 runs.')
  })
  test('no network from some moment on: the import of several repositories ends, and none of them is left out', async () => {
    let count = 0
    const fault = (request: Request) => {
      if (isAboutJobs(request)) count++
      return count > 20 ? new TypeError('fetch failed', { cause: new Error('no network') }) : undefined
    }
    const { exit, err } = await importOf(aCompany([...runs, ...runsOf(10, API)]), { fault }, ['acme/shop', 'acme/api'])
    expect(exit).toBe(EXIT.failed)
    expect(err).toMatch(/^GitHub does not answer.*no network.*\nWhat was read is saved\..*\n$/)
  })
  test('no network: skipped runs between the others do not make it wait for hours', async () => {
    const workflow = { id: 2, path: '.github/workflows/docs.yml' }
    const alternating = runs.flatMap((run) => {
      const skipped = [aTrueJob({ ready: run.created, conclusion: 'skipped' })]
      const attempts = [{ started: run.created, jobs: skipped }]
      return [
        { ...run, id: run.id * 10 },
        { ...run, id: run.id * 10 + 1, workflow, attempts },
      ]
    })
    let count = 0
    let gone = 0
    const one = aWorld(aCompany(alternating), {
      now: NOW,
      fault: (request) => {
        if (isAboutJobs(request)) count++
        if (count <= 5) return undefined
        gone ||= one.clock.now
        return new TypeError('fetch failed', { cause: new Error('no network') })
      },
    })
    expect(await runImport(one, ['acme/shop'], {})).toBe(EXIT.failed)
    expect(one.printed.err).toMatch(/^GitHub does not answer.*no network.*\nWhat was read is saved/)
    expect(one.clock.now - gone).toBeLessThan(5 * MINUTE)
  })
})

describe('1.6: GitHub perhaps does not show all jobs of a run: the next import asks once more', () => {
  const aged = (age: number, conclusion: 'success' | 'failure' | 'cancelled' = 'success') => {
    const created = NOW - age * DAY
    return aTrueRun({ created, attempts: [{ started: created, jobs: [aTrueJob({ ready: created, conclusion })] }] })
  }
  // the day of an old run is usually read once
  const cases = [1, 50].flatMap((age) =>
    (['success', 'failure', 'cancelled'] as const).map((end) => [end, age] as const),
  )

  const rowsOf = (count: number) => Array.from({ length: count }, (_, i) => aRow(i + 1, { run_id: 900_001 }))

  test.each(cases)('an empty list, the run ended with %s and is %d days old', async (conclusion, age) => {
    const run = aged(age, conclusion)
    const first = await importOf(aCompany([run]), { fault: refuses([run], jobs(0, [])) })
    expect([first.exit, first.err, first.runs.get(run.id)?.jobs]).toEqual([EXIT.done, '', 0])
    const next = await importOf(aCompany([run]), { like: first.world, now: NOW + HOUR })
    expect([next.asked, next.jobs.size]).toEqual([1, 1])
    expect(next.runs.get(run.id)).not.toHaveProperty('jobs')
  })
  test.each([
    ['an empty list', 0, []],
    ['98 of 100', 100, rowsOf(98)],
  ])('%s: twice is enough, because GitHub has nothing else, but not twice in one outage', async (_, counted, rows) => {
    for (const age of [1, 50]) {
      const run = aged(age, 'cancelled')
      const fault = refuses([run], jobs(counted, rows))
      const first = await importOf(aCompany([run]), { fault })
      const others = []
      for (const hours of [1, 11, 12, 13]) {
        others.push(await importOf(aCompany([run]), { fault, like: first.world, now: NOW + hours * HOUR }))
      }
      const all = [first, ...others]
      expect(all.map(({ exit, err }) => [exit, err])).toEqual(all.map(() => [EXIT.done, '']))
      expect(all.map(({ asked }) => asked > 0)).toEqual([true, true, true, true, false])
      // what GitHub counts stays in the archive
      expect(all.map((one) => one.runs.get(run.id)?.jobs)).toEqual(all.map(() => counted))
    }
  })
  test.each([
    ['none', status(403), stillMissing('1 run')],
    ['only 50', jobs(100, rowsOf(50)), 'all saved already'],
  ])('first 98 of 100, and then %s: nobody has heard of it, so it is a failure', async (_, answer, later) => {
    const run = aged(1)
    const first = await importOf(aCompany([run]), { fault: refuses([run], jobs(100, rowsOf(98))) })
    const options = { fault: refuses([run], answer), like: first.world }
    const next = await importOf(aCompany([run]), { ...options, now: NOW + DAY })
    expect([first.exit, first.err, next.exit]).toEqual([EXIT.done, '', EXIT.failed])
    expect(next.err).toContain(firstTime('1 run'))
    const last = await importOf(aCompany([run]), { ...options, now: NOW + 2 * DAY })
    expect([last.exit, last.err, last.jobs.size]).toEqual([EXIT.done, '', 98])
    expect(last.out).toContain(later)
  })
  test('a run that succeeded had jobs, so imports ask for them as long as they list its day anyway', async () => {
    const asked = async (age: number) => {
      const run = aged(age)
      const first = await importOf(aCompany([run]), { fault: refuses([run], jobs(0, [])) })
      const counts = []
      for (const days of [1, 2, 30, 33]) {
        const options = { fault: refuses([run], jobs(0, [])), like: first.world, now: NOW + days * DAY }
        counts.push((await importOf(aCompany([run]), options)).asked)
      }
      // GitHub shows them after all
      const last = await importOf(aCompany([run]), { like: first.world, now: NOW + 34 * DAY })
      return [...counts, last.jobs.size]
    }
    expect(await asked(1)).toEqual([1, 1, 1, 1, 0])
    expect(await asked(50)).toEqual([1, 0, 0, 0, 0])
  })
  test.each([
    ['an empty list, then an error', ['empty', 'error']],
    ['an error, then an empty list', ['error', 'empty']],
    ['an error between two empty lists', ['empty', 'error', 'empty']],
  ])('%s: nobody has seen that it has no jobs, so the next import asks again', async (_, answers) => {
    const team = aCompany([aged(1, 'failure')])
    const world = aWorld(team, { now: NOW })
    for (const [i, answer] of answers.entries()) {
      const fault = refuses(team.runs, answer === 'empty' ? jobs(0, []) : status(502))
      const { asked } = await importOf(team, { fault, like: world, now: NOW + i * DAY })
      expect(asked).toBeGreaterThan(0)
    }
    const later = (days: number) => importOf(team, { like: world, now: NOW + (answers.length + days) * DAY })
    const next = await later(0)
    expect([next.exit, next.asked, next.jobs.size]).toEqual([EXIT.done, 1, 1])
    expect((await later(1)).asked).toBe(0)
  })
  test('the same if it was repeated in between, because the list then also lacks the jobs of the attempt before', async () => {
    const attempts = [NOW - DAY, NOW + HOUR].map((started, i) => ({
      started,
      jobs: [aTrueJob({ id: i + 1, ready: started, conclusion: 'failure' })],
    }))
    const team = aCompany([aTrueRun({ created: NOW - DAY, attempts })])
    const { world } = await importOf(team, { fault: refuses(team.runs, status(502)) })
    for (const days of [1, 2]) {
      await importOf(team, { fault: refuses(team.runs, jobs(0, [])), like: world, now: NOW + days * DAY })
    }
    expect((await importOf(team, { like: world, now: NOW + 3 * DAY })).jobs.size).toBe(2)
  })
  test.each([
    ['an empty list', jobs(0, [])],
    ['a job that has not ended', jobs(1, [aRow(1, { run_id: 900_001, status: 'in_progress', conclusion: null })])],
  ])('%s, and then errors every day: only the first one is a failure', async (_, answer) => {
    const team = aCompany([aged(1)])
    const first = await importOf(team, { fault: refuses(team.runs, answer) })
    const others = []
    for (const days of [1, 2, 3]) {
      const fault = refuses(team.runs, status(502))
      others.push(await importOf(team, { fault, like: first.world, now: NOW + days * DAY }))
    }
    expect([first, ...others].map(({ exit }) => exit)).toEqual([EXIT.done, EXIT.failed, EXIT.done, EXIT.done])
    const [once, ...again] = others
    expect(once?.err).toContain(firstTime('1 run'))
    for (const { asked, err, out } of again) {
      expect([asked, err]).toEqual([1, ''])
      expect(out).toContain(stillMissing('1 run'))
    }
  })
  test.each([
    ['its job was running then', undefined],
    ['it had no job then', jobs(0, [])],
  ])('what an import read before the run had ended does not count: %s', async (_, before) => {
    const created = NOW - DAY
    const run = aTrueRun({
      created,
      attempts: [{ started: created, jobs: [aTrueJob({ ready: created, end: NOW + 5 * HOUR })] }],
    })
    const fault = before && refuses([run], before)
    const first = await importOf(aCompany([run]), { ...(fault && { fault }) })
    const next = await importOf(aCompany([run]), { ...(fault && { fault }), like: first.world, now: NOW + HOUR })
    const empty = { fault: refuses([run], jobs(0, [])) }
    const ended = await importOf(aCompany([run]), { ...empty, like: first.world, now: NOW + 6 * HOUR })
    const last = await importOf(aCompany([run]), { like: first.world, now: NOW + 7 * HOUR })
    expect([first, next, ended, last].map(({ asked }) => asked)).toEqual([1, 1, 1, 1])
    expect([...last.jobs.values()].map(({ status: state }) => state)).toEqual(['completed'])
  })
})

test('the last attempt was skipped as a whole: the jobs of the attempts before are saved', async () => {
  const [created, again] = [NOW - 2 * DAY, NOW - DAY]
  const run = aTrueRun({
    created,
    attempts: [
      { started: created, jobs: [1, 2].map((id) => aTrueJob({ id, ready: created, conclusion: 'failure' })) },
      { started: again, jobs: [3, 4].map((id) => aTrueJob({ id, ready: again, conclusion: 'skipped' })) },
    ],
  })
  const first = await importOf(aCompany([run]))
  expect([first.exit, first.asked, first.runs.get(run.id)?.conclusion]).toEqual([EXIT.done, 1, 'skipped'])
  expect([...first.jobs.keys()]).toEqual([1, 2, 3, 4])
  const next = await importOf(aCompany([run]), { like: first.world, now: NOW + HOUR })
  expect(next.asked).toBe(0)
})
test('the same without a row for the skipped jobs: nothing is missing', async () => {
  const [created, again] = [NOW - 2 * DAY, NOW - DAY]
  const failed = aTrueJob({ ready: created, conclusion: 'failure' })
  const run = aTrueRun({
    created,
    attempts: [
      { started: created, jobs: [failed] },
      { started: again, jobs: [aTrueJob({ id: 2, ready: again, conclusion: 'skipped' })] },
    ],
  })
  const { asked, runs: saved } = await importOf(aCompany([run]), {
    fault: refuses([run], jobs(1, [rawJob(run, 0, failed, NOW)])),
  })
  expect([asked, saved.get(run.id)?.conclusion]).toEqual([1, 'skipped'])
  expect(saved.get(run.id)).not.toHaveProperty('jobs')
})

test('a run that GitHub deletes before its jobs could be read is saved without them', async () => {
  const team = aCompany([...runs])
  const world: TestWorld = aWorld(team, {
    now: NOW,
    fault: (request) => {
      if (isAboutRun(second, request)) team.runs = team.runs.filter((run) => run !== second)
      return undefined
    },
  })
  expect(await runImport(world, ['acme/shop'], {})).toBe(EXIT.done)
  expect(world.printed.out).toContain('\nGitHub deleted 1 run before its jobs could be read.\n')
  expect(savedOf(world, SHOP).runs.get(second.id)?.jobs).toBe(null)
  // nobody can read more of this day
  expect(contentOf(world.archive).get(SHOP)?.reads.at(-1)?.to).toBe('2026-12-30T14:00:00Z')
})
test('1.6: if it had not ended when it was listed, it cannot go on either, so only its day stays out of the report', async () => {
  const all = steadyRuns(SHOP, NOW - 10 * DAY, NOW + 20 * DAY, 5 * HOUR)
  const last = all.findLast(({ created }) => created < NOW)
  if (!last) throw new Error('no run')
  const open = {
    ...last,
    attempts: [{ started: last.created, jobs: [aTrueJob({ ready: last.created, end: NOW + HOUR })] }],
  }
  const team = aCompany(all.map((run) => (run === last ? open : run)))
  const first = await importOf(team, {
    fault: (request) => {
      if (isAboutRun(open, request)) team.runs = team.runs.filter((run) => run !== open)
      return undefined
    },
  })
  const now = NOW + 20 * DAY
  const next = await importOf(team, { like: first.world, now })
  expect([first.exit, next.exit]).toEqual([EXIT.done, EXIT.done])
  const { left } = await reportOf(first.world, now, '2026-12-21', '2027-01-18')
  expect(left).toEqual([['2026-12-30', 'jobs missing']])
})
