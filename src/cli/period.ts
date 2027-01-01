import { dayInWords } from '../core/answer/words.ts'
import type { Ms, Stretch } from '../core/contract.ts'
import { dayStart } from './calendar.ts'
import { EXIT, Problem } from './problems.ts'

const DAY = 86_400_000

/** The options `--from` and `--to`: days, both included. */
export interface PeriodOptions {
  from?: string | undefined
  to?: string | undefined
}

const isDay = (text: string) => {
  const time = /^\d{4}-\d\d-\d\d$/.test(text) ? Date.parse(`${text}T00:00:00Z`) : Number.NaN
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(text)
}

export function checkPeriod(options: PeriodOptions): void {
  for (const name of ['from', 'to'] as const) {
    const text = options[name]
    if (text !== undefined && !isDay(text))
      throw new Problem(`--${name} must be a day that exists, written like 2026-12-01.`, EXIT.usage)
  }
  if (options.from !== undefined && options.to !== undefined && options.from > options.to)
    throw new Problem('--from must not be after --to.', EXIT.usage)
}

/** The time between the two days, in a time zone. What is missing comes from `all`, in which GitHub can have runs. */
export function timeOf(options: PeriodOptions, timeZone: string, all: Stretch): Stretch {
  const from = options.from === undefined ? all.from : dayStart(options.from, timeZone)
  const next = (day: string): Ms =>
    dayStart(new Date(Date.parse(`${day}T00:00:00Z`) + DAY).toISOString().slice(0, 10), timeZone)
  const to = options.to === undefined ? all.to : Math.min(all.to, next(options.to))
  if (options.to !== undefined && to <= all.from) {
    const until = dayInWords(options.to)
    throw new Problem(`GitHub keeps no run longer than 400 days, so there is nothing until ${until}.`, EXIT.usage)
  }
  if (from >= to) throw new Problem('--from is in the future.', EXIT.usage)
  return { from, to }
}
