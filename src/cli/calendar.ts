import type { Day, Ms } from '../core/contract.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
/** All changes of clocks since 1980 happened at a quarter of an hour. */
const STEP = 15 * MINUTE

const formats = new Map<string, Intl.DateTimeFormat>()

/** How far the clocks of a time zone are ahead of UTC at a moment. */
function offsetAt(time: Ms, timeZone: string): Ms {
  let format = formats.get(timeZone)
  if (!format) {
    const digits = 'numeric'
    const parts = { year: digits, month: digits, day: digits, hour: digits, minute: digits, second: digits } as const
    format = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', ...parts })
    formats.set(timeZone, format)
  }
  const part = new Map(format.formatToParts(time).map(({ type, value }) => [type, Number(value)]))
  const [year = 0, month = 1, day, hour, minute, second] = (
    ['year', 'month', 'day', 'hour', 'minute', 'second'] as const
  ).map((name) => part.get(name) ?? 0)
  return Date.UTC(year, month - 1, day, hour, minute, second) - Math.floor(time / 1000) * 1000
}

/** The next change of the clocks after a moment, or `until` if there is none before. */
function nextChange(time: Ms, until: Ms, timeZone: string): Ms {
  const offset = offsetAt(time, timeZone)
  for (let day = time; day < until; day += DAY) {
    if (offsetAt(Math.min(day + DAY, until), timeZone) === offset) continue
    let step = Math.floor(day / STEP) * STEP + STEP
    while (offsetAt(step, timeZone) === offset) step += STEP
    return step
  }
  return until
}

/** Every day of a time zone that has a part between two moments, whole. */
export function calendar(from: Ms, to: Ms, timeZone: string): Day[] {
  const days: Day[] = []
  // Two days more on each side, so that the first and the last day are whole.
  const end = to + 2 * DAY
  let time = Math.floor(from / STEP) * STEP - 2 * DAY
  while (time < end) {
    const change = nextChange(time, end, timeZone)
    const offset = offsetAt(time, timeZone)
    while (time < change) {
      const local = time + offset
      const date = new Date(local).toISOString().slice(0, 10)
      const next = Math.min(change, time + HOUR - (local % HOUR))
      let day = days.at(-1)
      if (day?.date !== date) {
        day = { date, weekday: (Math.floor(local / DAY) + 3) % 7, start: time, end: next, hours: [] }
        days.push(day)
      }
      day.end = next
      day.hours.push({ hour: Math.floor((local % DAY) / HOUR), start: time, end: next })
      time = next
    }
  }
  return days.filter((day) => day.end > from && day.start < to)
}

/** The first moment of a day, for example of `2026-12-07`. */
export function dayStart(date: string, timeZone: string): Ms {
  const noon = Date.parse(`${date}T12:00:00Z`)
  const day = calendar(noon - DAY, noon + DAY, timeZone).find((candidate) => candidate.date === date)
  if (!day) throw new Error(`${date} does not exist in ${timeZone}`)
  return day.start
}

/** The day of a moment, for example `2026-12-07`. */
export const dayOf = (time: Ms, timeZone: string): string =>
  new Date(time + offsetAt(time, timeZone)).toISOString().slice(0, 10)

/** The time of day of a moment, for example `14:05`. */
export const timeOfDay = (time: Ms, timeZone: string): string =>
  new Date(time + offsetAt(time, timeZone)).toISOString().slice(11, 16)
