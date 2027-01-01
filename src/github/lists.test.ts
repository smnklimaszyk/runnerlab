import { describe, expect, test } from 'vitest'
import { type Company, inventCompany, type TrueRun } from '../../test/github/company.ts'
import { createGitHub, type GitHubOptions } from '../../test/github/server.ts'
import type { Ms } from '../core/contract.ts'
import { createClient, GitHubProblem } from './client.ts'
import { getRepository, isIncomplete, listJobs, listRuns, oldestRun, repositoriesOf, requiredChecks } from './lists.ts'

const DAY = 86_400_000
const now = Date.parse('2026-12-08T12:00:00Z')
const company = inventCompany(2, { until: now, days: 5, pushesPerDay: 20 })
const template = company.runs[0]
if (!template) throw new Error('the invented company has no runs')

/** A company whose first repository has one short run at each of these moments. */
const runsAt = (times: readonly Ms[]): Company => ({
  ...company,
  runs: times.map((created, i): TrueRun => {
    const attempts = [{ started: created, jobs: [] }]
    return { ...template, repository: 42, id: 1000 + i, number: i + 1, created, attempts }
  }),
})
function clientFor(invented: Company, options: Partial<GitHubOptions> = {}) {
  const github = createGitHub(invented, { now: () => now, ...options })
  const client = createClient({
    token: 'x',
    version: '0',
    fetch: github.fetch,
    now: () => now,
    sleep: async () => Promise.resolve(),
  })
  return { client, requests: github.requests }
}
const shop = { id: 42, name: 'acme/shop', private: true, defaultBranch: 'main' }
const ids = (rows: readonly { id: number }[]) => rows.map(({ id }) => id).toSorted((a, b) => a - b)
/** An invented GitHub that needs too long for pages with more rows than this, and then ends the request. */
const slowFor = (rows: number, path: RegExp): Partial<GitHubOptions> => ({
  fault: ({ url }) =>
    path.test(url.pathname) && Number(url.searchParams.get('per_page')) > rows
      ? new Response('<html>', { status: 502 })
      : undefined,
})
const sizesOf = (requests: readonly { url: URL }[]) => requests.map(({ url }) => url.searchParams.get('per_page'))

describe('repositories', () => {
  test('by name, also by a name that it had before', async () => {
    const { client } = clientFor(company)
    expect(await getRepository(client, 'acme/shop')).toEqual(shop)
    expect(await getRepository(client, 'acme/store')).toEqual(shop)
  })
  test('one that does not exist, or that the token may not see', async () => {
    const { client } = clientFor(company)
    await expect(getRepository(client, 'acme/secret')).rejects.toThrow('acme/secret')
  })
  test('of an organisation', async () => {
    const { client } = clientFor(company)
    expect((await repositoriesOf(client, 'acme')).map(({ name }) => name)).toEqual(['acme/shop', 'acme/api'])
  })
  test('of another person only the public ones, of oneself also the private ones', async () => {
    const { client } = clientFor(company)
    expect((await repositoriesOf(client, 'bob-example')).map(({ name }) => name)).toEqual(['acme/api'])
    for (const login of ['ann-example', 'Ann-Example']) {
      const fault = ({ url }: { url: URL }) => (url.pathname === '/user' ? Response.json({ login }) : undefined)
      const { client: ann } = clientFor(company, { fault })
      for (const name of ['ann-example', 'Ann-Example']) expect(await repositoriesOf(ann, name)).toHaveLength(2)
    }
  })
  test('of a person: the token of a workflow belongs to nobody, but an error of the server is one', async () => {
    const answers = (status: number) => ({
      fault: ({ url }: { url: URL }) => (url.pathname === '/user' ? new Response('{}', { status }) : undefined),
    })
    const { client } = clientFor(company, answers(403))
    expect((await repositoriesOf(client, 'ann-example')).map(({ name }) => name)).toEqual(['acme/api'])
    const fails = clientFor(company, answers(500))
    await expect(repositoriesOf(fails.client, 'ann-example')).rejects.toMatchObject({ kind: 'unavailable' })
  })
  test('an owner that does not exist, for example because somebody wrote only the name of a repository', async () => {
    const { client } = clientFor(company)
    const message = 'GitHub finds no owner with the name shop. Write a repository as owner/name.'
    await expect(repositoriesOf(client, 'shop')).rejects.toThrow(new GitHubProblem('not found', message))
  })
  test('of an owner with more than a page of them, also if GitHub leaves one out', async () => {
    const [first] = company.repositories
    if (!first) throw new Error('the invented company has no repositories')
    const repositories = Array.from({ length: 101 }, (_, i) => ({ ...first, id: i, name: `acme/r${i}`, before: [] }))
    const { client } = clientFor({ ...company, repositories }, { hides: ({ id }) => id === 7 })
    expect(ids(await repositoriesOf(client, 'acme'))).toEqual(ids(repositories).filter((id) => id !== 7))
  })
  test('names with odd characters cannot leave their place in the address', async () => {
    const { client, requests } = clientFor(company)
    await expect(getRepository(client, 'acme/../../user')).rejects.toThrow()
    expect(requests).toHaveLength(0)
  })
})

