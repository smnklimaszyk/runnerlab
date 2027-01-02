import { expect, test } from 'vitest'
import { counted, dayInWords, grouped, listed, minutesInWords, nthWorst, periodInWords, waitInWords } from './words.ts'

test.each([
  [0, '0'],
  [999, '999'],
  [1000, '1,000'],
  [3120, '3,120'],
  [1234567, '1,234,567'],
])('%i is written %s', (number, text) => {
  expect(grouped(number)).toBe(text)
})
test('one and many', () => {
  expect(counted(1, 'job')).toBe('1 job')
  expect(counted(0, 'job')).toBe('0 jobs')
  expect(counted(2100, 'job')).toBe('2,100 jobs')
  expect(counted(2, 'repository', 'repositories')).toBe('2 repositories')
})
test('days', () => {
  expect(dayInWords('2026-12-07')).toBe('7 December 2026')
  expect(dayInWords('2026-01-31', '2026-12-31')).toBe('31 January')
  expect(dayInWords('2025-12-31', '2026-12-31')).toBe('31 December 2025')
})
test('lists', () => {
  expect(listed(['a'])).toBe('a')
  expect(listed(['a', 'b'])).toBe('a and b')
  expect(listed(['a', 'b', 'c'])).toBe('a, b and c')
})
test.each([
  [['2026-12-07'], '7 December 2026'],
  [['2026-12-01', '2026-12-02', '2026-12-29'], '1 to 29 December 2026'],
  [['2026-12-14', '2026-12-18'], '14 to 18 December 2026'],
  [['2026-11-30', '2026-12-28'], '30 November to 28 December 2026'],
  [['2026-12-15', '2027-01-13'], '15 December 2026 to 13 January 2027'],
])('the period of %j is %s', (days, text) => {
  expect(periodInWords(days)).toBe(text)
})
test.each([
  [1, 'worst'],
  [2, 'second worst'],
  [3, 'third worst'],
  [10, 'tenth worst'],
  [11, '11th worst'],
  [21, '21st worst'],
  [22, '22nd worst'],
  [23, '23rd worst'],
  [111, '111th worst'],
  [112, '112th worst'],
  [113, '113th worst'],
  [121, '121st worst'],
])('number %i is the %s', (number, text) => {
  expect(nthWorst(number)).toBe(text)
})
test.each([
  [0, '0 s'],
  [59, '59 s'],
  [60, '1 min'],
  [340, '5 min 40 s'],
  [3900, '65 min'],
])('a wait of %i seconds is %s', (seconds, text) => {
  expect(waitInWords(seconds)).toBe(text)
})
test('minutes', () => {
  expect(minutesInWords(0)).toBe('under a minute')
  expect(minutesInWords(11)).toBe('11 min')
  expect(minutesInWords(1200)).toBe('1,200 min')
})
