import { expect, test } from 'vitest'
import { createProgress, readable } from './progress.ts'

const terminal = { columns: () => 40, ask: async () => '' }

test('a message in a terminal is broken between words, but a line that begins with a space stays', () => {
  const text = 'Nothing is saved yet of these repositories. Next:\n  runnerlab import acme/shop acme/website acme/docs'
  expect(readable({ terminal }, text)).toBe(
    'Nothing is saved yet of these\nrepositories. Next:\n  runnerlab import acme/shop acme/website acme/docs',
  )
  expect(readable({ terminal: null }, text)).toBe(text)
})

test('a message can never move or colour the text of the terminal, also not from a line to copy', () => {
  const text = 'Not known: "a\u001B[31mb"\r\n  runnerlab import acme/shop\u001B]0;title\u0007\u202E'
  for (const world of [{ terminal }, { terminal: null }]) {
    expect(readable(world, text)).toBe('Not known: "a[31mb"\n  runnerlab import acme/shop]0;title')
  }
})

test('a text about the work is as long as a line at most, and goes away before a message', () => {
  const out: string[] = []
  const world = {
    terminal,
    now: () => 0,
    out: (text: string) => void out.push(text),
    err: (text: string) => void out.push(text),
  }
  const progress = createProgress(world)
  progress.show('x'.repeat(50))
  progress.say('Done.')
  progress.say('Next.')
  expect(out).toEqual([`\r\u001B[K${'x'.repeat(39)}`, '\r\u001B[K', 'Done.\n', 'Next.\n'])
  progress.show('More.')
  progress.note('A problem.')
  expect(out.slice(4)).toEqual(['\r\u001B[KMore.', '\r\u001B[K', 'A problem.\n'])
})
