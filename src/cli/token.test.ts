import { describe, expect, test } from 'vitest'
import { EXIT, Problem } from './problems.ts'
import { getToken } from './token.ts'

interface Asked {
  questions: string[]
  logins: number
}
function aPlace(
  env: Record<string, string>,
  answer?: string,
  login: string | null = 'gho_login',
): [Parameters<typeof getToken>[0], Asked] {
  const asked: Asked = { questions: [], logins: 0 }
  const ask = (question: string) => {
    asked.questions.push(question)
    return Promise.resolve(answer ?? '')
  }
  const ghToken = () => {
    asked.logins++
    return Promise.resolve(login)
  }
  return [
    { env, platform: 'linux', terminal: answer === undefined ? null : { ask, columns: () => 80 }, ghToken },
    asked,
  ]
}
const problemOf = async (place: Parameters<typeof getToken>[0]) => {
  const problem = await getToken(place).then(
    () => null,
    (error: unknown) => error,
  )
  if (!(problem instanceof Problem)) throw new Error('there is no problem')
  return problem
}

describe('where the token comes from', () => {
  test('GH_TOKEN, then GITHUB_TOKEN, as in the command line tool of GitHub', async () => {
    const [both] = aPlace({ GH_TOKEN: 'one', GITHUB_TOKEN: 'two' })
    expect(await getToken(both)).toEqual({ token: 'one' })
    const [second] = aPlace({ GH_TOKEN: '', GITHUB_TOKEN: 'two' })
    expect(await getToken(second)).toEqual({ token: 'two' })
  })

  test('without one it offers the login of gh, says that it can write, and reads it again when it expires', async () => {
    const [place, asked] = aPlace({}, 'Y')
    const { token, renew } = await getToken(place)
    expect(token).toBe('gho_login')
    expect(asked.questions).toEqual([expect.stringMatching(/\(gh\).*can also write.*\[y\/N\] $/s)])
    expect(await renew?.()).toBe('gho_login')
    expect(asked.logins).toBe(2)
  })
  test.each(['', 'n', 'no', 'what?', 'you?'])('"%s" is not a yes', async (answer) => {
    const [place, asked] = aPlace({}, answer)
    const problem = await problemOf(place)
    expect(problem.message).toContain('https://github.com/settings/personal-access-tokens/new?')
    expect(problem.message).toContain('\n2. Start this command, paste the token and press Enter. It is not shown:\n   ')
    expect(problem.exit).toBe(EXIT.usage)
    expect(asked.logins).toBe(0)
  })
  test('without a terminal nothing is asked and the login of gh is not touched', async () => {
    const [place, asked] = aPlace({})
    expect((await problemOf(place)).message).toMatch(/Actions: read.*Metadata: read.*GH_TOKEN/s)
    expect(asked).toEqual({ questions: [], logins: 0 })
  })
  test.each([
    ['linux', /\n {3}read -rs GH_TOKEN && export GH_TOKEN\n/],
    ['darwin', /\n {3}read -rs GH_TOKEN && export GH_TOKEN\n/],
    ['win32', /\n {3}\$env:GH_TOKEN = .*Read-Host -AsSecureString.*\n/],
  ])('on %s it says how to enter one without showing it', async (platform, command) => {
    const [place] = aPlace({})
    const { message } = await problemOf({ ...place, platform })
    expect(message).toMatch(command)
    expect(message.match(/GH_TOKEN =|export GH_TOKEN/g)).toHaveLength(1)
  })
  test('gh is not there, or nobody is logged in', async () => {
    const [place] = aPlace({}, 'yes', null)
    expect((await problemOf(place)).message).toMatch(/gh auth login/)
  })
})

test('a text that cannot be a token is refused without showing any part of it', async () => {
  for (const [env, answer, login] of [
    [{ GH_TOKEN: 'secret\nsecond' }, undefined, null],
    [{ GITHUB_TOKEN: ' secret' }, undefined, null],
    [{}, 'y', 'secret\r'],
  ] as const) {
    const [place] = aPlace(env, answer, login)
    const problem = await problemOf(place)
    expect(problem.message).toMatch(/line break|space/)
    expect(problem.message).not.toContain('secret')
    expect(problem.exit).toBe(EXIT.usage)
  }
})
