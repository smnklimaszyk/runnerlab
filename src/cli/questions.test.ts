import { describe, expect, test } from 'vitest'
import { askDoneWhen, type Unanswered } from './questions.ts'

/** What is asked, printed and answered. */
async function talk(repositories: (Partial<Unanswered> & { name: string })[], words: string[], columns = 80) {
  const left = [...words]
  const asked: string[] = []
  /** What was printed before each question. */
  const seen: string[] = []
  let printed = ''
  const answers = await askDoneWhen(
    {
      err: (text) => {
        printed += text
      },
      terminal: {
        columns: () => columns,
        ask: (question) => {
          asked.push(question)
          seen.push(printed)
          const word = left.shift()
          return word === undefined ? Promise.reject(new Error('nobody answers')) : Promise.resolve(word)
        },
      },
    },
    repositories.map((repository) => ({ guess: guess(), jobs: new Set(['test', 'lint']), ...repository })),
  )
  return { asked, seen, lines: printed.split('\n'), answers: Object.fromEntries(answers) }
}
const guess = (jobs: string[] = [], others: string[] = []) => ({ jobs, others })

describe('what is asked', () => {
  test('one line for each repository, with the guesses below each other', async () => {
    const shop = { name: 'acme/shop', guess: guess(['test']) }
    const { asked, lines, answers } = await talk([shop, { name: 'acme/api' }], ['', ''])
    expect(asked).toEqual(['  acme/shop   [test] ', '  acme/api    [unknown] '])
    expect(lines).toEqual([
      'Jobs that must be green before merging',
      '(Enter takes the guess in brackets: the jobs that ran in nearly every green',
      'pull request. Put commas between names. ? lists all names, - leaves it open)',
      '',
    ])
    expect(answers).toEqual({ 'acme/shop': ['test'] })
  })
  test('jobs that are not in the guess are told before the answer: they are often the slow ones', async () => {
    const shop = { name: 'acme/shop', guess: guess(['lint'], ['api tests', 'web tests']) }
    const api = { name: 'acme/api', guess: guess(['test']) }
    const { asked, seen, lines, answers } = await talk([shop, api], ['?', '', ''])
    const told = [
      '  acme/shop   [lint]',
      '    Not in the guess, because they ran less often: api tests, web tests.',
      '',
    ].join('\n')
    expect(seen[0]?.endsWith(`open)\n${told}`)).toBe(true)
    expect(asked).toEqual(['    Answer: ', '    Answer: ', '  acme/api    [test] '])
    expect(lines.slice(5)).toEqual(['  lint, test', ''])
    expect(answers).toEqual({ 'acme/shop': ['lint'], 'acme/api': ['test'] })
  })
  test('also without a guess', async () => {
    const { asked, lines, answers } = await talk([{ name: 'acme/shop', guess: guess([], ['api tests']) }], [''])
    expect(lines.slice(3)).toEqual([
      '  acme/shop   [unknown]',
      '    There is no guess, because no job ran every time. This one ran: api tests.',
      '',
    ])
    expect(asked).toEqual(['    Answer: '])
    expect(answers).toEqual({})
  })
  test('nothing if every repository has its jobs', async () => {
    expect(await talk([], [])).toEqual({ asked: [], seen: [], lines: [''], answers: {} })
  })
  test('texts fit into the terminal, and no line is longer than 80', async () => {
    const jobs = new Set(Array.from({ length: 30 }, (_, i) => `job ${i + 10}`))
    const lengths = async (columns: number) => {
      const many = { name: 'acme/shop', jobs, guess: guess(['job 10'], [...jobs].slice(1)) }
      const { lines } = await talk([many], ['?', 'e2e', '-'], columns)
      return lines.map(({ length }) => length)
    }
    expect(Math.max(...(await lengths(40)))).toBeLessThanOrEqual(40)
    expect(Math.max(...(await lengths(200)))).toBeGreaterThan(70)
    expect(Math.max(...(await lengths(200)))).toBeLessThanOrEqual(80)
  })
})

describe('what is answered', () => {
  const jobs = new Set(['Build', 'build', 'E2E (1, 2)', 'E2E (3, 4)', 'lint', 'Build, lint and test', 'docs,links'])
  test.each([
    ['LINT', ['lint']],
    ['  lint ,, build ', ['lint', 'build']],
    ['Build, build', ['Build', 'build']],
    ['e2e', ['E2E']],
    ['e2e (1, 2),lint', ['E2E (1, 2)', 'lint']],
    ['li\u200Dnt', ['lint']],
    // names with a comma
    ['build, lint and test', ['Build, lint and test']],
    ['lint, Build, lint and test , Build,docs,links', ['lint', 'Build, lint and test', 'Build', 'docs,links']],
  ])('"%s"', async (answer, names) => {
    expect((await talk([{ name: 'shop', jobs }], [answer])).answers).toEqual({ shop: names })
  })
  test.each([' - ', '-', '', ' '])('"%s" leaves it open if there is no guess', async (answer) => {
    const { asked, answers } = await talk([{ name: 'shop', jobs }], [answer])
    expect(asked).toHaveLength(1)
    expect(answers).toEqual({})
  })
  test('the guess is shown in brackets, so they can be typed too, but a name can also have its own', async () => {
    const odd = new Set(['[a]', '[b]', 'c'])
    const answered = async (word: string) => (await talk([{ name: 'shop', jobs: odd }], [word])).answers['shop']
    expect(await answered('[ C ]')).toEqual(['c'])
    expect(await answered('[a], [b]')).toEqual(['[a]', '[b]'])
    expect(await answered('[[a], c]')).toEqual(['[a]', 'c'])
  })
  test.each([',', '[]', '[ ]'])('"%s" is not Enter, so it does not take the guess', async (answer) => {
    const { asked, lines, answers } = await talk([{ name: 'shop', jobs, guess: guess(['lint']) }], [answer, '-'])
    expect([asked.length, answers]).toEqual([2, {}])
    expect(lines.at(-2)).toContain(`No job of shop is called "${answer}".`)
  })
  test('without commas it says that they are missing', async () => {
    const { lines } = await talk([{ name: 'shop', jobs }], ['lint build', 'lint'])
    expect(lines.slice(-3).join(' ')).toBe(
      'No job of shop is called "lint build". Put commas between names. ? lists all names. ',
    )
  })
  test('a wrong name is told with everything in its brackets', async () => {
    const { lines } = await talk([{ name: 'shop', jobs }], ['lint, E2E (1,3)', 'lint'])
    expect(lines.slice(-3).join(' ')).toMatch(/^No job of shop is called "E2E \(1,3\)"\./)
  })
  test('a name that no job has is asked again, wherever it stands', async () => {
    const { asked, lines } = await talk([{ name: 'shop', jobs }], ['tests, lint', 'lint, tests', ' ? ', 'lint'])
    expect(asked).toHaveLength(4)
    expect(lines.slice(3)).toEqual([
      'No job of shop is called "tests". ? lists all names.',
      'No job of shop is called "tests". ? lists all names.',
      '  Build, Build, lint and test, E2E, build, docs,links, lint',
      '',
    ])
  })
})
