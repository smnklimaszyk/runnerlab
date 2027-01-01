import type { Ms } from '../core/contract.ts'
import { cleanName } from '../core/names.ts'

// The only code that talks to GitHub. It can only read: GET, https://api.github.com and nothing else. One request at a
// time, as GitHub's documentation asks (https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api).

const HOST = 'https://api.github.com'
const TOKENS = 'https://github.com/settings/personal-access-tokens'
const API_VERSION = '2026-03-10'
const SECOND = 1000
/** GitHub itself ends a request after 10 seconds. */
const TIMEOUT = 40 * SECOND
/** After a fault it waits 1, 2, 4, 8, 16 and 32 seconds, unless a request asks for fewer tries. */
const RETRIES = 6
/** After "too many requests in a short time" it waits 1, 2, 4 and 8 minutes, unless GitHub names a time. */
const PAUSES = 4
const REDIRECTS = 5
/** GitHub tells its time in whole seconds, and an answer needs a moment to arrive. */
const MARGIN = 2 * SECOND
/** The time of a request is only for estimates: one during which the computer slept must not make them absurd. */
const FASTEST = 50
const SLOWEST = 30 * SECOND

export type ProblemKind = 'refused' | 'forbidden' | 'not found' | 'outdated' | 'unavailable' | 'unexpected'

/** A message for the user. It never contains a part of the token. */
export class GitHubProblem extends Error {
  readonly kind: ProblemKind
  constructor(kind: ProblemKind, message: string) {
    super(message)
    this.kind = kind
  }
}

export interface Limit {
  limit: number
  remaining: number
  reset: Ms
}

export interface ClientOptions {
  token: string
  /** Reads the login again after GitHub refused the token, because the login of `gh` expires. */
  renew?: () => Promise<string | null>
  fetch: typeof fetch
  now(): Ms
  sleep(ms: Ms): Promise<void>
  version: string
  onWait?(until: Ms, why: 'limit' | 'pause' | 'no answer'): void
  signal?: AbortSignal
}

export interface Client {
  /** `retries`: how often it asks again after a fault that may pass. */
  get(path: string, query?: Readonly<Record<string, string | number>>, retries?: number): Promise<unknown>
  /** What GitHub said last about the requests of this hour. */
  limit(): Limit | null
  /** The time at GitHub. The clock of this computer can be wrong. */
  now(): Ms
  /** How long a request takes on average. */
  perRequest(): Ms
}

/** Requests of every hour that are left for other tools. */
export const reserveOf = (limit: number) => Math.min(1000, Math.floor(limit / 5))

/** The reason why a text cannot be a token, or null. Node would print such a token in its own error message. */
export function checkToken(token: string): string | null {
  if (token === '') return 'It is empty.'
  if (/[\r\n]/.test(token)) return 'It contains a line break.'
  if (/\s/.test(token)) return 'It contains a space.'
  if (!/^[\x21-\x7e]+$/.test(token)) return 'It contains characters that no token has.'
  return null
}

export function createClient(options: ClientOptions): Client {
  let token = options.token
  const isLogin = options.renew !== undefined
  let limit: Limit | null = null
  /** So much more shows GitHub's clock than ours. */
  let ahead = 0
  let requests = 0
  let spent = 0

  const now = () => options.now() + ahead
  const wait = async (until: Ms, why: 'limit' | 'pause' | 'no answer') => {
    options.onWait?.(until, why)
    await options.sleep(until - now())
  }

  /** One request. A text is a fault that may pass: no connection, an error of the server, half an answer. */
  const send = async (url: URL): Promise<{ response: Response; body: unknown } | string> => {
    const signals = [AbortSignal.timeout(TIMEOUT), ...(options.signal ? [options.signal] : [])]
    // nobody can set this clock while the request runs
    const begin = performance.now()
    try {
      const response = await options.fetch(url, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.any(signals),
        headers: {
          accept: 'application/vnd.github+json',
          authorization: `Bearer ${token}`,
          'user-agent': `runnerlab/${options.version}`,
          'x-github-api-version': API_VERSION,
        },
      })
      limit = limitOf(response.headers) ?? limit
      if (response.status >= 500) return `status ${response.status}`
      const text = await response.text()
      return { response, body: response.ok ? JSON.parse(text) : parseOrNull(text) }
    } catch (error) {
      options.signal?.throwIfAborted()
      return reasonOf(error)
    } finally {
      // the computer can have slept meanwhile
      spent += Math.min(SLOWEST, performance.now() - begin)
      requests++
    }
  }

  const get: Client['get'] = async (path, query = {}, retries = RETRIES) => {
    // the messages name this one, because nobody knows the address behind a redirect
    const asked = new URL(path, HOST)
    for (const [name, value] of Object.entries(query)) asked.searchParams.set(name, String(value))
    let url = asked
    let faults = 0
    let pauses = 0
    let redirects = 0
    let renewed = false
    for (;;) {
      options.signal?.throwIfAborted()
      if (limit && limit.remaining <= reserveOf(limit.limit) && limit.reset + MARGIN > now()) {
        await wait(limit.reset + MARGIN, 'limit')
      }
      const answer = await send(url)
      if (typeof answer === 'string') {
        if (faults === retries) {
          const message = `GitHub does not answer, or only with errors (${answer}). Try again later.`
          throw new GitHubProblem('unavailable', message)
        }
        await wait(now() + SECOND * 2 ** faults++, 'no answer')
        continue
      }
      const { response, body } = answer
      const date = Date.parse(response.headers.get('date') ?? '')
      if (!Number.isNaN(date)) ahead = date - options.now()
      if (response.ok) return body

      if ([301, 302, 307, 308].includes(response.status)) {
        const target = URL.parse(response.headers.get('location') ?? '', url.href)
        if (target?.origin !== HOST || ++redirects > REDIRECTS) {
          throw new GitHubProblem('unexpected', 'GitHub sent the program to another address. It did not go there.')
        }
        url = target
        continue
      }

      if (response.status === 401) {
        const next = renewed ? null : ((await options.renew?.()) ?? null)
        if (next === null || next === token || checkToken(next) !== null) {
          throw refused(isLogin)
        }
        token = next
        renewed = true
        continue
      }

      if (response.status === 403 || response.status === 429) {
        const pause = pauseAfter(response, body, limit, pauses, now())
        if (!pause) throw forbidden(asked, response)
        if (pauses++ === PAUSES) {
          throw new GitHubProblem('unavailable', 'GitHub still says that there are too many requests. Try again later.')
        }
        await wait(pause.until, pause.why)
        continue
      }

      throw response.status === 404 ? notFound(asked, isLogin) : other(response.status, body)
    }
  }

  const perRequest = () => Math.max(FASTEST, spent / Math.max(1, requests))
  return { get, limit: () => limit, now, perRequest }
}

