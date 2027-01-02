import { counted } from '../core/answer/words.ts'
import type { Ms } from '../core/contract.ts'
import { type Limit, reserveOf } from '../github/client.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
/** An estimate goes no further. */
const LONGEST = 30 * 24 * HOUR

/** How long an import takes: GitHub allows so many requests an hour, and each takes its time. */
export function timeFor(requests: number, limit: Limit | null, now: Ms, perRequest: Ms): Ms {
  if (!limit) return requests * perRequest
  const reserve = reserveOf(limit.limit)
  let left = requests
  let time = now
  let reset = Math.max(now, limit.reset)
  let allowed = limit.remaining - reserve
  for (let hour = 0; hour <= LONGEST / HOUR; hour++) {
    const possible = Math.max(0, Math.min(allowed, Math.floor((reset - time) / perRequest)))
    if (left <= possible) return time + left * perRequest - now
    left -= possible
    time = reset
    reset += HOUR
    allowed = limit.limit - reserve
  }
  return Infinity
}

export function aboutTime(time: Ms): string {
  if (!(time <= LONGEST)) return 'more than 30 days'
  if (time < MINUTE) return 'less than a minute'
  if (time < 90 * MINUTE) return `about ${counted(Math.round(time / MINUTE), 'minute')}`
  return `about ${counted(Math.round(time / HOUR), 'hour')}`
}
