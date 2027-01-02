import * as fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { byOrder, isReadTwice, slicesOf, toList } from './stretches.ts'

const DAY = 86_400_000
const HOUR = 3_600_000
const NOW = Date.parse('2026-12-31T10:00:00Z')
const before = (days: number) => NOW - days * DAY

describe('what is listed (again)', () => {
  test('nothing was read', () => {
    expect(toList([], before(400), NOW)).toEqual([{ from: before(400), to: NOW }])
  })
  test('a run can be repeated for 30 days, so the last 32 days before the last import are listed again', () => {
    const reads = [{ at: before(1), from: before(400), to: before(1) }]
    expect(toList(reads, before(400), NOW)).toEqual([{ from: before(33), to: NOW }])
  })
  test('an import once in 40 days', () => {
    const reads = [{ at: before(40), from: before(400), to: before(40) }]
    expect(toList(reads, before(400), NOW)).toEqual([{ from: before(72), to: NOW }])
  })
  test('what was never read between two imports', () => {
    const reads = [
      { at: before(100), from: before(400), to: before(300) },
      { at: before(100), from: before(250), to: before(200) },
    ]
    expect(toList(reads, before(420), before(220))).toEqual([
      { from: before(420), to: before(400) },
      { from: before(300), to: before(250) },
    ])
  })
  test('nothing is left', () => {
    expect(toList([{ at: NOW, from: before(400), to: NOW }], before(90), before(60))).toEqual([])
  })
  test('a moment is listed exactly if no import read it more than 32 days later', async () => {
    const hour = fc.integer({ min: 0, max: 24 * 100 }).map((hours) => NOW - hours * HOUR)
    const read = fc.tuple(hour, hour, hour).map((times) => {
      const [from = 0, to = 0, at = 0] = times.toSorted((a, b) => a - b)
      return { from, to, at }
    })
    await fc.assert(
      fc.property(fc.array(read, { maxLength: 6 }), hour, (reads, moment) => {
        const listed = toList(reads, before(90), NOW).some(({ from, to }) => moment >= from && moment < to)
        const enough = reads.some(({ from, to, at }) => moment >= from && moment < to && at > moment + 32 * DAY)
        expect(listed).toBe(moment >= before(90) && moment < NOW && !enough)
      }),
      { numRuns: 1000 },
    )
  })
})

describe('days with something that had not ended when it was saved', () => {
  const dayOf = (time: number) => Math.floor(time / DAY) * DAY
  /** One import after another, each of which reads everything. */
  const readAt = (...ages: number[]) => ages.map((age) => ({ at: before(age), from: before(400), to: before(age) }))

  test('are listed for 65 days, because a run can be repeated after 30 days and then take 35 days', () => {
    const [day, last, old] = [dayOf(before(50)), dayOf(before(66)), dayOf(before(67))]
    expect(toList(readAt(1), before(400), NOW, [day, last, old])).toEqual([
      // the import a day ago was 65 days after this moment
      { from: before(66), to: last + DAY },
      { from: day, to: day + DAY },
      { from: before(33), to: NOW },
    ])
  })
  test('also if nobody imported when they were 65 days old', () => {
    const day = dayOf(before(80))
    expect(toList(readAt(40, 30), before(400), NOW, [day])).toEqual([
      { from: day, to: day + DAY },
      { from: before(62), to: NOW },
    ])
  })
  test('only in the time that is asked for', () => {
    const [first, last] = [dayOf(before(50)), dayOf(before(45))]
    expect(toList(readAt(1), first + HOUR, last + HOUR, [dayOf(before(55)), first, last])).toEqual([
      { from: first + HOUR, to: first + DAY },
      { from: last, to: last + HOUR },
    ])
  })
  test('one that is listed anyway is listed once', () => {
    expect(toList(readAt(1), before(400), NOW, [dayOf(before(33)), dayOf(before(5))])).toEqual([
      { from: dayOf(before(33)), to: NOW },
    ])
  })
})