describe('1.7: lists of runs end after 1,000 rows', () => {
  const from = now - 2 * DAY
  const spread = (count: number, over: Ms) =>
    Array.from({ length: count }, (_, i) => from + Math.floor((i * over) / count))

  test('a day with 1,400 runs is divided, and every run comes once', async () => {
    const invented = runsAt(spread(1400, DAY))
    const { client } = clientFor(invented)
    const { runs, ...numbers } = await listRuns(client, shop, from, from + DAY)
    expect(ids(runs)).toEqual(ids(invented.runs))
    expect(numbers).toEqual({ counted: 1400, shown: 1400, hidden: [] })
  })
  test('a list of exactly 1,000 is divided too: nobody knows whether GitHub stopped counting there', async () => {
    const { client, requests } = clientFor(runsAt(spread(1000, DAY)))
    expect((await listRuns(client, shop, from, from + DAY)).runs).toHaveLength(1000)
    // the whole day and its two halves
    expect(new Set(requests.map(({ url }) => url.searchParams.get('created'))).size).toBe(3)
  })
  test('most runs in a few minutes', async () => {
    const invented = runsAt([...spread(100, DAY), ...spread(2600, 600_000)].toSorted((a, b) => a - b))
    const { client } = clientFor(invented)
    expect(ids((await listRuns(client, shop, from, from + DAY)).runs)).toEqual(ids(invented.runs))
  })
  test('the end does not belong to the time', async () => {
    const { client } = clientFor(runsAt([from - 1000, from, from + DAY - 1000, from + DAY]))
    expect(ids((await listRuns(client, shop, from, from + DAY)).runs)).toEqual([1001, 1002])
  })
  test('a time without runs needs one request', async () => {
    const { client, requests } = clientFor(runsAt([]))
    expect((await listRuns(client, shop, from, from + DAY)).runs).toEqual([])
    expect(requests).toHaveLength(1)
    expect(requests[0]?.url.searchParams.get('created')).toBe('2026-12-06T12:00:00Z..2026-12-07T11:59:59Z')
    expect(requests[0]?.url.searchParams.get('exclude_pull_requests')).toBe('true')
  })
  test.each([
    ['first', from],
    ['last', from + DAY - 1000],
  ])(
    '1,200 runs in the %s second: what GitHub shows is taken, and runs are only missing in this second',
    async (_, second) => {
      const { client } = clientFor(runsAt(Array.from({ length: 1200 }, () => second)))
      const { runs, ...numbers } = await listRuns(client, shop, from, from + DAY)
      expect(runs).toHaveLength(1000)
      const hidden = [{ from: second, to: second + 1000, counted: 1200, shown: 1000 }]
      expect(numbers).toEqual({ counted: 1200, shown: 1000, hidden })
    },
  )
  test('the list grows to more than 1,000 rows while it is read: then it is divided too', async () => {
    const invented = runsAt(spread(1010, DAY))
    const late = invented.runs.splice(0, 15)
    const { client } = clientFor(invented, {
      fault: (_, count) => {
        if (count === 5) invented.runs.unshift(...late)
        return undefined
      },
    })
    const { runs, hidden } = await listRuns(client, shop, from, from + DAY)
    expect([ids(runs), hidden]).toEqual([ids(invented.runs), []])
  })
  test('GitHub needs too long for 100 rows: it asks for ten at a time, and divides the time as before', async () => {
    const invented = runsAt(spread(1400, DAY))
    const { client, requests } = clientFor(invented, slowFor(50, /runs$/))
    const { runs, hidden } = await listRuns(client, shop, from, from + DAY)
    expect([ids(runs), hidden]).toEqual([ids(invented.runs), []])
    // of the whole time only the first page, and of both halves 70 pages; every time two tries with 100
    const inTens = (pages: number) => ['100', '100', ...Array.from({ length: pages }, () => '10')]
    expect(sizesOf(requests)).toEqual([1, 70, 70].flatMap(inTens))
  })
  test('GitHub does not answer: the time is not divided, and the import does not wait for hours', async () => {
    const { client, requests } = clientFor(runsAt(spread(1400, DAY)), {
      fault: (_, count) => (count > 1 ? new Response('', { status: 502 }) : undefined),
    })
    await expect(listRuns(client, shop, from, from + DAY)).rejects.toMatchObject({ kind: 'unavailable' })
    // the first page of the whole time, and then for its first half two tries with 100 rows and seven with ten
    expect(requests).toHaveLength(1 + 2 + 7)
  })
})

