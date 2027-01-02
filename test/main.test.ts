import { describe, expect, test } from 'vitest'
import { main } from '../src/cli/main.ts'
import { EXIT } from '../src/cli/problems.ts'
import { company, NOW } from './truth.ts'
import { aWorld, type TestOptions, TOKEN } from './world.ts'

async function run(
  args: string[],
  options: Partial<TestOptions> = {},
  change: Partial<ReturnType<typeof aWorld>> = {},
) {
  const world = { ...aWorld(company, { now: NOW, args, ...options }), ...change }
  const exit = await main(world)
  return { ...world.printed, exit }
}

describe('commands', () => {
  test('--version', async () => {
    expect(await run(['--version'])).toEqual({ out: 'runnerlab 0.1.0 (31 December 2026)\n', err: '', exit: EXIT.done })
    expect(await run(['-v'])).toMatchObject({ exit: EXIT.done })
  })
  test('--help, also behind a command', async () => {
    const help = await run(['--help'])
    expect(help).toMatchObject({ err: '', exit: EXIT.done })
    expect(help.out).toMatch(/runnerlab import owner\/name.*runnerlab report.*GH_TOKEN.*RUNNERLAB_ARCHIVE/s)
    for (const line of help.out.split('\n')) expect(line.length).toBeLessThanOrEqual(80)
    // GitHub does not say what a job waited for
    expect(help.out).toMatch(/how long they wait before they start\./)
    expect(help.out).not.toMatch(/for a runner/)
    expect(await run(['import', '--help'])).toEqual(help)
    expect(await run(['-h'])).toEqual(help)
  })
  test('nothing at all: the help, but as a problem', async () => {
    const { out, err, exit } = await run([])
    expect([out, exit]).toEqual(['', EXIT.usage])
    expect(err).toBe((await run(['--help'])).out)
  })
  test.each([
    [['imprt'], /There is no command "imprt"/],
    [['report', '--al'], /Unknown option '--al'/],
    [['report', 'acme/shop'], /report takes no names/],
    [['import', 'acme/shop', '--json'], /import has no option --json/],
    [['report', '--from'], /--from <value>/],
    [['report', '--from', 'monday'], /--from must be a day/],
    [['report', '--all=yes'], /--all/],
  ])('%j is a mistake', async (args, message) => {
    const { out, err, exit } = await run(args)
    expect([out, exit]).toEqual(['', EXIT.usage])
    expect(err).toMatch(message)
    expect(err).toMatch(/\n$/)
    expect(err).not.toMatch(/\n +at /)
  })
})

describe('how it ends', () => {
  test('a problem at GitHub is a message without a stack', async () => {
    const fault = () => Response.json({ message: 'Bad credentials' }, { status: 401 })
    const { err, exit } = await run(['import', 'acme/shop'], { fault })
    expect(exit).toBe(EXIT.failed)
    expect(err).toMatch(/does not accept this token/)
    expect(err).not.toMatch(/\n +at /)
  })
  test('Ctrl+C before anything was read', async () => {
    const controller = new AbortController()
    controller.abort(new Error('stopped'))
    expect(await run(['import', 'acme/shop'], {}, { signal: controller.signal })).toEqual({
      out: '',
      err: 'Stopped.\n',
      exit: EXIT.stopped,
    })
  })
  test('a mistake in the program says where to report it', async () => {
    const { err, exit } = await run(['import', 'acme/shop'], {}, { now: broken('x is not a function') })
    expect(exit).toBe(EXIT.failed)
    expect(err).toMatch(/This is a mistake in Runner Lab.*github\.com\/smnklimaszyk\/runnerlab\/issues/s)
    expect(err).toMatch(/^Error: x is not a function\n +at /)
  })
})

const broken = (message: string) => (): number => {
  throw new Error(message)
}

describe('the token is taken out of everything that is printed', () => {
  test.each([
    ['of the environment', TOKEN],
    ['with a line break', `${TOKEN.slice(0, 20)}\n${TOKEN.slice(20)}`],
  ])('a token %s', async (_, token) => {
    const change = { now: broken(`a mistake with ${token} in it`) }
    const { err } = await run(['import', 'acme/shop'], { env: { GH_TOKEN: token } }, change)
    expect(err).toContain('a mistake with ***')
    for (let i = 0; i + 8 <= TOKEN.length; i++) expect(err).not.toContain(TOKEN.slice(i, i + 8))
  })
  test.each([60, 80, 200])(
    'a long token in a terminal with %d columns, where every line is broken',
    async (columns) => {
      const token = `github_pat_${'aB3_'.repeat(30)}`.slice(0, 93)
      const change = { now: broken(`a mistake with {"authorization":"Bearer ${token}"} in it`) }
      const { err } = await run(['import', 'acme/shop'], { env: { GH_TOKEN: token }, answers: [], columns }, change)
      expect(err.replaceAll(/\s+/g, ' ')).toContain('a mistake with {"authorization":"Bearer ***"} in it')
      for (let i = 0; i + 8 <= token.length; i++) expect(err).not.toContain(token.slice(i, i + 8))
    },
  )
  test('the login of gh', async () => {
    const world = aWorld(company, { now: NOW, args: ['import', 'acme/shop'], env: {}, answers: ['y'] })
    const fetch = (() => {
      throw new RangeError(`Headers: "Bearer ${TOKEN}" is wrong`)
    }) as unknown as typeof globalThis.fetch
    const exit = await main({ ...world, fetch, ghToken: () => Promise.resolve(TOKEN), sleep: () => Promise.resolve() })
    expect(exit).toBe(EXIT.failed)
    expect(world.printed.err + world.printed.out).not.toContain(TOKEN.slice(0, 12))
  })
})
