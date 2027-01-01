import * as fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { HOSTILE_NAMES } from '../../test/github/company.ts'
import type { LabelSet, OwnPool } from '../core/contract.ts'
import { type FirstSettings, firstSettings } from './first.ts'
import { readSettings } from './read.ts'

const guess = (jobs: string[] = [], others: string[] = []) => ({ jobs, others })
const facts = (more: Partial<FirstSettings>): FirstSettings => ({
  timeZone: 'Europe/Berlin',
  repositories: [{ name: 'acme/shop', doneWhen: ['build'], noJobs: [], guess: guess(['lint', 'test']) }],
  own: [],
  others: [],
  ...more,
})
const pool = (sets: LabelSet[], more: Partial<OwnPool> = {}): OwnPool => ({
  name: 'own',
  sets,
  runnerNames: null,
  selfHostedOnly: [],
  ...more,
})
function read(text: string) {
  const result = readSettings(text)
  if ('problems' in result) throw new Error(`${result.problems.map(({ message }) => message).join('\n')}\n${text}`)
  return result.settings
}
const sets = [
  { labels: ['linux', 'self-hosted'], jobs: 1234, atOnce: 14, names: 32 },
  { labels: ['gpu', 'linux'], jobs: 1, atOnce: 1, names: 1 },
]

