import * as fc from 'fast-check'
import { expect, test } from 'vitest'
import { calendar, dayOf, dayStart, timeOfDay } from './calendar.ts'

const HOUR = 3_600_000
const DAY = 24 * HOUR
const time = (text: string) => Date.parse(text)
const iso = (moment: number | undefined) => new Date(moment ?? Number.NaN).toISOString()

test('a day begins at midnight in the time zone of the settings', () => {
  const [day] = calendar(time('2026-12-07T12:00:00Z'), time('2026-12-07T12:00:01Z'), 'Europe/Berlin')
  expect(day).toMatchObject({ date: '2026-12-07', weekday: 0 })
  expect([iso(day?.start), iso(day?.end)]).toEqual(['2026-12-06T23:00:00.000Z', '2026-12-07T23:00:00.000Z'])
  expect(day?.hours.map(({ hour }) => hour)).toEqual(Array.from({ length: 24 }, (_, i) => i))
})

test('every day that the time touches comes whole', () => {
  const days = calendar(time('2026-12-04T23:30:00Z'), time('2026-12-07T00:00:00Z'), 'UTC')
  expect(days.map(({ date, weekday }) => [date, weekday])).toEqual([
    ['2026-12-04', 4],
    ['2026-12-05', 5],
    ['2026-12-06', 6],
  ])
})

test('in spring a day has 23 hours, in autumn 25 with one hour twice', () => {
  const [spring] = calendar(time('2027-03-28T12:00:00Z'), time('2027-03-28T12:00:01Z'), 'Europe/Berlin')
  const [autumn] = calendar(time('2027-10-31T12:00:00Z'), time('2027-10-31T12:00:01Z'), 'Europe/Berlin')
  expect(spring?.hours.map(({ hour }) => hour).slice(0, 5)).toEqual([0, 1, 3, 4, 5])
  expect(((spring?.end ?? 0) - (spring?.start ?? 0)) / HOUR).toBe(23)
  expect(autumn?.hours.map(({ hour }) => hour).slice(0, 5)).toEqual([0, 1, 2, 2, 3])
  expect(((autumn?.end ?? 0) - (autumn?.start ?? 0)) / HOUR).toBe(25)
})

test('time zones with half hours, also when only half an hour is changed', () => {
  expect(iso(dayStart('2026-12-07', 'Asia/Kolkata'))).toBe('2026-12-06T18:30:00.000Z')
  const [day] = calendar(time('2027-04-04T00:00:00Z'), time('2027-04-04T00:00:01Z'), 'Australia/Lord_Howe')
  expect(((day?.end ?? 0) - (day?.start ?? 0)) / HOUR).toBe(24.5)
  // at two o'clock it is half past one again
  expect(day?.hours.slice(0, 4).map(({ hour, start, end }) => [hour, (end - start) / HOUR])).toEqual([
    [0, 1],
    [1, 1],
    [1, 0.5],
    [2, 1],
  ])
})

test('a day that begins at one o’clock, because the clocks are changed at midnight', () => {
  const start = dayStart('2027-03-28', 'Asia/Beirut')
  expect(calendar(start, start + 1, 'Asia/Beirut')[0]?.hours[0]).toMatchObject({ hour: 1, start })
})

test('days and hours cover the time without a gap or an overlap', async () => {
  const zones = (
    'UTC Europe/Berlin Europe/London America/New_York America/St_Johns America/Sao_Paulo Asia/Kolkata Asia/Kathmandu ' +
    'Asia/Tokyo Africa/Casablanca Pacific/Auckland Pacific/Chatham'
  ).split(' ')
  await fc.assert(
    fc.property(
      fc.constantFrom(...zones),
      fc.integer({ min: 0, max: 5 * 365 * 24 }),
      fc.integer({ min: 1, max: 500 }),
      (zone, first, hours) => {
        const from = time('2025-01-01T00:00:00Z') + first * HOUR
        const to = from + hours * HOUR
        const days = calendar(from, to, zone)
        expect(days[0]?.start).toBeLessThanOrEqual(from)
        expect(days[0]?.end).toBeGreaterThan(from)
        expect(days.at(-1)?.end).toBeGreaterThanOrEqual(to)
        expect(days.at(-1)?.start).toBeLessThan(to)
        for (const [i, day] of days.entries()) {
          if (i > 0) expect(day.start).toBe(days[i - 1]?.end)
          expect(day.hours[0]?.start).toBe(day.start)
          expect(day.hours.at(-1)?.end).toBe(day.end)
          for (const [j, hour] of day.hours.entries()) if (j > 0) expect(hour.start).toBe(day.hours[j - 1]?.end)
          const text = new Intl.DateTimeFormat('en-CA', { timeZone: zone, dateStyle: 'short' }).format(day.start)
          expect(text).toBe(day.date)
          expect(new Date(`${day.date}T12:00:00Z`).getUTCDay()).toBe((day.weekday + 1) % 7)
          expect(day.end - day.start).toBeLessThanOrEqual(DAY + HOUR)
        }
      },
    ),
    { numRuns: 300 },
  )
})

test('the day and the time of day of a moment', () => {
  const moment = Date.parse('2026-12-31T23:30:59Z')
  expect([dayOf(moment, 'UTC'), timeOfDay(moment, 'UTC')]).toEqual(['2026-12-31', '23:30'])
  expect([dayOf(moment, 'Europe/Berlin'), timeOfDay(moment, 'Europe/Berlin')]).toEqual(['2027-01-01', '00:30'])
  expect([dayOf(moment, 'America/New_York'), timeOfDay(moment, 'America/New_York')]).toEqual(['2026-12-31', '18:30'])
})
