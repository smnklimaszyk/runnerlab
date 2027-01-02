import * as fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { aRepository, aResult } from '../../../test/result.ts'
import { factsInWords } from '../answer/facts.ts'
import type { Block } from '../contract.ts'
import { toTerminal, wrap } from './terminal.ts'

const lines = (blocks: Block[], columns = 80) => toTerminal(blocks, columns).split('\n')

describe('the parts', () => {
  test('text is wrapped at 80 columns, or earlier in a narrow terminal', () => {
    const text = 'word '.repeat(40).trim()
    expect(lines([{ kind: 'text', text }]).map((line) => line.length)).toEqual([79, 79, 39, 0])
    expect(lines([{ kind: 'text', text }], 200).map((line) => line.length)).toEqual([79, 79, 39, 0])
    expect(Math.max(...lines([{ kind: 'text', text }], 60).map((line) => line.length))).toBe(59)
    // to the last column but one
    const long = 'x'.repeat(100)
    expect(lines([{ kind: 'text', text: long }], 200)[0]).toHaveLength(79)
    const checked = lines([{ kind: 'checks', heading: 'What was checked', rows: [{ passed: true, text: long }] }], 200)
    expect(checked[1]).toBe(`  ok  ${'x'.repeat(73)}`)
  })
  test.each([0, 1, 2, 3])('a terminal with %d columns: at least one letter on every line', (columns) => {
    const text = 'one 🧪 three'
    const found = wrap(text, columns)
    expect(found.join('').replaceAll(' ', '')).toBe('one🧪three')
    expect(found.every((line) => line !== '' && Array.from(line).length <= 2)).toBe(true)
    const table: Block = { kind: 'table', head: ['Name', 'Jobs'], rows: [['acme/shop', '1,234']] }
    expect(toTerminal([{ kind: 'text', text }, table], columns)).toContain('1,234')
    const empty: Block = { kind: 'table', head: ['Name', 'Runners'], rows: [['a', '']] }
    expect(toTerminal([empty], columns)).toBe('Name  …\na\n')
  })
  test('a word of 200,000 letters is no problem', () => {
    const word = 'x'.repeat(200_000)
    expect(wrap(`a ${word}`, 80).map((line) => line.length)).toEqual([
      1,
      ...Array.from({ length: Math.floor(200_000 / 79) }, () => 79),
      200_000 % 79,
    ])
    const [, row] = lines([{ kind: 'table', head: ['Name', 'Jobs'], rows: [[word, '1']] }])
    expect(row).toBe(`${'x'.repeat(37)}…${'x'.repeat(36)}     1`)
  })
  test('a table: names on the left, numbers on the right', () => {
    const table: Block = {
      kind: 'table',
      head: ['Runners', 'Jobs', 'Minutes'],
      rows: [
        ['own', '3,120', '9'],
        ["GitHub's runners", '4', '41,234'],
      ],
    }
    expect(toTerminal([table], 80)).toBe(
      [
        'Runners            Jobs  Minutes',
        'own               3,120        9',
        "GitHub's runners      4   41,234",
        '',
      ].join('\n'),
    )
  })
  test('a long name is shortened in the middle, never a number', () => {
    const table: Block = { kind: 'table', head: ['Name', 'Jobs'], rows: [[`acme/${'x'.repeat(300)}/end`, '1,234']] }
    const [head, row = ''] = lines([table], 60)
    expect(row).toHaveLength(60)
    expect(row).toMatch(/^acme\/x+…x+\/end {2}1,234$/)
    expect(head).toHaveLength(60)
  })
  test('many columns in a narrow terminal: heads are shortened, numbers never, and the name keeps 8 columns', () => {
    const table: Block = {
      kind: 'table',
      head: ['Name', 'Jobs', 'Minutes', 'Waited'],
      rows: [['acme/shop ci.yml: test', '3,567', '33,271', '5,015']],
    }
    expect(lines([table], 30)).toEqual(['Name       Jobs  Min…es  Wa…ed', 'acme…est  3,567  33,271  5,015', ''])
    expect(lines([table], 32)[0]).toBe('Name       Jobs  Minutes  Waited')
    expect(lines([table], 20)[1]).toBe('acme…est  3,567  33,271  5,015')
  })
  test('a long name in another column takes no more than 16 columns if the first one needs the room', () => {
    const table = (name: string): Block => ({
      kind: 'table',
      head: ['Jobs with most minutes', 'Jobs', 'Runners'],
      rows: [[name, '1,234', 'linux-big + linux-small']],
    })
    const whole = 'ci.yml: test            1,234  linux-big + linux-small'
    expect(lines([table('ci.yml: test')])[1]).toBe(whole)
    expect(lines([table('ci.yml: test')], whole.length)[1]).toBe(whole)
    expect(lines([table('ci.yml: test')], whole.length - 1)[1]).toBe('ci.yml: test            1,234  linux-bi…x-small')
    const [head, row] = lines([table(`ci.yml: ${'x'.repeat(100)}`)])
    expect(head).toBe(`Jobs with most minutes${' '.repeat(33)}   Jobs           Runners`)
    expect(row).toMatch(/^ci\.yml: x{19}…x{27} {2}1,234 {2}linux-bi…x-small$/)
    expect(row).toHaveLength(80)
  })
  test('bars', () => {
    const rows = [
      { label: '9:00', number: '4', part: 1 / 3 },
      { label: '10:00', number: '12.5', part: 1 },
      { label: '11:00', number: '0.1', part: 0.001 },
      { label: '12:00', number: '6', part: 0.49 },
    ]
    const bars = (columns: number) => lines([{ kind: 'bars', heading: 'Waiting', rows }], columns)
    const drawn = (...lengths: number[]) =>
      [' 9:00     4', '10:00  12.5', '11:00   0.1', '12:00     6'].map((row, i) =>
        `${row}  ${'='.repeat(lengths[i] ?? 0)}`.trimEnd(),
      )
    expect(bars(80)).toEqual(['Waiting', ...drawn(13, 40, 0, 20), ''])
    // what a narrow terminal leaves
    expect(bars(35)).toEqual(['Waiting', ...drawn(7, 20, 0, 10), ''])
  })
  test('checks: long texts go on below the text', () => {
    const rows = [
      { passed: true, text: 'fine' },
      { passed: false, text: 'word '.repeat(18).trim() },
    ]
    expect(toTerminal([{ kind: 'checks', heading: 'What was checked', rows }], 80)).toBe(
      [
        'What was checked',
        '  ok  fine',
        `  no  ${'word '.repeat(14).trim()}`,
        `      ${'word '.repeat(4).trim()}`,
        '',
      ].join('\n'),
    )
  })
  test('an empty line between two parts, none at the end', () => {
    expect(
      lines([
        { kind: 'title', text: 'a' },
        { kind: 'text', text: 'b' },
      ]),
    ).toEqual(['a', '', 'b', ''])
  })
})

