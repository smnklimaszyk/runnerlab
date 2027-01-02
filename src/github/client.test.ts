import { afterEach, describe, expect, test, vi } from 'vitest'
import type { Ms } from '../core/contract.ts'
import { checkToken, type ClientOptions, createClient, GitHubProblem } from './client.ts'

const start = Date.parse('2026-12-08T12:00:00Z')
const HOUR = 3_600_000
const TOKEN = 'github_pat_11AAAA0000secret'

interface Sent {
  url: string
  method: string | undefined
  headers: Headers
  redirect: string | undefined
}
type Answer = [status: number, body?: unknown, headers?: Record<string, string>] | Error

/** A client that gets these answers one after another, with a clock that only moves when it sleeps. */
function clientWith(answers: Answer[], options: Partial<ClientOptions> = {}) {
  const sent: Sent[] = []
  const slept: Ms[] = []
  const waits: string[] = []
  let now = start
  const left = [...answers]
  const client = createClient({
    token: TOKEN,
    version: '0.1.0',
    now: () => now,
    sleep: async (ms) => {
      await Promise.resolve()
      slept.push(ms)
      now += ms
    },
    fetch: async (input, init) => {
      await Promise.resolve()
      const url = input instanceof Request ? input.url : String(input)
      sent.push({ url, method: init?.method, headers: new Headers(init?.headers), redirect: init?.redirect })
      const answer = left.shift()
      if (!answer) throw new Error('the test has no more answers')
      if (answer instanceof Error) throw answer
      const [status, body = {}, headers = {}] = answer
      return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers })
    },
    onWait: (until, why) => waits.push(`${why} ${(until - start) / 1000}`),
    ...options,
  })
  return { client, sent, slept, waits }
}
const limits = (remaining: number, limit = 5000, seconds = 1800) => ({
  'x-ratelimit-limit': String(limit),
  'x-ratelimit-remaining': String(remaining),
  'x-ratelimit-reset': String(start / 1000 + seconds),
})
const problem = async (promise: Promise<unknown>): Promise<GitHubProblem> => {
  const error: unknown = await promise.then(
    () => new Error('there was no problem'),
    (reason: unknown) => reason,
  )
  if (!(error instanceof GitHubProblem)) throw error
  expect(`${error.message}${error.stack}`).not.toContain(TOKEN)
  return error
}

const dateOf = (time: Ms) => ({ date: new Date(time).toUTCString() })

afterEach(() => {
  vi.restoreAllMocks()
})

