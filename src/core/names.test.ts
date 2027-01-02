import { describe, expect, test } from 'vitest'
import { HOSTILE_NAMES } from '../../test/github/company.ts'
import { cleanName, familyOf, isNamed, isRepositoryName, standsFor } from './names.ts'

test('1.10: names lose characters that nobody sees, and nothing else', () => {
  expect(cleanName('a\u001B[31mb\u202Ec\u2028d\ne')).toBe('a[31mbcde')
  expect(cleanName('🚀 größer – "x"')).toBe('🚀 größer – "x"')
  expect(cleanName('👷\u200D♂️ test')).toBe('👷♂️ test')
  for (const name of HOSTILE_NAMES) expect(cleanName(name)).not.toMatch(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u)
})

test('names of repositories, as GitHub allows them', () => {
  for (const name of ['acme/shop', 'A-1/b.c-d_e', 'acme/.github']) expect(isRepositoryName(name)).toBe(true)
  const wrong = [
    'acme',
    'acme/',
    '/shop',
    'acme/shop/x',
    'acme/sh op',
    'acme/shop?x=1',
    'acme/shop\u202E',
    'acme/..',
    './shop',
  ]
  for (const name of wrong) expect(isRepositoryName(name), name).toBe(false)
})

test.each([
  ['test', 'test'],
  ['test (1, 2)', 'test'],
  ['build (ubuntu (22.04), node 24)', 'build'],
  ['e2e (chrome) on (linux) now', 'e2e on now'],
  ['call / test (18)', 'call / test'],
  ['open (bracket', 'open (bracket'],
  ['(all)', '(all)'],
  ['constructor', 'constructor'],
])('2.2: the family of "%s" is "%s"', (name, family) => {
  expect(familyOf(name)).toBe(family)
})

test.each([
  ['test', 'test (1, 2)', true],
  ['test', 'test', true],
  ['test (1, 2)', 'test (1, 2)', true],
  ['test (1, 2)', 'test (2, 2)', false],
  ['test (1, 2)', 'test', false],
  ['tes', 'test', false],
  ['(all)', '(all)', true],
])('2.6: "%s" in doneWhen stands for the job "%s": %s', (entry, name, result) => {
  expect(isNamed(entry, name)).toBe(result)
})

describe('2.6: the row of a skipped job', () => {
  test.each([
    ['test', 'test (20)'],
    ['test (${{ matrix.node }})', 'test (20)'],
    ['test (${{ matrix.node }}, ${{ matrix.os }})', 'test (20, linux)'],
    ['${{ matrix.os }} / node ${{ matrix.node }}', 'linux / node 20'],
    ['${{ matrix.name }}', 'anything'],
    ['ci', 'ci / test (20)'],
    ['ci (${{ matrix.node }})', 'ci (20) / test'],
    ['ci (20)', 'ci (20) / test'],
    ['ci ${{ matrix.app }}', 'ci shop / test'],
    ['ci ${{ matrix.app }} test', 'ci shop test (20)'],
    ['ci ${{ matrix.app }} test', 'ci shop test / unit'],
    // the value can be empty
    ['test${{ matrix.suffix }}', 'test'],
    ['${{ matrix.prefix }}test', 'test (20)'],
    ['deploy ${{ format("{0}", matrix.to) }}', 'deploy blue'],
  ])('"%s" can stand for "%s"', (row, name) => {
    expect(standsFor(row, name)).toBe(true)
  })
  test.each([
    ['test', 'tests'],
    ['test', 'unit test'],
    ['test (20)', 'test (22)'],
    ['ci (20)', 'ci (22) / test'],
    ['ci (20)', 'ci / test'],
    ['ci (${{ matrix.node }})', 'ci / test'],
    ['test (${{ matrix.node }})', 'lint'],
    ['unit (${{ matrix.node }})', 'unity'],
    ['unit (${{ matrix.node }})', 'unity / test'],
    ['Test ${{ matrix.suite }} (Node ${{ matrix.node }})', 'Check unit'],
    ['est (${{ matrix.node }})', 'test (20)'],
    ['${{ matrix.os }} / node ${{ matrix.node }}', 'linux / bun 1'],
    ['a ${{ matrix.x }} b ${{ matrix.y }} c', 'a c b c'],
    ['ab${{ matrix.x }}bc', 'abc'],
    ['ci / test', 'ci'],
  ])('"%s" cannot stand for "%s"', (row, name) => {
    expect(standsFor(row, name)).toBe(false)
  })
  test('a name that somebody made to stop the program takes no time', () => {
    const start = performance.now()
    expect(standsFor(`${'${{ a }}x'.repeat(200)}y`, 'x'.repeat(400))).toBe(false)
    expect(performance.now() - start).toBeLessThan(200)
  })
})