describe('what one import perhaps did not see completely is listed once more', () => {
  /** What an import read, all in days before now. `hidden`: so many runs GitHub counted but did not show. */
  const read = (at: number, from: number, to: number, hidden?: number) => ({
    at: before(at),
    from: before(from),
    to: before(to),
    hidden,
  })
  const newest = { from: before(33), to: NOW }

  test('the time of a list with hidden runs, also if it is old', () => {
    const reads = [read(1, 400, 200), read(1, 200, 100, 3), read(1, 100, 1)]
    expect(toList(reads, before(400), NOW)).toEqual([{ from: before(200), to: before(100) }, newest])
  })
  test.each([
    ['still hides them', 3],
    ['shows them all', undefined],
  ])('the second time is the last one: GitHub %s', (_, hidden) => {
    const reads = [read(1, 400, 1, 3), read(0.5, 300, 100, hidden)]
    expect(toList(reads, before(400), before(33))).toEqual([
      { from: before(400), to: before(300) },
      { from: before(100), to: before(33) },
    ])
  })
  test('two lines of one import are one look', () => {
    const reads = [read(1, 400, 1, 3), read(1, 300, 100)]
    expect(toList(reads, before(400), NOW)).toEqual([{ from: before(400), to: NOW }])
  })
  test('only in the time that is asked for', () => {
    const reads = [read(1, 400, 1, 3)]
    expect(toList(reads, before(90), before(60))).toEqual([{ from: before(90), to: before(60) }])
  })
  test('days that somebody names, as whole days in UTC', () => {
    const day = Math.floor(before(80) / DAY) * DAY
    expect(toList([read(1, 400, 1)], before(400), NOW, [], [day])).toEqual([{ from: day, to: day + DAY }, newest])
    expect(toList([read(1, 400, 1)], day + HOUR, day + 2 * HOUR, [], [day, day + DAY])).toEqual([
      { from: day + HOUR, to: day + 2 * HOUR },
    ])
  })
  test('two looks shortly after each other can see the same outage, so they are like one', () => {
    const apart = (hours: number) => [read(1, 400, 1, 3), read(1 - hours / 24, 400, 1, 3)]
    const all = [{ from: before(90), to: before(60) }]
    expect(toList(apart(11.9), before(90), before(60))).toEqual(all)
    expect(toList(apart(12), before(90), before(60))).toEqual([])
    // one between the two changes nothing
    expect(toList([...apart(12), read(0.9, 400, 1, 3)], before(90), before(60))).toEqual([])
    // a list with all runs needs no second look, however soon it came
    expect(toList([read(1, 400, 1, 3), read(0.99, 400, 1)], before(90), before(60))).toEqual([])
  })
  test('the one that counts is the last one, because a run that was repeated late can be among the hidden ones', () => {
    // the import before saw all of these days, but people could still repeat their runs then
    const reads = [read(2, 400, 2), read(1, 40, 1, 3)]
    expect(toList(reads, before(400), NOW)).toEqual([{ from: before(34), to: NOW }])
  })
  test('if GitHub never shows some runs, every import lists one day more, and not the whole time again', () => {
    const reads = [read(60, 400, 60, 1)]
    const listed = Array.from({ length: 60 }, (_, i) => {
      const age = 59 - i
      const stretches = toList(reads, before(400), before(age))
      for (const { from, to } of stretches) reads.push({ at: before(age), from, to, hidden: 1 })
      return stretches.reduce((sum, { from, to }) => sum + to - from, 0) / DAY
    })
    expect(listed).toEqual([341, ...Array.from({ length: 59 }, () => 34)])
  })
  test('whether two imports have read a moment', () => {
    const reads = [read(9, 100, 9), read(9, 50, 20), read(5, 50, 5), read(3, 30, 20)]
    expect(isReadTwice(reads, before(60), 0)).toBe(false)
    expect(isReadTwice(reads, before(50), 0)).toBe(true)
    // half a day must lie between them
    const soon = (hours: number) => [read(1, 50, 1), read(1 - hours / 24, 50, 1), read(1 - hours / 24, 9, 1)]
    expect([11.9, 12].map((hours) => isReadTwice(soon(hours), before(40), 0))).toEqual([false, true])
    // only what was read since a run has changed for the last time counts, from the same second on
    expect(isReadTwice(reads, before(30), before(5))).toBe(true)
    expect(isReadTwice(reads, before(30), before(5) + 1)).toBe(false)
    // the end does not belong to a time
    expect(isReadTwice(reads, before(9), 0)).toBe(false)
    expect(isReadTwice(reads, before(9) - 1, 0)).toBe(true)
  })
})

describe('in which order days are loaded', () => {
  const ages = (slices: { from: number }[]) => slices.map(({ from }) => Math.floor(NOW / DAY) - Math.floor(from / DAY))

  test('the newest 35 days, the newest first, then the oldest first, because GitHub deletes those next', () => {
    const slices = slicesOf([{ from: before(59), to: NOW }], NOW)
    const newest = Array.from({ length: 35 }, (_, i) => i)
    const oldest = Array.from({ length: 25 }, (_, i) => 59 - i)
    expect(ages(slices)).toEqual([...newest, ...oldest])
  })
  test('every piece lies within one day in UTC, and together they are the whole time', () => {
    const stretches = [
      { from: before(3) + 5, to: before(2) },
      { from: before(1), to: NOW },
    ]
    const slices = slicesOf(stretches, NOW)
    for (const { from, to } of slices) expect(Math.floor(from / DAY)).toBe(Math.floor((to - 1) / DAY))
    const sorted = slices.toSorted((a, b) => a.from - b.from)
    expect(sorted.map(({ from }) => from)).toEqual([before(3) + 5, before(2) - 10 * HOUR, before(1), NOW - 10 * HOUR])
    expect(sorted.reduce((sum, { from, to }) => sum + to - from, 0)).toBe(2 * DAY - 5)
  })
  test('the order is the same over several repositories', () => {
    const days = [40, 3, 60, 0].map((age) => ({ from: before(age), to: before(age) + HOUR }))
    expect(ages(days.toSorted(byOrder(NOW)))).toEqual([0, 3, 60, 40])
  })
})