/** Why there is no answer. `fetch` itself only says that it failed, the reason is in the last of its causes. */
function reasonOf(error: unknown): string {
  let last = error
  // not without end, because causes can form a circle
  for (let i = 0; i < 10 && last instanceof Error && last.cause instanceof Error; i++) last = last.cause
  if (!(last instanceof Error)) return String(last)
  const text = last.message || ('code' in last ? String(last.code) : last.name)
  return cleanName(text).slice(0, 300)
}

function limitOf(headers: Headers): Limit | null {
  const [limit, remaining, reset] = ['limit', 'remaining', 'reset'].map((name) => {
    const value = headers.get(`x-ratelimit-${name}`)
    return value !== null && /^\d+$/.test(value) ? Number(value) : null
  })
  if (limit == null || remaining == null || reset == null) return null
  return { limit, remaining, reset: reset * SECOND }
}

function parseOrNull(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

const messageOf = (body: unknown): string =>
  typeof body === 'object' && body !== null && 'message' in body && typeof body.message === 'string'
    ? cleanName(body.message).slice(0, 300)
    : ''

/** How long to wait after 403 or 429, in the order of GitHub's documentation, or null if waiting does not help. */
function pauseAfter(
  response: Response,
  body: unknown,
  limit: Limit | null,
  pauses: number,
  now: Ms,
): { until: Ms; why: 'limit' | 'pause' } | null {
  const after = Number(response.headers.get('retry-after') ?? Number.NaN)
  if (after >= 0) return { until: now + after * SECOND, why: 'pause' }
  if (limit?.remaining === 0) return { until: Math.max(now, limit.reset) + MARGIN, why: 'limit' }
  if (response.status === 429 || /rate limit|abuse/i.test(messageOf(body))) {
    return { until: now + 60 * SECOND * 2 ** pauses, why: 'pause' }
  }
  return null
}

/** What a path is about, in words for the user. */
const placeOf = (url: URL) => decodeURIComponent(/^\/repos\/([^/]+\/[^/]+)/.exec(url.pathname)?.[1] ?? url.pathname)

function forbidden(url: URL, response: Response): GitHubProblem {
  const place = cleanName(placeOf(url))
  const signOn = response.headers.get('x-github-sso')
  if (signOn !== null) {
    const link = URL.parse(/url=(\S+)/.exec(signOn)?.[1] ?? '')
    const where =
      link?.origin === 'https://github.com'
        ? `Open this page, authorise the token and start again: ${link.href}`
        : 'Authorise the token on github.com under Settings, Developer settings, and start again.'
    return new GitHubProblem(
      'forbidden',
      `The organisation of ${place} demands single sign-on for this token. ${where}`,
    )
  }
  const accepted = cleanName(response.headers.get('x-accepted-github-permissions') ?? '').replaceAll('=', ': ')
  return new GitHubProblem(
    'forbidden',
    `GitHub does not let this token read ${place}. It needs the permissions "Actions: read" and "Metadata: read"` +
      `${accepted && ` (GitHub asks for ${accepted})`}. An organisation may also have to approve the token first.`,
  )
}

function refused(isLogin: boolean): GitHubProblem {
  const what = isLogin
    ? 'the login of gh. It has expired or was revoked. Run gh auth login.'
    : `this token. It is wrong, has expired or was revoked. Renew it, or create a new one: ${TOKENS}`
  return new GitHubProblem('refused', `GitHub does not accept ${what}`)
}

/** GitHub gives the same answer for a wrong name and for a repository that the token may not see. */
function notFound(url: URL, isLogin: boolean): GitHubProblem {
  const why = isLogin
    ? 'or the login of gh may not see it. Look at the name.'
    : 'or the token may not see it. Look at the name, at the repositories of the token, and whether the organisation ' +
      `has approved it: ${TOKENS}`
  return new GitHubProblem('not found', `GitHub does not find ${cleanName(placeOf(url))}, ${why}`)
}

function other(status: number, body: unknown): GitHubProblem {
  if (status === 410) {
    return new GitHubProblem('outdated', 'GitHub no longer serves this version of Runner Lab, please update.')
  }
  return new GitHubProblem(
    'unexpected',
    `GitHub answered with status ${status}: ${messageOf(body) || 'no reason given'}`,
  )
}