describe('GitHub counts more runs than it shows', () => {
  const from = now - 2 * DAY
  const spread = (count: number) =>
    runsAt(Array.from({ length: count }, (_, i) => from + Math.floor((i * DAY) / count)))

  test('one is missing on the first page: all pages are read, twice, and it is taken as it is', async () => {
    const invented = spread(870)
    const hidden = invented.runs.at(-10)?.id
    const { client, requests } = clientFor(invented, { hides: ({ id }) => id === hidden })
    const { runs, ...numbers } = await listRuns(client, shop, from, from + DAY)
    expect(ids(runs)).toEqual(ids(invented.runs).filter((id) => id !== hidden))
    expect(numbers).toEqual({
      counted: 870,
      shown: 869,
      hidden: [{ from, to: from + DAY, counted: 870, shown: 869 }],
    })
    const pages = Array.from({ length: 9 }, (_, i) => String(i + 1))
    expect(requests.map(({ url }) => url.searchParams.get('page'))).toEqual([...pages, ...pages])
  })
  test('nothing is missing: it is read once, and no page behind the last one', async () => {
    const { client, requests } = clientFor(spread(200))
    await listRuns(client, shop, from, from + DAY)
    expect(requests).toHaveLength(2)
  })
  test.each([
    [100, 10, false],
    [100, 11, true],
    [550, 11, false],
    [550, 12, true],
  ])('of %d runs %d are missing: that is too much: %s', async (count, missing, isMuch) => {
    const { client } = clientFor(spread(count), { hides: ({ id }) => Number(id) < 1000 + missing })
    const { hidden, ...rest } = await listRuns(client, shop, from, from + DAY)
    expect(hidden).toEqual([{ from, to: from + DAY, counted: count, shown: count - missing }])
    expect(hidden.some(isIncomplete)).toBe(isMuch)
    expect([rest.counted, rest.shown, rest.runs.length]).toEqual([count, count - missing, count - missing])
  })
  test.each([
    ['first', [1, 9]],
    ['second', [10, 18]],
  ] as const)('only the %s reading shows a single page: the other one counts', async (_, [first, last]) => {
    const invented = spread(870)
    let request = 0
    const { client } = clientFor(invented, {
      fault: (_request, count) => {
        request = count
        return undefined
      },
      // the reading that is good misses one too, so that there is a second one
      hides: ({ id }) => id === 1500 || (request > first && request <= last),
    })
    const { runs, ...numbers } = await listRuns(client, shop, from, from + DAY)
    expect(ids(runs)).toEqual(ids(invented.runs).filter((id) => id !== 1500))
    expect(numbers).toMatchObject({ counted: 870, shown: 869 })
  })
  test('each reading misses another one: together they have all', async () => {
    const invented = spread(150)
    let request = 0
    const { client } = clientFor(invented, {
      fault: (_, count) => {
        request = count
        return undefined
      },
      hides: ({ id }) => id === (request <= 2 ? 1010 : 1120),
    })
    expect(ids((await listRuns(client, shop, from, from + DAY)).runs)).toEqual(ids(invented.runs))
  })
  test.each([2, 3, 5, 9])('a run is deleted before page %d is read: none of the others is lost', async (page) => {
    const invented = spread(850)
    const { client } = clientFor(invented, {
      fault: (_, count) => {
        if (count === page) invented.runs.pop()
        return undefined
      },
    })
    const { runs, hidden } = await listRuns(client, shop, from, from + DAY)
    expect(ids(runs)).toEqual(expect.arrayContaining(ids(invented.runs)))
    expect(hidden).toEqual([])
  })
})