describe('5.6: the first settings', () => {
  test('what is known is entered, what is guessed is a comment', () => {
    const repositories = [
      { name: 'acme/shop', doneWhen: ['build'], noJobs: [], guess: guess(['lint']) },
      { name: 'acme/api', doneWhen: [], noJobs: [], guess: guess(['lint', 'test']) },
      { name: 'acme/new', doneWhen: [], noJobs: [], guess: guess() },
    ]
    const text = firstSettings(facts({ repositories }))
    expect(read(text)).toEqual({
      timeZone: 'Europe/Berlin',
      repositories: [
        { name: 'acme/shop', target: null, doneWhen: ['build'] },
        { name: 'acme/api', target: null, doneWhen: null },
        { name: 'acme/new', target: null, doneWhen: null },
      ],
      pools: [],
    })
    expect(text).toContain('# [lint, test]')
    expect(text).toMatch(/^# Names your repositories and runners\. Do not commit it to a public repository\.\n/)
  })
  test('the whole file', () => {
    const own = [
      pool(sets, { runnerNames: new Map([['ci-1', ['ci-1-*']]]), selfHostedOnly: ['deploy'] }),
      pool([{ labels: ['macos'], jobs: 9, atOnce: 1, names: 1 }], { name: 'macos' }),
    ]
    const repositories = [
      { name: 'acme/shop', doneWhen: ['build'], noJobs: [], guess: guess(['lint'], ['e2e']) },
      { name: 'acme/api', doneWhen: ['build'], noJobs: ['license'], guess: guess() },
      { name: 'acme/web', doneWhen: [], noJobs: [], guess: guess(['test'], ['api tests', 'e2e']) },
      { name: 'acme/new', doneWhen: [], noJobs: [], guess: guess() },
    ]
    const others = [{ labels: ['big'], jobs: 312, atOnce: 9, names: 312 }]
    expect(firstSettings(facts({ repositories, own, others }))).toMatchInlineSnapshot(`
      "# Names your repositories and runners. Do not commit it to a public repository.

      version: 1
      timeZone: Europe/Berlin
      repositories:
        - name: acme/shop
          doneWhen: [build] # required by the rules of this repository
        - name: acme/api
          doneWhen: [build] # required by the rules of this repository. Also required, but no jobs: [license]
        - name: acme/web
          doneWhen: # [test] # guessed: the jobs that ran in nearly every green pull request. If these jobs must be green before merging, delete the first #. Not in the guess, because they ran less often: [api tests, e2e]
        - name: acme/new
          doneWhen: # the jobs that must be green before merging, for example [test, lint]
      pools:
        - name: own
          # Jobs with these labels ran on your runners. If the same runners took all of them, leave them in one pool.
          # Only runners that cannot replace each other need a pool each:
          # [linux, self-hosted]: 1,234 jobs on 32 runner names
          # [gpu, linux]: 1 job on 1 runner name
          labels: [gpu, linux, self-hosted]
          runnerNames: # {ci-1: [ci-1-*]} # guessed. If these are your servers and the names of their runners, delete the first #
          selfHostedOnly: # [deploy] # guessed. If these jobs must stay on your own servers, delete the first #
        - name: macos
          labels: [macos]
        # Jobs also asked for these labels, for example for GitHub's larger runners. Each kind of runner needs an entry of
        # its own, or the report calls all of them "other runners". To add one, delete the first # of its line:
        #- {name: big, labels: [big]} # 312 jobs, at most 9 at once
      "
    `)
    expect(firstSettings(facts({}))).toMatchInlineSnapshot(`
      "# Names your repositories and runners. Do not commit it to a public repository.

      version: 1
      timeZone: Europe/Berlin
      repositories:
        - name: acme/shop
          doneWhen: [build] # required by the rules of this repository
      pools: # GitHub's standard runners need no entry
      "
    `)
  })
  test.each(['UTC', 'Etc/UTC', 'GMT', '+00:00', 'Etc/GMT-1'])(
    'the time zone %s is that of a server and not of a team, so the file says what it is for',
    (timeZone) => {
      const text = firstSettings(facts({ timeZone }))
      expect(text).toContain(
        `\ntimeZone: ${timeZone} # Reports count days and hours in this time zone, so write that of your team, for ` +
          'example Europe/Berlin\n',
      )
      expect(read(text).timeZone).toBe(timeZone)
    },
  )
  test('jobs that are not in the guess: at most ten names, and it makes sense without a guess', () => {
    const line = (jobs: string[], others: string[]) => {
      const text = firstSettings(
        facts({ repositories: [{ name: 'acme/api', doneWhen: [], noJobs: ['x'], guess: guess(jobs, others) }] }),
      )
      expect(read(text).repositories[0]?.doneWhen).toBeNull()
      return text.split('\n').find((one) => one.includes('doneWhen'))
    }
    const names = Array.from({ length: 22 }, (_, i) => `j${i}`)
    expect(line(['lint'], names)).toContain(
      ' delete the first #. Not in the guess, because they ran less often: [j0, j1, j2, j3, j4, j5, j6, j7, j8, j9] ' +
        'and 12 more. Required by the rules of this repository, but no jobs: [x]',
    )
    expect(line(['lint'], names.slice(0, 11))).toContain(' j8, j9] and 1 more. Required')
    expect(line(['lint'], names.slice(0, 10))).toContain(' j8, j9]. Required')
    expect(line(['lint'], ['e2e'])).toContain('. Not in the guess, because it ran less often: [e2e]. Required')
    expect(line([], ['b', 'a'])).toBe(
      '    doneWhen: # the jobs that must be green before merging, for example [test, lint]. There is no guess, because ' +
        'no job ran every time. These ran: [b, a]. Required by the rules of this repository, but no jobs: [x]',
    )
    expect(line([], ['e2e'])).toContain(' no job ran every time. This one ran: [e2e]. Required')
  })
  test('checks that are required but are no jobs are named', () => {
    const repositories = [
      { name: 'acme/shop', doneWhen: ['build'], noJobs: ['coverage', '👷 "x"'], guess: guess() },
      { name: 'acme/api', doneWhen: [], noJobs: ['license'], guess: guess(['lint']) },
    ]
    const text = firstSettings(facts({ repositories }))
    expect(text).toContain(
      'doneWhen: [build] # required by the rules of this repository. Also required, but no jobs: [coverage, 👷 "x"]\n',
    )
    expect(text).toContain('delete the first #. Required by the rules of this repository, but no jobs: [license]\n')
    expect(read(text).repositories.map(({ doneWhen }) => doneWhen)).toEqual([['build'], null])
  })

  test('one pool with all labels of the own runners, and a comment for each set of labels', () => {
    const text = firstSettings(facts({ own: [pool(sets)] }))
    expect(read(text).pools).toMatchObject([
      { name: 'own', kind: null, servers: [], sizes: [{ labels: ['gpu', 'linux', 'self-hosted'] }] },
    ])
    expect(text).toContain('# [linux, self-hosted]: 1,234 jobs on 32 runner names')
    expect(text).toContain('# [gpu, linux]: 1 job on 1 runner name')
  })
  test('one set of labels needs no comment', () => {
    expect(firstSettings(facts({ own: [pool(sets.slice(0, 1))] }))).not.toContain('jobs on')
  })
  test('several kinds of runners are several pools', () => {
    const mac = pool([{ labels: ['macos'], jobs: 9, atOnce: 1, names: 1 }], { name: 'macos' })
    expect(read(firstSettings(facts({ own: [pool(sets), mac] }))).pools).toMatchObject([
      { name: 'own', sizes: [{ labels: ['gpu', 'linux', 'self-hosted'] }] },
      { name: 'macos', sizes: [{ labels: ['macos'] }] },
    ])
  })
  test('other sets of labels are comments with their number of jobs and the highest number at once', () => {
    const misspelt = { labels: ['ubunto-latest'], atOnce: 0, names: 0 }
    const others = [
      { labels: ['ubuntu-16-cores'], jobs: 312, atOnce: 9, names: 312 },
      { ...misspelt, jobs: 2 },
      { ...misspelt, jobs: 1 },
    ]
    const text = firstSettings(facts({ others }))
    expect(text).toContain('{name: ubuntu-16-cores, labels: [ubuntu-16-cores]} # 312 jobs, at most 9 at once\n')
    expect(text).toContain('{name: ubunto-latest, labels: [ubunto-latest]} # 2 jobs, which never got a runner\n')
    expect(text).toContain('{name: ubunto-latest, labels: [ubunto-latest]} # 1 job, which never got a runner\n')
    expect(read(text).pools).toEqual([])
  })
  test.each([
    ['below own runners', [pool(sets)]],
    ['if there are no own runners', []],
  ])('each of them is an entry as soon as the first # of its line is deleted, %s', (_, own) => {
    const others = [['big'], ['gpu', 'a: b', '# c'], ['group:linux servers']].map((labels) => ({
      labels,
      jobs: 1,
      atOnce: 1,
      names: 1,
    }))
    const text = firstSettings(facts({ own, others }))
    const lines = text.split('\n').map((line) => (line.includes('{name') ? line.replace('#', '') : line))
    expect(read(lines.join('\n')).pools.slice(own.length)).toMatchObject([
      { name: 'big', sizes: [{ labels: ['big'] }], group: null },
      { name: 'gpu a: b # c', sizes: [{ labels: ['# c', 'a: b', 'gpu'] }], group: null },
      { name: 'linux servers', sizes: [], group: 'linux servers' },
    ])
    // only one of them, as somebody does who begins with the most important one
    const one = text.split('\n').map((line) => (line.includes('{name: big') ? line.replace('#', '') : line))
    expect(read(one.join('\n')).pools).toHaveLength(own.length + 1)
  })
  test('jobs of which GitHub tells neither labels nor a runner group fit no entry, so they get none', () => {
    const nameless = { labels: [], jobs: 5, atOnce: 1, names: 1 }
    expect(firstSettings(facts({ others: [nameless] }))).toBe(firstSettings(facts({})))
    expect(firstSettings(facts({ others: [...sets, nameless] }))).toBe(firstSettings(facts({ others: sets })))
  })

  test.each([
    ['only the #', '#'],
    ['the # and the space after it', '# '],
  ])('every guess counts after deleting %s', (_, deleted) => {
    const text = firstSettings(
      facts({
        repositories: [{ name: 'acme/api', doneWhen: [], noJobs: ['x'], guess: guess(['lint', 'a: b', '# c'], ['d']) }],
        own: [pool(sets, { runnerNames: new Map([['ci-1', ['ci-1-*']]]), selfHostedOnly: ['deploy (eu)'] })],
      }),
    )
    const lines = text.split('\n').map((line) => line.replace(new RegExp(`: ${deleted}(?=\\s?[[{])`), ': '))
    const settings = read(lines.join('\n'))
    expect(settings.repositories[0]?.doneWhen).toEqual(['lint', 'a: b', '# c'])
    expect([...(settings.pools[0]?.runnerNames ?? [])]).toEqual([['ci-1', ['ci-1-*']]])
    expect(lines.join('\n')).toMatch(/selfHostedOnly: +\[deploy \(eu\)\] #/)
  })

  test('names of any characters come back as they were', async () => {
    const name = fc.oneof(
      fc.constantFrom(...HOSTILE_NAMES),
      fc.string({ unit: 'binary', minLength: 1 }),
      fc.string({ minLength: 1 }),
    )
    const clean = name
      .map((text) => text.replaceAll(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]/gu, ''))
      .filter((text) => text !== '')
    await fc.assert(
      fc.property(fc.uniqueArray(clean, { minLength: 1 }), fc.uniqueArray(clean, { minLength: 1 }), (names, labels) => {
        const text = firstSettings(
          facts({
            repositories: [
              { name: 'acme/shop', doneWhen: names, noJobs: names, guess: guess() },
              { name: 'acme/api', doneWhen: [], noJobs: names, guess: guess(names, names) },
            ],
            own: [
              pool(
                [
                  { labels, jobs: 1, atOnce: 1, names: 1 },
                  { labels: ['x'], jobs: 1, atOnce: 1, names: 1 },
                ],
                { selfHostedOnly: names },
              ),
            ],
            others: [{ labels: names, jobs: 1, atOnce: 1, names: 1 }],
          }),
        )
        expect(read(text).repositories.map(({ doneWhen }) => doneWhen)).toEqual([names, null])
        const lower = new Set([...labels, 'x'].map((label) => label.toLowerCase()))
        expect(read(text).pools[0]?.sizes[0]?.labels).toEqual([...lower].toSorted())
      }),
      { numRuns: 500 },
    )
  })
})