describe('a request', () => {
  test('only reads, only from api.github.com, and names the version of the interface', async () => {
    const { client, sent } = clientWith([[200, { id: 42 }]])
    expect(await client.get('/repos/acme/shop/actions/runs', { page: 2, created: '2026-12-03..2026-12-04' })).toEqual({
      id: 42,
    })
    expect(sent[0]?.url).toBe(
      'https://api.github.com/repos/acme/shop/actions/runs?page=2&created=2026-12-03..2026-12-04',
    )
    expect(sent[0]).toMatchObject({ method: 'GET', redirect: 'manual' })
    expect(Object.fromEntries(sent[0]?.headers ?? [])).toEqual({
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${TOKEN}`,
      'user-agent': 'runnerlab/0.1.0',
      'x-github-api-version': '2026-03-10',
    })
  })

  test.each([301, 302, 307, 308])('a redirect inside api.github.com is followed (status %d)', async (status) => {
    const location = 'https://api.github.com/repositories/42/actions/runs?page=2'
    const { client, sent } = clientWith([
      [status, {}, { location }],
      [200, []],
    ])
    expect(await client.get('/repos/acme/store/actions/runs')).toEqual([])
    expect(sent[1]?.url).toBe(location)
    expect(sent[1]?.headers.get('authorization')).toBe(`Bearer ${TOKEN}`)
  })

  test.each(['https://example.com/x', 'http://api.github.com/x', 'https://api.github.com:8443/x', '//example.com/x'])(
    'a redirect to %s is refused and gets no token',
    async (location) => {
      const { client, sent } = clientWith([
        [302, {}, { location }],
        [200, []],
      ])
      expect((await problem(client.get('/x'))).kind).toBe('unexpected')
      expect(sent).toHaveLength(1)
    },
  )

  test('a circle of redirects ends', async () => {
    const circle = Array.from({ length: 20 }, (): Answer => [301, {}, { location: 'https://api.github.com/x' }])
    expect((await problem(clientWith(circle).client.get('/x'))).kind).toBe('unexpected')
  })

  test('how long one takes is measured without the waits', async () => {
    let time = 0
    vi.spyOn(performance, 'now').mockImplementation(() => time)
    const answers = [
      { takes: 100, status: 502 },
      { takes: 300, status: 200 },
    ]
    const { client } = clientWith([], {
      fetch: () => {
        const { takes, status } = answers.shift() ?? { takes: 0, status: 500 }
        time += takes
        return Promise.resolve(new Response('{}', { status }))
      },
      sleep: (wait) => {
        time += wait
        return Promise.resolve()
      },
    })
    await client.get('/a')
    expect(client.perRequest()).toBe(200)
  })
  test.each([
    [0, 50],
    [51, 51],
    [90_000, 30_000],
  ])('one that takes %d ms counts as %d ms', async (takes, counts) => {
    let time = 0
    vi.spyOn(performance, 'now').mockImplementation(() => time)
    const { client } = clientWith([], {
      fetch: () => {
        time += takes
        return Promise.resolve(new Response('{}'))
      },
    })
    await client.get('/a')
    expect(client.perRequest()).toBe(counts)
  })
  test('one during which the computer slept changes the average only a little', async () => {
    let time = 0
    let requests = 0
    vi.spyOn(performance, 'now').mockImplementation(() => time)
    const { client } = clientWith([], {
      fetch: () => {
        time += ++requests === 50 ? 9 * HOUR : 400
        return Promise.resolve(new Response('{}'))
      },
    })
    for (let i = 0; i < 100; i++) await client.get('/a')
    expect(client.perRequest()).toBe((99 * 400 + 30_000) / 100)
  })
  test('before the first one there is no average, but a number', () => {
    expect(clientWith([]).client.perRequest()).toBe(50)
  })
})

describe('the clock of GitHub', () => {
  test('counts, and without a time in the answer that of this computer', async () => {
    const { client } = clientWith([
      [200],
      [200, {}, dateOf(start - 2 * HOUR)],
      [200, {}, { date: 'yesterday' }],
      [502, {}, dateOf(start + 9 * HOUR)],
      [200, {}, dateOf(start - 2 * HOUR + 1000)],
    ])
    expect(client.now()).toBe(start)
    await client.get('/a')
    expect(client.now()).toBe(start)
    await client.get('/b')
    expect(client.now()).toBe(start - 2 * HOUR)
    await client.get('/c')
    expect(client.now()).toBe(start - 2 * HOUR)
    // an error can come from a server between this computer and GitHub
    await client.get('/d')
    expect(client.now()).toBe(start - 2 * HOUR + 1000)
  })
  test.each([
    ['2 hours ahead', -2 * HOUR],
    ['3 days behind', 72 * HOUR],
  ])('this computer is %s: it waits until the new hour begins at GitHub', async (_, difference) => {
    const headers = { ...limits(0, 5000, difference / 1000 + 1800), ...dateOf(start + difference) }
    const { client, slept } = clientWith([
      [200, {}, headers],
      [200, {}, limits(4000)],
    ])
    await client.get('/a')
    await client.get('/b')
    expect(slept).toEqual([1_802_000])
    const refused = clientWith([[403, { message: 'API rate limit exceeded' }, headers], [200]])
    await refused.client.get('/a')
    expect(refused.slept).toEqual([1_802_000])
  })
})

describe('the limit', () => {
  test('a fifth of the limit stays for other tools, at most 1,000 requests', async () => {
    const { client, slept, waits } = clientWith([
      [200, {}, limits(1001)],
      [200, {}, limits(1000)],
      [200, {}, limits(4999)],
    ])
    await client.get('/a')
    await client.get('/b')
    expect(slept).toEqual([])
    await client.get('/c')
    expect(slept).toEqual([1_802_000])
    expect(waits).toEqual(['limit 1802'])
    expect(client.limit()).toEqual({ limit: 5000, remaining: 4999, reset: start + 1_800_000 })
  })
  test.each([
    [15_000, 1000],
    [1000, 200],
  ])('of %d requests %d stay', async (limit, stay) => {
    const { client, slept } = clientWith([[200, {}, limits(stay + 1, limit)], [200, {}, limits(stay, limit)], [200]])
    await client.get('/a')
    await client.get('/b')
    expect(slept).toEqual([])
    await client.get('/c')
    expect(slept).toEqual([1_802_000])
  })
  test('used up by another tool: it waits for the new hour', async () => {
    const { client, slept } = clientWith([
      [403, { message: 'API rate limit exceeded' }, limits(0)],
      [200, { ok: 1 }],
    ])
    expect(await client.get('/a')).toEqual({ ok: 1 })
    expect(slept).toEqual([1_802_000])
  })
  test('the new hour begins two seconds later than GitHub says, because it tells its time in whole seconds', async () => {
    const { client, slept } = clientWith([[200, {}, limits(0, 5000, -1)], [200, {}, limits(0, 5000, -1)], [200]])
    await client.get('/a')
    await client.get('/b')
    expect(slept).toEqual([1000])
    await client.get('/c')
    expect(slept).toEqual([1000])
  })
  test('after a pause it still leaves a fifth of the limit for other tools', async () => {
    const { client, waits } = clientWith([[429, {}, { ...limits(1000), 'retry-after': '90' }], [200]])
    await client.get('/a')
    expect(waits).toEqual(['pause 90', 'limit 1802'])
  })
  test('GitHub names a pause', async () => {
    const { client, slept, waits } = clientWith([
      [429, {}, { 'retry-after': '90' }],
      [200, { ok: 1 }],
    ])
    expect(await client.get('/a')).toEqual({ ok: 1 })
    expect(slept).toEqual([90_000])
    expect(waits).toEqual(['pause 90'])
  })
  test('a pause of 0 seconds is over at once', async () => {
    const { client, slept } = clientWith([
      [429, {}, { 'retry-after': '0' }],
      [200, { ok: 1 }],
    ])
    expect(await client.get('/a')).toEqual({ ok: 1 })
    expect(slept).toEqual([0])
  })
  test('an answer that says nothing about the limit does not change it', async () => {
    const { client } = clientWith([[200, {}, limits(4000)], [200]])
    await client.get('/a')
    await client.get('/b')
    expect(client.limit()?.remaining).toBe(4000)
  })
  test.each<[string, Answer]>([
    ['403 with a message', [403, { message: 'You have exceeded a secondary rate limit.' }, limits(3000)]],
    ['429 without a word', [429, '']],
  ])('too many requests in a short time, %s: it waits longer and longer, then gives up', async (_, answer) => {
    const { client, slept } = clientWith([answer, answer, answer, answer, answer])
    expect((await problem(client.get('/a'))).kind).toBe('unavailable')
    expect(slept).toEqual([60_000, 120_000, 240_000, 480_000])
  })
})

describe('faults', () => {
  test.each<[string, Answer]>([
    ['an error of the server', [502, '<html>']],
    ['no connection', new TypeError('fetch failed')],
    ['a cut answer', [200, '{"id": 4']],
  ])('%s: it tries again, later and later, then gives up', async (_, fault) => {
    const { client, slept } = clientWith([fault, fault, [200, { ok: 1 }]])
    expect(await client.get('/a')).toEqual({ ok: 1 })
    expect(slept).toEqual([1000, 2000])
    const for7 = clientWith(Array.from({ length: 7 }, () => fault))
    expect((await problem(for7.client.get('/a'))).kind).toBe('unavailable')
    expect(for7.slept).toEqual([1000, 2000, 4000, 8000, 16_000, 32_000])
  })

  test('a request can say how often it is tried again', async () => {
    const fault: Answer = [502, '<html>']
    const once = clientWith([fault, fault])
    expect((await problem(once.client.get('/a', {}, 1))).kind).toBe('unavailable')
    expect(once.slept).toEqual([1000])
    const { client } = clientWith([fault, [200, { ok: 1 }]])
    expect(await client.get('/a', {}, 1)).toEqual({ ok: 1 })
  })

  test.each<[string, Answer, string]>([
    ['an error of the server', [500, '<html>'], '(status 500)'],
    [
      'a certificate that Node does not know',
      new TypeError('fetch failed', { cause: new Error('self-signed certificate in certificate chain') }),
      '(self-signed certificate in certificate chain)',
    ],
    [
      'the proxy of a company refuses, which stands two causes deep',
      new TypeError('fetch failed', {
        cause: new Error('Request was cancelled.', { cause: new Error('Proxy response (407) !== 200') }),
      }),
      '(Proxy response (407) !== 200)',
    ],
    [
      'no address answers',
      new TypeError('fetch failed', { cause: Object.assign(new AggregateError([]), { code: 'ECONNREFUSED' }) }),
      '(ECONNREFUSED)',
    ],
    ['the time is over', new DOMException('The operation was aborted due to timeout', 'TimeoutError'), 'timeout)'],
  ])('%s: the message says so', async (_, fault, reason) => {
    const error = await problem(clientWith(Array.from({ length: 7 }, () => fault)).client.get('/a'))
    expect(error.message).toContain(reason)
  })

  test('causes in a circle end too', async () => {
    const [one, two] = [new Error('one'), new Error('two')]
    one.cause = two
    two.cause = one
    const error = await problem(clientWith(Array.from({ length: 7 }, () => one)).client.get('/a'))
    expect(error.message).toMatch(/\((one|two)\)/)
  })

  test('a request without an answer is ended, but later than GitHub ends it itself', async () => {
    const times: Ms[] = []
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((time) => {
      times.push(time)
      return AbortSignal.abort(new DOMException('no answer in time', 'TimeoutError'))
    })
    const { client, slept } = clientWith([], {
      fetch: async (_, init) => {
        await Promise.resolve()
        init?.signal?.throwIfAborted()
        return new Response('{}')
      },
    })
    expect((await problem(client.get('/a'))).message).toContain('(no answer in time)')
    expect(slept).toHaveLength(6)
    // GitHub needs up to 10 seconds
    for (const time of times) expect(time).toBeGreaterThan(15_000)
    for (const time of times) expect(time).toBeLessThan(120_000)
    expect(times).toHaveLength(7)
  })

  test('Ctrl+C ends a request and is no fault of the network', async () => {
    const stop = new AbortController()
    const { client, slept } = clientWith([], {
      signal: stop.signal,
      fetch: async (_, init) => {
        await Promise.resolve()
        stop.abort(new Error('stopped'))
        init?.signal?.throwIfAborted()
        return new Response('{}')
      },
    })
    await expect(client.get('/a')).rejects.toThrow('stopped')
    expect(slept).toEqual([])
  })
})

describe('refusals', () => {
  test('a refused token', async () => {
    const error = await problem(clientWith([[401, { message: 'Bad credentials' }]]).client.get('/a'))
    expect(error.kind).toBe('refused')
    expect(error.message).toBe(
      'GitHub does not accept this token. It is wrong, has expired or was revoked. Renew it, or create a new one: ' +
        'https://github.com/settings/personal-access-tokens',
    )
  })
  test('a refused login of gh', async () => {
    const { client } = clientWith([[401]], { renew: () => Promise.resolve(null) })
    expect((await problem(client.get('/a'))).message).toBe(
      'GitHub does not accept the login of gh. It has expired or was revoked. Run gh auth login.',
    )
  })
  test('a login that expired meanwhile is read again, once', async () => {
    const { client, sent } = clientWith([[401], [200, { ok: 1 }], [401]], {
      renew: async () => Promise.resolve('gho_new'),
    })
    expect(await client.get('/a')).toEqual({ ok: 1 })
    expect(sent.map(({ headers }) => headers.get('authorization'))).toEqual([`Bearer ${TOKEN}`, 'Bearer gho_new'])
    expect((await problem(client.get('/b'))).kind).toBe('refused')
  })
  test.each([[null], [TOKEN]])('the login is still the same or gone: %s', async (token) => {
    const { client, sent } = clientWith([[401]], { renew: async () => Promise.resolve(token) })
    expect((await problem(client.get('/a'))).kind).toBe('refused')
    expect(sent).toHaveLength(1)
  })
  test('GitHub refuses the new login too: it is not read again', async () => {
    let logins = 0
    const { client, sent } = clientWith([[401], [401], [401]], { renew: () => Promise.resolve(`gho_${++logins}`) })
    expect((await problem(client.get('/a'))).kind).toBe('refused')
    expect([logins, sent.length]).toEqual([1, 2])
  })
  test('a new login that cannot be a token is not sent', async () => {
    const { client, sent } = clientWith([[401], [200]], { renew: () => Promise.resolve('gho_new\nsecond') })
    const error = await problem(client.get('/a'))
    expect(error.kind).toBe('refused')
    expect(error.message).not.toContain('gho_new')
    expect(sent).toHaveLength(1)
  })
  test('single sign-on: the message says where to authorise the token', async () => {
    const url = 'https://github.com/orgs/acme/sso?authorization_request=A1B2'
    const error = await problem(clientWith([[403, {}, { 'x-github-sso': `required; url=${url}` }]]).client.get('/a'))
    expect(error.kind).toBe('forbidden')
    expect(error.message).toContain('single sign-on')
    expect(error.message).toContain(url)
  })
  test('single sign-on: an address outside GitHub is not shown', async () => {
    const answer: Answer = [403, {}, { 'x-github-sso': 'required; url=https://example.com/orgs' }]
    expect((await problem(clientWith([answer]).client.get('/a'))).message).not.toContain('example.com')
  })
  test('a missing right is named', async () => {
    const answer: Answer = [
      403,
      { message: 'Resource not accessible' },
      { 'x-accepted-github-permissions': 'actions=read' },
    ]
    const error = await problem(clientWith([answer]).client.get('/repos/acme/shop/actions/runs'))
    expect(error.kind).toBe('forbidden')
    expect(error.message).toContain('actions: read')
  })
  test('a refusal without a reason, or with a page instead of an answer', async () => {
    for (const body of ['', '<html>', 'null', '"no"', '{"message":7}']) {
      const { client } = clientWith([
        [403, body],
        [418, body],
      ])
      expect((await problem(client.get('/repos/acme/shop/actions/runs'))).message).toBe(
        'GitHub does not let this token read acme/shop. It needs the permissions "Actions: read" and "Metadata: read". ' +
          'An organisation may also have to approve the token first.',
      )
      expect((await problem(client.get('/a'))).message).toBe('GitHub answered with status 418: no reason given')
    }
  })
  test('a reason without end is cut', async () => {
    const error = await problem(clientWith([[418, { message: 'no '.repeat(5000) }]]).client.get('/a'))
    expect(error.message.length).toBeLessThan(400)
  })
  test.each([
    [404, 'not found'],
    [410, 'outdated'],
    [422, 'unexpected'],
  ] as const)('status %d is "%s" and is not tried again', async (status, kind) => {
    const { client, sent } = clientWith([[status, { message: 'red \u001B[31m' }]])
    const error = await problem(client.get('/a'))
    expect(error.kind).toBe(kind)
    expect(error.message).not.toContain('\u001B')
    expect(sent).toHaveLength(1)
  })
  test('a repository that is not found: its name can be wrong, or the token has no right to see it', async () => {
    const error = await problem(clientWith([[404]]).client.get('/repos/acme/shopp'))
    expect(error.message).toBe(
      'GitHub does not find acme/shopp, or the token may not see it. Look at the name, at the repositories of the ' +
        'token, and whether the organisation has approved it: https://github.com/settings/personal-access-tokens',
    )
    const { client } = clientWith([[404]], { renew: () => Promise.resolve(null) })
    expect((await problem(client.get('/repos/acme/shopp'))).message).toBe(
      'GitHub does not find acme/shopp, or the login of gh may not see it. Look at the name.',
    )
  })
  test('after a redirect the messages name the repository that was asked for', async () => {
    const location = 'https://api.github.com/repositories/42/actions/runs'
    const moved = (answer: Answer) =>
      problem(clientWith([[301, {}, { location }], answer]).client.get('/repos/acme/store/actions/runs'))
    expect((await moved([404])).message).toMatch(/^GitHub does not find acme\/store, or the token may not see it\./)
    expect((await moved([403])).message).toMatch(/^GitHub does not let this token read acme\/store\./)
  })
  test('an old version is told to update', async () => {
    const error = await problem(clientWith([[410]]).client.get('/a'))
    expect(error.message).toBe('GitHub no longer serves this version of Runner Lab, please update.')
  })
})

describe('what cannot be a token', () => {
  test.each([
    ['ghp_abc def', 'space'],
    ['ghp_abc\n', 'line break'],
    ['ghp_abc\r\nX: y', 'line break'],
    ['', 'empty'],
    ['ghp_äbc', 'characters'],
    ['ghp_\u0000', 'characters'],
  ])('%j', (token, reason) => {
    expect(checkToken(token)).toContain(reason)
    expect(checkToken(token)).not.toContain('abc')
  })
  test('all usual forms are fine', () => {
    for (const token of [TOKEN, 'ghp_16C7e42F', 'gho_x', 'ghs_a.b-c_d']) expect(checkToken(token)).toBe(null)
  })
})
