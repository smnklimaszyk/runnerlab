import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import type { Settings } from '../core/contract.ts'
import { readSettings } from './read.ts'

const MINUTE = 60_000
const design = readFileSync(path.resolve(import.meta.dirname, '../../test/settings/design.yml'), 'utf8')

function read(text: string): Settings {
  const result = readSettings(text)
  if ('problems' in result)
    throw new Error(result.problems.map(({ line, message }) => `${line}: ${message}`).join('\n'))
  return result.settings
}
/** The problems as "line: message". */
function problems(text: string): string[] {
  const result = readSettings(text)
  return 'problems' in result ? result.problems.map(({ line, message }) => `${line}: ${message}`) : []
}
const pool = (lines: string) =>
  `version: 1\npools:\n  - name: a\n${lines
    .split('\n')
    .map((line) => `    ${line}`)
    .join('\n')}\n`

describe('what the calculation gets', () => {
  test('the example of the design', () => {
    expect(read(design)).toEqual({
      timeZone: 'Europe/Berlin',
      repositories: [
        { name: 'acme/shop', target: 30 * MINUTE, doneWhen: ['test', 'lint'] },
        { name: 'acme/api', target: 30 * MINUTE, doneWhen: null },
      ],
      pools: [
        {
          name: 'linux',
          kind: 'fixed',
          sizes: [{ labels: ['linux', 'self-hosted', 'x64'], perServer: 8 }],
          group: null,
          servers: [{ from: '2026-06-01', count: 4 }],
          runnerNames: new Map([
            ['ci-1', ['ci-1-*']],
            ['ci-2', ['ci-2-*']],
            ['ci-3', ['ci-3-*']],
            ['ci-4', ['ci-4-*']],
          ]),
        },
        {
          name: 'cloud',
          kind: 'on-demand',
          sizes: [{ labels: ['acme-cloud'], perServer: 1 }],
          group: null,
          servers: [],
          runnerNames: new Map(),
        },
      ],
    })
  })
  test('slots of several sizes', () => {
    const text = pool(`kind: fixed
slots:
  - { perServer: 5, labels: [self-hosted, Linux, x64, small], memoryGb: 14 }   # take every job
  - { perServer: 7, labels: [small], memoryGb: 6 }
servers: [{ count: 0, from: 2026-06-01 }, { from: 2026-12-14, count: 1 }]`)
    expect(read(text).pools[0]).toMatchObject({
      sizes: [
        { labels: ['linux', 'self-hosted', 'small', 'x64'], perServer: 5 },
        { labels: ['small'], perServer: 7 },
      ],
      servers: [
        { from: '2026-06-01', count: 0 },
        { from: '2026-12-14', count: 1 },
      ],
    })
  })
  test('the smallest values that make sense, also of the keys for later', () => {
    const text = `version: 1
repositories: [{ name: a/b, target: 1 min }]
pools:
  - { name: a, labels: [a], kind: fixed, slotsPerServer: 0.5, threads: 1, memoryGb: 0.5, price: { month: 0, monthsKept: 1 } }
  - { name: b, labels: [b], kind: on-demand, maximum: 1, minIdle: 0, price: { hour: 0.005 USD, spot: true } }
  - { name: c, labels: [c], kind: on-demand, minIdle: { count: 0, days: Sat, from: "08:00", to: "18:00" } }
`
    expect(problems(text)).toEqual([])
    expect(read(text).repositories[0]?.target).toBe(MINUTE)
  })
  test('a pool given by its runner group, and an average number of slots', () => {
    expect(read(pool('group: Big Ones\nslotsPerServer: 10.4')).pools[0]).toMatchObject({ group: 'big ones', sizes: [] })
    expect(read(pool('labels: [a]\nslotsPerServer: 10.4')).pools[0]?.sizes[0]?.perServer).toBe(10.4)
  })
  test('an empty key counts as missing', () => {
    const text = 'version: 1\nrepositories:\n  - name: acme/shop\n    doneWhen:\n      # [ci]\npools:\n'
    expect(read(text)).toEqual({
      timeZone: 'UTC',
      repositories: [{ name: 'acme/shop', target: null, doneWhen: null }],
      pools: [],
    })
  })
  test('names lose the characters that the archive does not keep either', () => {
    const joined = '👷\u200D♂️ test'
    const text = `version: 1\nrepositories: [{ name: a/b, doneWhen: ["${joined}"] }]\npools: [{ name: a, group: "${joined}" }]\n`
    expect(read(text)).toMatchObject({
      repositories: [{ doneWhen: ['👷♂️ test'] }],
      pools: [{ group: '👷♂️ test' }],
    })
    expect(problems('version: 1\nrepositories: [{ name: a/b, doneWhen: ["\u200D"] }]\n')).toHaveLength(1)
  })
  test('server names that every object has', () => {
    const names = read(pool('labels: [a]\nrunnerNames: { constructor: ["a-*"], toString: ["b-*"] }')).pools[0]
      ?.runnerNames
    expect([...(names ?? [])]).toEqual([
      ['constructor', ['a-*']],
      ['toString', ['b-*']],
    ])
  })
})

