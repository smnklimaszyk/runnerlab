// Loaded before the program (`node --import`): GitHub is then the invented one of these tests, with one fault.
import { inventCompany } from './company.ts'
import { createGitHub } from './server.ts'

const now = Date.now()
const company = inventCompany(5, { until: now, days: 12, pushesPerDay: 3 })
const github = createGitHub(company, { now: () => Date.now(), limit: 1_000_000 })

const answers: Record<string, () => Response> = {
  refused: () => Response.json({ message: 'Bad credentials' }, { status: 401 }),
  forbidden: () => Response.json({ message: 'Resource not accessible by personal access token' }, { status: 403 }),
  'no network': () => {
    throw new TypeError('fetch failed', { cause: new Error('getaddrinfo ENOTFOUND api.github.com') })
  },
}
const fault = answers[process.env['TEST_FAULT'] ?? '']

let requests = 0
globalThis.fetch = async (input, init) => {
  requests++
  // slow enough to press Ctrl+C in between
  if (process.env['TEST_SLOW']) await new Promise((resolve) => setTimeout(resolve, 30))
  if (requests > 20 && fault) return fault()
  const answer = await github.fetch(input, init)
  if (requests > 20 && process.env['TEST_FAULT'] === 'crash') {
    // a mistake in the program, with a message that contains everything
    Date.now = () => {
      throw new Error(`cannot send ${JSON.stringify(init?.headers)} ${new Headers(init?.headers).get('authorization')}`)
    }
  }
  return answer
}
