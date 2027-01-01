import * as fc from 'fast-check'
import { expect, test } from 'vitest'
import { aboutTime, timeFor } from './estimate.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const NOW = Date.parse('2026-12-31T10:00:00Z')
const limit = (remaining: number, minutes: number, all = 5000) => ({
  limit: all,
  remaining,
  reset: NOW + minutes * MINUTE,
})

test.each([
  ['few requests take as long as GitHub needs to answer', 300, limit(5000, 60), 2 * MINUTE],
  ['20,000 requests: 4 hours of 4,000, then 4,000 more at 0.4 s', 20_000, limit(5000, 60), 4 * HOUR + 4000 * 400],
  ['the rest of this hour is used up', 1000, limit(1000, 30), 30 * MINUTE + 1000 * 400],
  ['of this hour 100 are left', 1100, limit(1100, 30), 30 * MINUTE + 1000 * 400],
  ['slow answers fill the hours, not the limit', 12_000, limit(15_000, 60, 15_000), 12_000 * 400],
  ['the limit of the token of a workflow: 800 an hour', 1600, limit(1000, 60, 1000), HOUR + 800 * 400],
  ['an hour that is over: the next one began now', 1000, limit(1000, -10), 1000 * 400],
  ['no limit known', 100, null, 100 * 400],
  ['nothing to do', 0, limit(0, 30), 0],
])('%s', (_, requests, state, expected) => {
  expect(timeFor(requests, state, NOW, 400)).toBe(expected)
})
test('answers so slow that an hour is over before its limit is used up', () => {
  expect(timeFor(6000, limit(5000, 60), NOW, 2000)).toBe(6000 * 2000)
  expect(timeFor(6000, limit(5000, 30), NOW, 2000)).toBe(6000 * 2000)
})

test.each([
  [0, 'less than a minute'],
  [59_000, 'less than a minute'],
  [MINUTE, 'about 1 minute'],
  [19.6 * MINUTE, 'about 20 minutes'],
  [89 * MINUTE, 'about 89 minutes'],
  [91 * MINUTE, 'about 2 hours'],
  [4.4 * HOUR, 'about 4 hours'],
  [52 * HOUR, 'about 52 hours'],
  [30 * 24 * HOUR, 'about 720 hours'],
  [30 * 24 * HOUR + 1, 'more than 30 days'],
])('%i ms are %s', (time, words) => {
  expect(aboutTime(time)).toBe(words)
})

test('it ends with words for every input, also for one that cannot be', async () => {
  const odd = [0, -0, -1, -500, 1e-9, 1e300, Infinity, -Infinity, Number.NaN]
  const number = fc.oneof(fc.constantFrom(...odd), fc.integer(), fc.double())
  const state = fc.option(fc.record({ limit: number, remaining: number, reset: number }))
  await fc.assert(
    fc.property(number, state, number, number, (requests, known, now, perRequest) => {
      const words = aboutTime(timeFor(requests, known, now, perRequest))
      expect(words).toMatch(/^(less than a minute|about 1 minute|about \d+ (minutes|hours)|more than 30 days)$/)
    }),
    { numRuns: 5000 },
  )
})