describe('jobs and the rest', () => {
  test('181 jobs need two pages, and jobs of all attempts come', async () => {
    const job = template.attempts[0]?.jobs[0]
    if (!job) throw new Error('no job')
    const jobs = Array.from({ length: 180 }, (_, i) => ({ ...job, id: i + 1 }))
    const attempts = [
      { started: template.created, jobs },
      { started: template.created, jobs: [{ ...job, id: 999 }] },
    ]
    const { client, requests } = clientFor({ ...company, runs: [{ ...template, repository: 42, attempts }] })
    const list = await listJobs(client, shop, template.id)
    expect(ids(list?.jobs ?? [])).toEqual([...jobs.map(({ id }) => id), 999])
    expect(list?.counted).toBe(181)
    expect(requests).toHaveLength(2)
    expect(requests[0]?.url.searchParams.get('filter')).toBe('all')
  })
  /** A company with one run that has so many jobs. Their ids begin with 1. */
  const withJobs = (count: number): Company => {
    const job = template.attempts[0]?.jobs[0]
    if (!job) throw new Error('no job')
    const jobs = Array.from({ length: count }, (_, i) => ({ ...job, id: i + 1 }))
    return { ...company, runs: [{ ...template, repository: 42, attempts: [{ started: template.created, jobs }] }] }
  }
  describe('GitHub counts more jobs than it shows', () => {
    test('one is missing on the first page: all pages are read, twice, and it is taken as it is', async () => {
      const { client, requests } = clientFor(withJobs(250), { hides: ({ id }) => id === 7 })
      const list = await listJobs(client, shop, template.id)
      expect([list?.jobs.length, list?.counted]).toEqual([249, 250])
      expect(requests).toHaveLength(6)
    })
    test('the second reading shows all', async () => {
      let request = 0
      const { client } = clientFor(withJobs(250), {
        fault: (_, count) => {
          request = count
          return undefined
        },
        hides: () => request === 2,
      })
      expect((await listJobs(client, shop, template.id))?.jobs).toHaveLength(250)
    })
    test('each reading misses another one: together they have all', async () => {
      let request = 0
      const { client } = clientFor(withJobs(4), {
        fault: (_, count) => {
          request = count
          return undefined
        },
        hides: ({ id }) => id === request,
      })
      const list = await listJobs(client, shop, template.id)
      expect([list?.jobs.length, list?.counted]).toEqual([4, 4])
    })
  })
  describe('GitHub gives no answer for the jobs of a run', () => {
    test('because 100 are too many: it asks for ten at a time', async () => {
      const { client, requests } = clientFor(withJobs(256), slowFor(50, /jobs$/))
      const list = await listJobs(client, shop, template.id)
      expect(ids(list?.jobs ?? [])).toEqual(Array.from({ length: 256 }, (_, i) => i + 1))
      expect(sizesOf(requests)).toEqual(['100', '100', ...Array.from({ length: 26 }, () => '10')])
    })
    test.each([
      ['it waits a minute for it', undefined, 2 + 7],
      ['it shows those of other runs', 'short', 2 + 2],
      ['it did not show them before either', 'none', 1],
    ] as const)('whatever is asked: %s', async (_, patience, count) => {
      const { client, requests } = clientFor(withJobs(256), slowFor(0, /jobs$/))
      const list = listJobs(client, shop, template.id, patience)
      await expect(list).rejects.toMatchObject({ kind: 'unavailable' })
      expect(requests).toHaveLength(count)
    })
    test('it did not show them before, and now it does: all pages are read', async () => {
      const { client, requests } = clientFor(withJobs(25), slowFor(50, /jobs$/))
      expect((await listJobs(client, shop, template.id, 'none'))?.jobs).toHaveLength(25)
      expect(sizesOf(requests)).toEqual(['10', '10', '10'])
    })
    test('because the token may not read them: fewer rows do not help', async () => {
      const { client, requests } = clientFor(withJobs(256), { fault: () => new Response('{}', { status: 403 }) })
      await expect(listJobs(client, shop, template.id)).rejects.toMatchObject({ kind: 'forbidden' })
      expect(requests).toHaveLength(1)
    })
  })
  test('jobs of a run that GitHub has deleted', async () => {
    const { client, requests } = clientFor({ ...company, runs: [] })
    expect(await listJobs(client, shop, 1)).toBe(null)
    expect(requests.map(({ url }) => `${url.pathname}${url.search}`)).toEqual([
      '/repos/acme/shop/actions/runs/1/jobs?filter=all&per_page=100&page=1',
      '/repos/acme/shop/actions/runs/1?exclude_pull_requests=true',
    ])
  })
  test.each([
    ['its jobs', /jobs$/, [403]],
    ['the run', /runs\/\d+$/, [404, 403]],
  ])('GitHub refuses to show %s: that is no deleted run either', async (_, path, statuses) => {
    const { client } = clientFor(
      { ...company, runs: [] },
      {
        fault: ({ url }, count) =>
          path.test(url.pathname) ? new Response('{}', { status: statuses[count - 1] ?? 200 }) : undefined,
      },
    )
    await expect(listJobs(client, shop, 1)).rejects.toMatchObject({ kind: 'forbidden' })
  })
  test('GitHub does not find the jobs of a run that it still has: that is no deleted run', async () => {
    const { client } = clientFor(
      { ...company, runs: [{ ...template, repository: 42 }] },
      { fault: ({ url }) => (url.pathname.endsWith('/jobs') ? new Response('{}', { status: 404 }) : undefined) },
    )
    const message = 'GitHub does not find these jobs.'
    await expect(listJobs(client, shop, template.id)).rejects.toMatchObject({ kind: 'unavailable', message })
  })
  test('required checks come from the rules of the default branch', async () => {
    const { client } = clientFor(company)
    expect(await requiredChecks(client, shop)).toEqual(['build', 'coverage'])
    expect(await requiredChecks(client, { ...shop, id: 43, name: 'acme/api' })).toEqual([])
  })
  test('the names of required checks are cleaned like those of the jobs', async () => {
    const [first] = company.repositories
    if (!first) throw new Error('the invented company has no repositories')
    const { client } = clientFor({ ...company, repositories: [{ ...first, requiredChecks: ['👷\u200D♂️ test'] }] })
    expect(await requiredChecks(client, shop)).toEqual(['👷♂️ test'])
  })
  test.each([403, 404])('without the right to read rules (%d) there are none', async (status) => {
    const { client } = clientFor(company, { fault: () => new Response('{}', { status }) })
    expect(await requiredChecks(client, shop)).toEqual([])
  })
  describe('since when GitHub has runs', () => {
    const all = { from: now - 400 * DAY, to: now }
    /** So many runs of one workflow, `every` ms apart, and the last one now. The first one has this number. */
    const steady = (count: number, every: Ms, first = 1): TrueRun[] =>
      runsAt(Array.from({ length: count }, (_, i) => now - (count - 1 - i) * every)).runs.map((run) => ({
        ...run,
        number: first + run.number - 1,
      }))
    const oldOne = (days: number, number: number) =>
      ({ ...steady(1, 0, number)[0], id: number, created: now - days * DAY }) as TrueRun
    const beginning = async (runs: TrueRun[]) => {
      const { client, requests } = clientFor({ ...company, runs })
      const found = await oldestRun(client, shop, all)
      // GitHub stops counting here
      if (found) expect(found.runs).toBe(Math.min(40_000, runs.length))
      return found && { days: (now - found.created) / DAY, deleted: found.deleted, requests: requests.length }
    }
    test('none', async () => {
      expect(await beginning([])).toBe(null)
    })
    test('how many of its workflow were there before, and GitHub does not have any more', async () => {
      expect(await beginning(steady(181, DAY / 2, 5001))).toEqual({ days: 90, deleted: 5000, requests: 2 })
      expect(await beginning(steady(181, DAY / 2))).toEqual({ days: 90, deleted: 0, requests: 2 })
    })
    test('a single old run that GitHub left over is no beginning', async () => {
      const runs = [oldOne(395, 7), ...steady(180, DAY / 2, 5001)]
      expect(await beginning(runs)).toEqual({ days: 89.5, deleted: 4999, requests: 2 })
    })
    test('of a last page with one run the page before is read too', async () => {
      const runs = [oldOne(395, 7), ...steady(100, DAY / 2, 5001)]
      expect(await beginning(runs)).toEqual({ days: 49.5, deleted: 4999, requests: 3 })
    })
    test('a repository in which little happened at first has lost nothing', async () => {
      const runs = [oldOne(300, 1), oldOne(200, 2), ...steady(20, DAY, 3)]
      expect(await beginning(runs)).toEqual({ days: 19, deleted: 0, requests: 2 })
    })
    test('a repository in which something happens every second month', async () => {
      expect(await beginning(steady(5, 60 * DAY, 8))).toEqual({ days: 240, deleted: 7, requests: 2 })
    })
    test('runs that are exactly 30 days apart follow each other', async () => {
      expect((await beginning([oldOne(49 + 30, 9), ...steady(50, DAY, 10)]))?.days).toBe(79)
      expect((await beginning([oldOne(49 + 31, 9), ...steady(50, DAY, 10)]))?.days).toBe(49)
    })
    test.each([
      ['nothing older', []],
      ['a few old ones', [oldOne(395, 1), oldOne(300, 2)]],
    ])(
      'more runs than a list can have, with %s: the time is halved until it has only the first of them',
      async (_, old) => {
        // one every 3 minutes, so that the first of them are 90 days old
        const found = await beginning([...old, ...steady(43_201, 180_000, 5001)])
        expect(found).toMatchObject({ days: 90, deleted: 5000 - old.length })
        expect(found?.requests).toBeLessThan(20)
      },
    )
  })
  test('an answer in an unexpected form names the field, not its content', async () => {
    const { client } = clientFor(company, {
      fault: () => Response.json({ total_count: 1, workflow_runs: [{ id: 'secret' }] }),
    })
    await expect(listRuns(client, shop, now - DAY, now)).rejects.toThrow('workflow_runs.0.id')
    await expect(listRuns(client, shop, now - DAY, now)).rejects.not.toThrow('secret')
  })
})
