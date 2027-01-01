import { describe, expect, test } from 'vitest'
import { aHistory, at, HOUR, type JobFields, MINUTE, SECOND } from '../../../test/history.ts'
import { calendar } from '../../cli/calendar.ts'
import type { Day } from '../contract.ts'
import { waitingByHour, waitOf } from './waiting.ts'

const jobs = (...fields: JobFields[]) => aHistory([{ jobs: fields }]).jobs
const wait = (from: string, to: string): JobFields => ({ ready: at(from), started: at(to), ended: at(to) + MINUTE })
/** The hours in which something waited. */
const hours = (days: readonly Day[], ...fields: JobFields[]) =>
  waitingByHour(jobs(...fields), days).filter(({ waiting }) => waiting > 0)
const days = (from: string, to: string) => calendar(at(from), at(to), 'UTC')

describe('how long a job waited', () => {
  const waits = (fields: JobFields) => jobs(fields).map(waitOf)[0]
  const ready = at('07T09:00')
  test('until it got one', () => {
    expect(waits({ ready, started: ready + 5 * SECOND })).toEqual({ from: ready, to: ready + 5 * SECOND })
  })
  test('until it was cancelled, if it never got one', () => {
    expect(waits({ ready, started: null, ended: ready + MINUTE })).toEqual({ from: ready, to: ready + MINUTE })
  })
  test('not at all if it still waits, for whatever, or never could start', () => {
    for (const open of ['queued', 'waiting', 'pending']) {
      expect(waits({ ready, started: null, ended: null, open })).toBeNull()
    }
    expect(waits({ ready: null, started: null })).toBeNull()
  })
  test('more than 25 hours are something else, because GitHub ends a job that has waited 24 hours for a runner', () => {
    const [long, longer] = [ready + 25 * HOUR, ready + 25 * HOUR + SECOND]
    expect(waits({ ready, started: null, ended: long })).toEqual({ from: ready, to: long })
    expect(waits({ ready, started: null, ended: longer })).toBeNull()
    expect(waits({ ready, started: longer })).toBeNull()
  })
})

describe('6.7: waiting jobs by hour of the day', () => {
  test('every hour is there, with the average of all days', () => {
    const two = days('07T00:00', '09T00:00')
    expect(waitingByHour([], two).map(({ hour }) => hour)).toEqual(Array.from({ length: 24 }, (_, i) => i))
    // three jobs for half an hour on one of two days
    const three = Array.from({ length: 3 }, () => wait('07T09:15', '07T09:45'))
    expect(hours(two, ...three)).toEqual([{ hour: 9, waiting: 0.8 }]) // 0.75, exactly half goes up
  })
  test('a wait over midnight counts on both days', () => {
    expect(hours(days('07T00:00', '08T00:00'), wait('07T22:30', '08T01:00'))).toEqual([
      { hour: 22, waiting: 0.5 },
      { hour: 23, waiting: 1 },
    ])
    expect(hours(days('08T00:00', '09T00:00'), wait('07T22:30', '08T01:00'))).toEqual([{ hour: 0, waiting: 1 }])
  })
  test('days that are not in the period do not count', () => {
    const [monday, , wednesday] = days('07T00:00', '10T00:00')
    const chosen = [monday, wednesday].filter((day) => day !== undefined)
    expect(hours(chosen, wait('07T23:00', '08T20:00'), wait('08T21:00', '09T01:00'))).toEqual([
      { hour: 0, waiting: 0.5 },
      { hour: 23, waiting: 0.5 },
    ])
  })
  test('an hour that occurs twice counts with both', () => {
    const start = at('07T00:00')
    const day: Day = {
      date: '2026-12-07',
      weekday: 0,
      start,
      end: start + 3 * HOUR,
      hours: [22, 23, 23].map((hour, i) => ({ hour, start: start + i * HOUR, end: start + (i + 1) * HOUR })),
    }
    expect(hours([day], wait('07T01:00', '07T02:00'))).toEqual([{ hour: 23, waiting: 0.5 }])
    expect(hours([day], wait('07T01:00', '07T03:00'))).toEqual([{ hour: 23, waiting: 1 }])
  })
})
