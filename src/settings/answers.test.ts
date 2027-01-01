import { readFileSync } from 'node:fs'
import path from 'node:path'
import * as fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { writeDoneWhen } from './answers.ts'
import { type FirstSettings, firstSettings } from './first.ts'
import { readSettings } from './read.ts'

const design = readFileSync(path.resolve(import.meta.dirname, '../../test/settings/design.yml'), 'utf8')
const answer = (name: string, ...jobs: string[]) => new Map([[name, jobs]])
const guessed = (jobs: string[]) => ({ jobs, others: ['e2e'] })
const first = (repositories: FirstSettings['repositories']) =>
  firstSettings({ timeZone: 'UTC', repositories, own: [], others: [] })

describe('an answer is written, and everything else stays as it was typed', () => {
  test('into the example of the design', () => {
    const line = '  - name: acme/api\n'
    const expected = design.replace(line, `${line}    doneWhen: [ci, 'say "hi": [a]']\n`)
    expect(expected).not.toBe(design)
    expect(writeDoneWhen(design, answer('acme/api', 'ci', 'say "hi": [a]'))).toBe(expected)
  })
  test('in the place of a guess', () => {
    const text = first([{ name: 'acme/shop', doneWhen: [], noJobs: [], guess: guessed(['lint', 'test']) }])
    const lines = text.split('\n').map((line) => (line.includes('doneWhen') ? '    doneWhen: [test]' : line))
    expect(writeDoneWhen(text, answer('acme/shop', 'test'))).toBe(lines.join('\n'))
  })
  test.each([
    ['an empty key', '- name: a/b\n  doneWhen:\n  target: 5 min', '- name: a/b\n  doneWhen: [ci]\n  target: 5 min'],
    ['a comment of the user', '- name: a/b\n  doneWhen:   # ask Kim', '- name: a/b\n  doneWhen: [ci] # ask Kim'],
    [
      'a comment behind the name',
      '-   name: "a/b" # shop\n    target: 5 min',
      '-   name: "a/b" # shop\n    doneWhen: [ci]\n    target: 5 min',
    ],
    ['an entry on one line', '- { target: 5 min, name: a/b }', '- { target: 5 min, name: a/b, doneWhen: [ci] }'],
    ['an empty key on one line', '- { name: a/b, doneWhen: }', '- { name: a/b, doneWhen: [ci] }'],
    ['an empty key before others on one line', '- { doneWhen: , name: a/b }', '- { doneWhen: [ci] , name: a/b }'],
    ['the end of the file', '- name: a/b', '- name: a/b\n  doneWhen: [ci]'],
    ['another repository', '- name: a/c', null],
    ['an empty key that is not left out', '- name: a/b\n  doneWhen: null', null],
  ])('%s', (_, before, after) => {
    const text = `version: 1\nrepositories:\n${before}`
    expect(writeDoneWhen(text, answer('a/b', 'ci'))).toBe(after && `version: 1\nrepositories:\n${after}`)
  })

  test('a file without repositories', () => {
    expect(writeDoneWhen('version: 1\n', answer('a/b', 'ci'))).toBeNull()
  })
  test('line ends of Windows stay', () => {
    const text = 'version: 1\r\nrepositories:\r\n  - name: a/b\r\n    target: 5 min\r\n'
    const expected = 'version: 1\r\nrepositories:\r\n  - name: a/b\r\n    doneWhen: [ci]\r\n    target: 5 min\r\n'
    expect(writeDoneWhen(text, answer('a/b', 'ci'))).toBe(expected)
    const empty = 'version: 1\r\nrepositories:\r\n  - name: a/b\r\n    doneWhen:\r\n'
    expect(writeDoneWhen(empty, answer('a/b', 'ci'))).toBe(empty.replace('doneWhen:', 'doneWhen: [ci]'))
  })

  test('several answers, with any names', async () => {
    const name = fc
      .string({ unit: 'binary', minLength: 1 })
      .map((text) => text.replaceAll(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]/gu, '#'))
    const names = fc.uniqueArray(name, { minLength: 1 })
    await fc.assert(
      fc.property(names, names, names, (guess, one, two) => {
        const text = first([
          { name: 'acme/shop', doneWhen: [], noJobs: [], guess: guessed(guess) },
          { name: 'acme/api', doneWhen: [], noJobs: [], guess: guessed([]) },
          { name: 'acme/web', doneWhen: guess, noJobs: [], guess: guessed([]) },
        ])
        const answers = new Map([
          ['acme/shop', one],
          ['acme/api', two],
        ])
        const result = readSettings(writeDoneWhen(text, answers) ?? '')
        const found = 'settings' in result ? result.settings.repositories.map(({ doneWhen }) => doneWhen) : result
        expect(found).toEqual([one, two, guess])
      }),
      { numRuns: 500 },
    )
  })
})