describe('mistakes are named with their line and what to write instead', () => {
  test.each<[string, string, RegExp]>([
    ['an unknown key', 'version: 1\ntimezone: UTC\n', /^2: "timezone" is not known here.*timeZone/],
    [
      'an unknown key further inside',
      pool('labels: [a]\nprice: { month: 1, year: 2 }'),
      /^5: "year" is not known here.*monthsKept/,
    ],
    ['a bracket that is not closed', 'version: 1\nrepositories: [\n', /^3: .*brackets/],
    ['a tab', 'version: 1\nrepositories:\n\t- name: a/b\n', /^3: .*tab.*spaces/],
    ['the same key twice', 'version: 1\npools:\nversion: 1\n', /^3: "version" is here twice\. .*first one/],
    ['twice, in quotes', 'version: 1\n"pools": []\n"pools": []\n', /^3: "pools" is here twice/],
    [
      'twice in one entry',
      pool('labels: [a]\nlabels: [b]'),
      /^5: "labels" is here twice\. Write everything below the first one\.$/,
    ],
    [
      'a second entry without its hyphen',
      'version: 1\nrepositories:\n  - name: a/b\n    name: a/c\n',
      /^4: "name" is here twice\. Every new entry begins with a hyphen: - name\.$/,
    ],
    [
      'a second line of servers without its hyphen',
      pool('labels: [a]\nservers:\n  - count: 3\n    from: 2026-06-01\n    count: 4'),
      /^8: "count" is here twice\. Every new entry begins with a hyphen: - count\.$/,
    ],
    [
      'a second size of slots without its hyphen',
      pool('slots:\n  - "labels": [a]\n    perServer: 8\n    "labels": [b]\n    perServer: 2'),
      /^7: "labels" is here twice\. Every new entry begins with a hyphen: - labels\.$/,
    ],
    [
      'repositories that are only names',
      'version: 1\nrepositories:\n  - a/b\n  - a/c\n',
      /^3: "repositories" must have a name in every entry, for example - name: owner\/name\.$/,
    ],
    [
      'pools that are only names',
      'version: 1\npools:\n  - own\n',
      /^3: "pools" must have a name in every entry, for example - name: linux\.$/,
    ],
    [
      'entries below brackets',
      'version: 1\npools: []\n  - name: a\n',
      /^[23]: .*spaces at the beginning of the lines, here, above and below, and whether all brackets/,
    ],
    ['text behind a value', 'version: 1\npools:\n  [big]: 312 jobs\n  a: "b" c\n', /^\d: .*YAML/],
    ['a value on a key in quotes', 'version: 1\n"timeZone": Berlin\n', /^2: "timeZone" .*Europe\/Berlin/],
    ['a list instead of settings', '- a\n', /^1: /],
    ['an empty file', '', /version: 1/],
    ['no version', 'timeZone: UTC\n', /^1: .*version: 1/],
    ['a newer version', 'version: 2\n', /^1: .*newer version of Runner Lab/],
    ['a wrong time zone', 'version: 1\ntimeZone: Berlin\n', /^2: .*Europe\/Berlin/],
    ['a wrong name of a repository', 'version: 1\nrepositories: [{ name: shop }]\n', /^2: .*owner\/name/],
    ['a name with other characters', 'version: 1\nrepositories: [{ name: "a/b\u202E" }]\n', /^2: .*owner\/name/],
    ['the same repository twice', 'version: 1\nrepositories:\n  - name: a/b\n  - name: A/b\n', /^4: .*twice/],
    ['twice, with capital letters first', 'version: 1\nrepositories:\n  - name: A/b\n  - name: a/b\n', /^4: .*twice/],
    ['no size of slots', pool('slots: []'), /^4: "slots" must have a line for every size/],
    [
      'a number of slots',
      pool('labels: [a]\nslots: 4'),
      /^5: "slots" must be a list, for example .*\. If all slots are equal, leave it out, because labels is enough\.$/,
    ],
    [
      'sizes of slots that are only names',
      pool('slots: [linux, big]'),
      /^4: "slots" must be a list, for example \[\{ perServer: 5, .*enough\.$/,
    ],
    [
      'servers that are only numbers',
      pool('labels: [a]\nservers:\n  - 4'),
      /^6: "servers" must be a list, for example \[\{ from: 2026-06-01, count: 4 \}\]\.$/,
    ],
    [
      'no job that must be green',
      'version: 1\nrepositories:\n  - name: a/b\n    doneWhen: []\n',
      /^4: "doneWhen" must name at least one job\. If none has to be green, leave it out\.$/,
    ],
    ['a wrong beginning of a line', 'version: 1\n timeZone: UTC\n', /^1: .*Nested mappings.*spaces at the beginning/],
    [
      'a target with a fraction',
      'version: 1\nrepositories:\n  - name: a/b\n    target: 29.5 min\n',
      /^4: .*whole minutes.*30 min/,
    ],
    ['a target without a unit', 'version: 1\nrepositories:\n  - name: a/b\n    target: 30\n', /^4: .*30 min/],
    ['one job without brackets', 'version: 1\nrepositories:\n  - name: a/b\n    doneWhen: ci\n', /^4: .*list.*\[/],
    [
      'a name that YAML reads as a number',
      'version: 1\nrepositories:\n  - name: a/b\n    doneWhen: [1.0]\n',
      /^4: .*quotes/,
    ],
    [
      'a name with a colon',
      'version: 1\nrepositories:\n  - name: a/b\n    doneWhen: [Test: unit]\n',
      /^4: "doneWhen" must be a text\. Put a name with a colon, .* in quotes, for example "Test: unit" or "1\.0"\.$/,
    ],
    [
      'a name with a colon outside of a list',
      'version: 1\npools:\n  - name: Linux: big\n',
      /^3: .*A name with a colon or a # needs quotes\./,
    ],
    [
      'a file that Windows PowerShell wrote as UTF-16',
      Buffer.from('\uFEFFversion: 1\r\n', 'utf16le').toString('utf8'),
      /^1: .*UTF-8/,
    ],
    [
      'a word instead of yes, no, unknown',
      pool('kind: fixed\nlabels: [a]\nsharedWithOthers: maybe'),
      /^6: .*yes, no or unknown/,
    ],
    ['true instead of yes', pool('kind: fixed\nlabels: [a]\nsharedWithOthers: true'), /^6: .*yes, no or unknown/],
    [
      'both forms of slots',
      pool('labels: [a]\nslotsPerServer: 8\nslots: [{ perServer: 1, labels: [a] }]'),
      /^6: .*slots.*labels/,
    ],
    ['slots and a runner group', pool('group: a\nslots: [{ perServer: 1, labels: [a] }]'), /^5: .*slots.*group/],
    ['slots twice', pool('slotsPerServer: 8\nslots: [{ perServer: 1, labels: [a] }]'), /^5: .*slots.*slotsPerServer/],
    ['labels and group', pool('labels: [a]\ngroup: b'), /^5: .*group/],
    [
      'the same labels in two lines',
      pool('slots:\n  - { perServer: 1, labels: [a, B] }\n  - { perServer: 2, labels: [b, A] }'),
      /^6: .*same labels/,
    ],
    [
      'two pools of one name',
      'version: 1\npools:\n  - { name: a, labels: [x] }\n  - { name: a, labels: [y] }\n',
      /^4: .*twice/,
    ],
    ['a key of another kind of pool', pool('kind: fixed\nlabels: [a]\nmaximum: 3'), /^6: .*maximum.*fixed/],
    [
      'servers in a pool that has none',
      pool('kind: vendor\nlabels: [a]\nservers: [{ count: 1 }]'),
      /^6: .*servers.*vendor/,
    ],
    [
      'dates that fall',
      pool('labels: [a]\nservers: [{ from: 2026-06-02, count: 1 }, { from: 2026-06-01, count: 2 }]'),
      /^5: .*order/,
    ],
    [
      'the same date twice',
      pool('labels: [a]\nservers: [{ from: 2026-06-01, count: 1 }, { from: 2026-06-01, count: 2 }]'),
      /^5: .*order/,
    ],
    ['a date that does not exist', pool('labels: [a]\nservers: [{ from: 2026-02-30, count: 1 }]'), /^5: .*2026-06-01/],
    [
      'a pattern without quotes',
      pool('labels: [a]\nrunnerNames: { a: [a-*], b: [*-b] }'),
      /^5: .*begins with \*.*quotes/,
    ],
    [
      'far too many aliases',
      `version: 1\na: &a [${'x,'.repeat(99)}]\nb: &b [${'*a,'.repeat(99)}]\nc: [${'*b,'.repeat(99)}]\n`,
      /^1: .*alias/,
    ],
    ['a pool without labels', 'version: 1\npools:\n  - name: a\n    kind: fixed\n', /^3: .*labels/],
    ['a price that is only a number', pool('labels: [a]\nprice: 90'), /^5: "price" must be a map.*month/],
    ['a price of another kind of pool', pool('kind: fixed\nlabels: [a]\nprice: { hour: 1 }'), /^6: .*hour.*fixed/],
    [
      'a second list of servers without its day',
      pool('labels: [a]\nservers: [{ count: 1 }, { count: 2 }]'),
      /^5: .*from/,
    ],
    ['half a server', pool('labels: [a]\nservers: [{ count: 1.5 }]'), /^5: .*whole/],
  ])('%s', (_, text, message) => {
    expect(problems(text)[0]).toMatch(message)
  })

  test('of a wrong form only the first problem is named, because the others often follow from it', () => {
    const text = 'version: 1\npools: []\n  - name: a\n    labels: [a]\n'
    expect(problems(text)).toHaveLength(1)
    expect(problems(text)[0]).toMatch(/docs\/settings\.md$/)
  })

  test('every wrong value has a message that says what to write, once', () => {
    const wrong = `version: 0
timeZone: 5
repositories: [{ name: 1, target: 0 min }]
pools:
  - { name: [], kind: big, labels: [1.0], group: true, slots: 1, servers: 3, sharedWithOthers: 1, selfHostedOnly: x }
  - { slots: [{ perServer: 0, labels: [], memoryGb: -1 }], servers: [{ from: 2026-6-1, count: -1 }], runnerNames: x }
  - { threads: 0, memoryGb: 0, slotsPerServer: 0, maximum: 0, minIdle: -1, startupTime: 5, idleTimeout: 0, price: 5 }
  - { minIdle: { count: -1, days: Mo-Fr }, price: { month: -1, setup: 1 EUR, monthsKept: 0, hour: x, step: day, spot: no } }
compare: [{ replaces: [{ labels: x }] }, { replaces: 1 }]
hosted: { plan: big, allowance: 18 }
priority: [{ mergeQueue: false }]
upkeepPerMonth: many
migrationCost: -1
currency: { code: eur, perUsd: 0, date: today }
`
    const messages = problems(wrong)
    expect(messages).toHaveLength(47)
    expect(messages.filter((message) => !/^\d+: "\w+" (must|is not known here)/.test(message))).toEqual([])
  })

  test('a wrong list that is used twice is named in both places', () => {
    const text = 'version: 1\npools:\n  - { name: a, labels: &both [1.0] }\n  - { name: b, labels: *both }\n'
    expect(problems(text)).toEqual([
      expect.stringMatching(/^3: "labels" .*quotes/),
      expect.stringMatching(/^4: "labels" .*quotes/),
    ])
  })
  test('the same runner names in two pools', () => {
    const text = `version: 1
pools:
  - { name: a, labels: [x], runnerNames: { one: ["ci-*"] } }
  - { name: b, labels: [x], runnerNames: { two: ["ci-*"] } }
`
    expect(problems(text)).toEqual([expect.stringMatching(/^4: .*"ci-\*".*pool a/)])
  })
  test('all mistakes at once, in the order of their lines', () => {
    const text = 'version: 1\npools:\n  - name: a\n    labels: x\ntimeZone: Nowhere\ncolour: red\n'
    expect(problems(text).map((line) => line.split(':')[0])).toEqual(['4', '5', '6'])
  })
})