describe('names from outside', () => {
  test('control characters, colours and marks for the direction of the text are taken out', () => {
    const name = ' acme/\u001B[31mred\u0007\u202Egnp\u200F\u2028x\n\ty '
    const text = toTerminal([{ kind: 'table', head: ['Name', 'Jobs'], rows: [[name, '1']] }], 80)
    expect(text).toBe('Name                Jobs\nacme/[31mredgnpx y     1\n')
  })
  test('blank letters, with which a name could have columns of its own', () => {
    const name = 'build\u2800\u2800\u3164\u115F\u1160\uFFA0 1,189'
    expect(lines([{ kind: 'table', head: ['Name', 'Jobs'], rows: [[name, '2']] }])).toEqual([
      'Name         Jobs',
      'build 1,189     2',
      '',
    ])
  })
  test('behind letters that are read from right to left the numbers keep their order', () => {
    // U+200E takes no room. Between two of them Hebrew cannot move what follows
    const hebrew = '\u05D1\u05E0\u05D9 \u05D0'
    const marked = `\u200E${hebrew}\u200E`
    const rows = [
      [`ci.yml: ${hebrew} (20)`, '212', '840', hebrew],
      ['ci.yml: test', '-', '-', hebrew],
    ]
    expect(lines([{ kind: 'table', head: ['Name', 'Jobs', 'Minutes', 'Runners'], rows }])).toEqual([
      'Name                Jobs  Minutes  Runners',
      `ci.yml: ${marked} (20)   212      840    ${marked}`,
      `ci.yml: test           -        -    ${marked}`,
      '',
    ])
    expect(wrap(`${hebrew} 212 jobs, "${hebrew}" 11`, 80)).toEqual([`${marked} 212 jobs, "${marked}" 11`])
    // columns of names stay columns
    expect(lines([{ kind: 'table', head: [hebrew, hebrew], rows: [] }])).toEqual([`${marked}  ${marked}`, ''])
  })
  test('wide characters take two columns', () => {
    const rows = [
      ['テスト', '1'],
      ['🧪 e2e', '22'],
      ['é', '3'], // two code points, one column
    ]
    expect(toTerminal([{ kind: 'table', head: ['Name', 'Jobs'], rows }], 80)).toBe(
      'Name    Jobs\nテスト     1\n🧪 e2e    22\né          3\n',
    )
  })
})

const name = fc.oneof(
  fc.string({ unit: 'binary', maxLength: 300 }),
  fc.string({ unit: 'grapheme', maxLength: 300 }),
  fc.constantFrom('acme/shop', '\u001B]0;title\u0007', '-', '', ' ', '\u05D1\u05E0\u05D9 \u200E1'),
)

test('no line is wider than the terminal, and no name reaches it with a control character', async () => {
  await fc.assert(
    fc.property(
      fc.array(name, { minLength: 1, maxLength: 6 }),
      fc.constantFrom(60, 80, 120),
      fc.boolean(),
      (names, columns, all) => {
        const base = aResult()
        const [job] = base.jobs
        const [pool] = base.pools
        if (!job || !pool) throw new Error('no job')
        const result = aResult({
          repositories: names.map((repository, i) =>
            aRepository(
              repository,
              i % 2 ? { unknown: names, badDayMinutes: { missing: 'doneWhen has an unknown name' } } : {},
            ),
          ),
          jobs: names.map((text) => {
            const own = { names: [text, text], kind: 'entered' } as const
            return { ...job, name: text, workflow: text, repository: text, pool: { ...own, names: [...own.names] } }
          }),
          pools: names.map((text) => ({ ...pool, names: [text, text] })),
          withoutHistory: names,
        })
        const text = toTerminal(factsInWords(result, { all }), columns)
        expect(text.replaceAll(/[\n\u200E]/g, '')).not.toMatch(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u)
        for (const line of text.split('\n')) {
          // a test with its own, simpler measure: names in which every character has one column
          if (/^[ -~…é]*$/.test(line)) expect(line.length).toBeLessThanOrEqual(columns)
          expect(line).toBe(line.trimEnd())
        }
      },
    ),
    { numRuns: 200 },
  )
})
