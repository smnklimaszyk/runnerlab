import type { Day, Job, Stretch } from '../contract.ts'
import { LONGEST_WAIT } from '../thresholds.ts'
import { halfUp } from './values.ts'

/**
 * Rule 6.7: the time from the moment in which a job could start until it got a runner or was cancelled. GitHub does not
 * say why it waited: it can also have been an approval, a timer or another run. null: it never could start, still waits,
 * or waited too long for a runner to be the reason.
 */
export function waitOf({ ready, started, ended }: Job): Stretch | null {
  const to = started ?? ended
  return ready === null || to === null || to - ready > LONGEST_WAIT ? null : { from: ready, to }
}

/** Rule 6.7: how many jobs waited in each hour of the day, on the average of these days, to a tenth. */
export function waitingByHour(jobs: readonly Job[], days: readonly Day[]): { hour: number; waiting: number }[] {
  const waits = jobs.flatMap((job) => waitOf(job) ?? []).filter(({ from, to }) => from < to)
  const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, waited: 0, length: 0 }))
  for (const day of days) {
    const ofDay = waits.filter(({ from, to }) => from < day.end && to > day.start)
    for (const { hour, start, end } of day.hours) {
      const sum = hours[hour]
      if (!sum) continue
      sum.length += end - start
      for (const { from, to } of ofDay) sum.waited += Math.max(0, Math.min(to, end) - Math.max(from, start))
    }
  }
  return hours.map(({ hour, waited, length }) => ({
    hour,
    waiting: length > 0 ? halfUp((10 * waited) / length) / 10 : 0,
  }))
}
