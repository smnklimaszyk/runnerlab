import { describe, expect, test } from 'vitest'
import { aHistory, DAY, HOUR, MINUTE, MONDAY, type RunFields } from '../../../test/history.ts'
import type { Day, Stretch } from '../contract.ts'
import { beginningOf, daysWithHoles, gapsOf, join, lostSince } from './gaps.ts'

const now = MONDAY + 40 * DAY
const gaps = (runs: RunFields[]) => gapsOf(aHistory(runs).runs)
const begins = (runs: RunFields[]) => beginningOf(aHistory(runs).runs, { from: MONDAY, to: now })
/** After how many days the history begins. null: nothing is missing before it. */
const beginning = (runs: RunFields[]) => {
  const found = begins(runs)
  return found === null ? null : (found.at - MONDAY) / DAY
}
/** Runs of one workflow, `every` hours apart. */
const series = (count: number, first: number, start: number, every: number, workflowId = 10): RunFields[] =>
  Array.from({ length: count }, (_, i) => ({
    id: workflowId * 1_000_000 + first + i,
    number: first + i,
    workflowId,
    created: MONDAY + start * DAY + i * every * HOUR,
  }))

describe('7: missing run numbers', () => {
  /** Runs with these numbers, a day apart. */
  const inOrder = (...numbers: number[]) =>
    numbers.map((number, i) => ({ id: number, number, created: MONDAY + i * DAY }))
  test('a complete history has none, also with repeated attempts and in any order of numbers', () => {
    const runs = series(50, 1, 0, 6)
    expect(gaps([...runs, { ...runs[3], attempt: 2 }])).toEqual([])
    expect(gaps(inOrder(1, 3, 2, 4))).toEqual([])
    expect(gaps([])).toEqual([])
  })
  test('the time of a gap goes from the earlier neighbour to the later one', () => {
    expect(gaps(inOrder(1, 7, 2, 3, 8))).toEqual([
      { workflow: 10, from: MONDAY + DAY, to: MONDAY + 3 * DAY, missing: 3 },
    ])
  })
  test('one missing number is named with the time between its neighbours', () => {
    const runs = series(5, 1, 0, 24)
    expect(gaps(runs.toSpliced(2, 1))).toEqual([{ workflow: 10, from: MONDAY + DAY, to: MONDAY + 3 * DAY, missing: 1 }])
  })
  test('3,000 numbers in 20 days, with an old run of another workflow left in the middle: the whole time', () => {
    const runs = [...series(100, 1, 0, 1), ...series(100, 3101, 24, 1), ...series(1, 1, 15, 1, 11)]
    const last = MONDAY + 99 * HOUR
    expect(gaps(runs)).toEqual([{ workflow: 10, from: last, to: MONDAY + 24 * DAY, missing: 3000 }])
  })
  test('of a workflow that runs once a week: the longest time without any run', () => {
    // daily runs, but nothing from day 10 to day 28; the weekly workflow misses three numbers in this time
    const daily = [...series(11, 1, 0, 24), ...series(8, 12, 28, 24)]
    const weekly = [...series(2, 1, 0.1, 168, 11), ...series(1, 6, 35.1, 168, 11)]
    expect(gaps([...daily, ...weekly])).toEqual([
      { workflow: 11, from: MONDAY + 10 * DAY, to: MONDAY + 28 * DAY, missing: 3 },
    ])
  })
  describe('whether a workflow runs often', () => {
    // a workflow with one run on day 0 and the next one on day 28, and others in between
    const between = (missing: number, ...others: RunFields[][]) =>
      gaps([...series(1, 1, 0, 1, 11), ...series(1, 2 + missing, 28, 1, 11), ...others.flat()]).map(({ from, to }) => [
        (from - MONDAY) / DAY,
        (to - MONDAY) / DAY,
      ])
    test('every second working day: ten numbers in four weeks are often, nine are not', () => {
      const others = [series(12, 1, 0, 24), series(9, 13, 20, 24)]
      expect(between(10, ...others)).toEqual([[0, 28]])
      expect(between(9, ...others)).toEqual([[11, 20]])
    })
    test('the silence can begin with its last run, or end with its next one', () => {
      expect(between(3, series(17, 1, 11, 24))).toEqual([[0, 11]])
      expect(between(3, series(17, 1, 0, 24))).toEqual([[16, 28]])
    })
    test('a longer silence before or after the gap does not matter', () => {
      const long = [series(2, 1, -60, 24), series(12, 3, 0, 24), series(9, 15, 20, 24), series(3, 24, 60, 24)]
      expect(between(3, ...long)).toEqual([[11, 20]])
    })
  })
  test('1.6: a run whose jobs are lost counts as missing', () => {
    const runs = series(4, 1, 0, 24).map((run, i) => ({ ...run, lost: i === 1 }))
    expect(gaps(runs)).toEqual([{ workflow: 10, from: MONDAY + DAY, to: MONDAY + DAY, missing: 1 }])
  })
})

describe('7: where the history begins', () => {
  test('with a high number: what was before is missing', () => {
    expect(beginning(series(100, 5001, 10, 6))).toBe(10)
  })
  test.each([
    [1, null],
    [2, null],
    [3, 10],
  ])('with number %d: %s, because the first two numbers belong to a workflow that is younger', (first, day) => {
    expect(beginning(series(100, first, 10, 6))).toBe(day)
  })
  test('a workflow that runs once a week takes no days away', () => {
    expect(begins([...series(200, 1, 20, 2), ...series(3, 57, 10, 168, 11)])).toEqual({
      at: MONDAY + 10 * DAY,
      isQuiet: true,
    })
  })
  test('a workflow that ran five times in the last two weeks is not quiet, four times it is', () => {
    // the repository has enough runs, but all others are of a workflow that is new since the last day
    const isQuiet = (runs: RunFields[]) => begins([...runs, ...series(100, 1, 39, 0.2, 99)])?.isQuiet
    expect(isQuiet(series(4, 57, 40 - 14, 24))).toBe(true)
    expect(isQuiet(series(5, 57, 40 - 14, 24))).toBe(false)
    // a few days say little, so it needs five runs in them too
    expect(isQuiet(series(4, 57, 40 - 4, 24))).toBe(true)
    expect(isQuiet(series(5, 57, 40 - 5, 24))).toBe(false)
    // 14 or 15 runs in 40 days, which have 28.6 working days
    expect(isQuiet(series(14, 57, 0, 48))).toBe(true)
    expect(isQuiet(series(15, 57, 0, 48))).toBe(false)
  })
  test('GitHub deletes the oldest runs first: a workflow that wakes up takes no days away in which others ran', () => {
    const release = series(9, 57, 40 - 14, 24, 11)
    expect(beginning([...series(200, 5001, 0, 4), ...release])).toBe(0)
    expect(beginning([...series(200, 1, 3, 4), ...release])).toBe(3)
  })
  test('runs that it skipped as a whole prove it too', () => {
    const comments = series(200, 5001, 0, 4, 12).map((run): RunFields => ({ ...run, skipped: true, jobs: [] }))
    expect(beginning([...comments, ...series(40, 57, 40 - 7, 3)])).toBe(0)
  })
  test('but a single old run that GitHub left over proves nothing', () => {
    expect(beginning([...series(1, 57, 0, 1, 11), ...series(100, 3101, 25, 2)])).toBe(25)
    expect(beginning([...series(1, 1, 0, 1, 11), ...series(100, 3101, 25, 2)])).toBe(25)
  })
  test('many workflows that each run seldom count together: before their first run nothing is known', () => {
    const many = (count: number, days: number) =>
      Array.from({ length: 30 }, (_, i) => series(count, 50, 10 + i * days, 168, 100 + i)).flat()
    const isKnown = { at: MONDAY + 10 * DAY, isQuiet: false }
    expect([begins(many(4, 0.1)), begins(many(1, 0.5))]).toEqual([isKnown, isKnown])
  })
  test('one push that starts several workflows is only one', () => {
    /** Three workflows with high numbers, and a new one with enough runs for the repository. */
    const isQuiet = (pushes: number) => {
      const old = [11, 12, 13].flatMap((workflowId) => series(pushes, 57, 40 - 14, 24, workflowId))
      const together = old.map((run) => ({ ...run, push: (run.created ?? 0) / MINUTE }))
      return begins([...together, ...series(100, 1, 39, 0.2, 99)])?.isQuiet
    }
    expect([isQuiet(4), isQuiet(5)]).toEqual([true, false])
  })
  test('and so is one that starts a workflow twice, for example for `push` and for `pull_request`', () => {
    const isQuiet = (pushes: number) => {
      const twice = series(2 * pushes, 57, 40 - 14, 24).map((run, i) => ({
        ...run,
        push: 1_000_000 + Math.floor(i / 2),
      }))
      return begins([...twice, ...series(100, 1, 39, 0.2, 99)])?.isQuiet
    }
    expect([isQuiet(4), isQuiet(5)]).toEqual([true, false])
  })
  test('a repository that hardly runs takes no days away', () => {
    expect(begins(series(3, 57, 20, 100))).toEqual({ at: MONDAY + 20 * DAY, isQuiet: true })
    expect(begins([])).toBeNull()
  })
})

describe('7: whether nobody worked in a repository before its first saved run', () => {
  /** A repository with so many runs in the last week. `days`: how long the whole saved history is. */
  const isQuiet = (count: number, days: number, others: RunFields[] = []) => {
    const all = { from: now - days * DAY, to: now }
    return beginningOf(aHistory([...series(count, 57, 40 - 7, 3), ...others]).runs, all)?.isQuiet
  }
  test('it has fewer runs than one for every second working day of the whole saved history', () => {
    expect([isQuiet(9, 28), isQuiet(10, 28)]).toEqual([true, false])
    expect([isQuiet(19, 56), isQuiet(20, 56)]).toEqual([true, false])
  })
  test('but only 90 days matter, because GitHub keeps runs so long', () => {
    expect([isQuiet(31, 90), isQuiet(32, 90)]).toEqual([true, false])
    expect([isQuiet(31, 400), isQuiet(32, 400)]).toEqual([true, false])
  })
  test('unless its own runs are older: then those since the first of them', () => {
    const all = { from: now - 140 * DAY, to: now }
    const old = (count: number) => beginningOf(aHistory(series(count, 57, 40 - 140, 67.2)).runs, all)
    expect([old(49), old(50)]).toEqual([
      { at: all.from, isQuiet: true },
      { at: all.from, isQuiet: false },
    ])
  })
  test('but one push that starts several workflows is only one', () => {
    /** 90 days, and in the last week so many pushes that each started three workflows. */
    const together = (pushes: number) => {
      const some = [10, 11, 12].flatMap((workflowId) => series(pushes, 57, 40 - 7, 3, workflowId))
      const runs = aHistory(some.map((run) => ({ ...run, push: (run.created ?? 0) / MINUTE }))).runs
      return beginningOf(runs, { from: now - 90 * DAY, to: now })?.isQuiet
    }
    expect([together(31), together(32)]).toEqual([true, false])
  })
  test('runs from before it do not count, for example those of weekly schedules', () => {
    // two of their 26 runs are in the last week
    const weekly = [-50, -49].flatMap((day, i) => series(13, 57, day, 168, 12 + i))
    expect([isQuiet(29, 90, weekly), isQuiet(30, 90, weekly)]).toEqual([true, false])
  })
  test('runs that GitHub skipped as a whole do not count, for example after comments', () => {
    const comments = series(40, 57, 40 - 7, 3, 12).map((run): RunFields => ({ ...run, skipped: true, jobs: [] }))
    expect([isQuiet(31, 90, comments), isQuiet(32, 90, comments)]).toEqual([true, false])
  })
  test.each([
    ['the repetition', [false, true]],
    ['the first attempt', [true, false]],
  ])('but a run of which it only skipped %s does', (_, attempts) => {
    const [run] = series(1, 200, 40 - 1, 1)
    const both = attempts.map((skipped, i): RunFields => ({ ...run, attempt: i + 1, skipped, jobs: [] }))
    expect([isQuiet(30, 90, both), isQuiet(31, 90, both)]).toEqual([true, false])
  })
  test('all its workflows count together, also one that is new', () => {
    const young = (count: number) => series(count, 1, 40 - 6, 3, 11)
    expect([isQuiet(6, 90, young(25)), isQuiet(6, 90, young(26))]).toEqual([true, false])
  })
})

describe('7: days on which runs are missing', () => {
  const midnight = MONDAY - 9 * HOUR
  /** Monday to Sunday, and the next Monday. */
  const days = Array.from({ length: 8 }, (_, i): Day => {
    const start = midnight + i * DAY
    return { date: `day ${i}`, weekday: i % 7, start, end: start + DAY, hours: [] }
  })
  /** From day and hour to day and hour. */
  const part = (fromDay: number, fromHour: number, toDay: number, toHour: number): Stretch => ({
    from: midnight + fromDay * DAY + fromHour * HOUR,
    to: midnight + toDay * DAY + toHour * HOUR,
  })
  const everything = [part(-90, 0, 90, 0)]
  const holes = (runs: RunFields[], read = everything) =>
    [...daysWithHoles(days, aHistory(runs).runs, read)].map((day) => days.indexOf(day)).toSorted((a, b) => a - b)
  /** Runs of one workflow with these numbers, evenly between two moments: the first one at `from`. */
  const evenly = (numbers: number[], { from, to }: Stretch, fields: RunFields = {}): RunFields[] =>
    numbers.map((number, i) => ({
      id: (fields.workflowId ?? 10) * 1_000_000 + number,
      number,
      created: from + Math.floor((i * (to - from)) / numbers.length),
      ...fields,
    }))
  const numbers = (count: number, first = 1, ...gone: number[]) =>
    Array.from({ length: count + gone.length }, (_, i) => first + i).filter((number) => !gone.includes(number))

  test('two of 99 are too many, two of 100 are not', () => {
    expect(holes(evenly(numbers(97, 1, 50, 51), part(1, 8, 1, 18)))).toEqual([1])
    expect(holes(evenly(numbers(98, 1, 50, 51), part(1, 8, 1, 18)))).toEqual([])
  })
  test('repeated attempts, runs whose jobs are lost and runs of other days are none of the saved ones', () => {
    const lost = (run: RunFields) => ({ ...run, lost: run.number === 50 || run.number === 51 })
    const ofDay = evenly(numbers(99), part(1, 8, 1, 18)).map(lost)
    const again = ofDay.slice(0, 9).map((run) => ({ ...run, attempt: 2 }))
    const others = [...evenly(numbers(50, -49), part(0, 8, 0, 18)), ...evenly(numbers(50, 100), part(2, 8, 2, 18))]
    expect(holes([...ofDay, ...again, ...others])).toEqual([1])
  })
  test('a run at midnight belongs to the day that begins', () => {
    const upTo = (count: number) => evenly(numbers(count, 1, 50, 51), part(1, 0, 1, 18))
    expect(holes(upTo(98))).toEqual([])
    expect(holes([...upTo(97), ...evenly([100], part(2, 0, 2, 1))])).toEqual([1])
    // and what is missing after it belongs to this day only
    expect(holes([...evenly(numbers(20), part(0, 8, 0, 18)), ...evenly([21, 30], part(1, 0, 1, 18))])).toEqual([1])
  })
  test('a run that has lost the jobs of its repetition is missing, and not a saved one', () => {
    // one number is missing, so with this run it is 2 of 99
    const ofDay = evenly(numbers(98, 1, 50), part(1, 8, 1, 18))
    const again = (count: number) => ofDay.slice(0, count).map((run) => ({ ...run, attempt: 2, lost: true }))
    expect(holes([...ofDay, ...again(0)])).toEqual([])
    expect(holes([...ofDay, ...again(1)])).toEqual([1])
    // and it is missing once, however often it was repeated
    const more = evenly(numbers(99, 1, 50), part(1, 8, 1, 18))
    const [first] = more
    expect(holes([...more, { ...first, attempt: 2, lost: true }, { ...first, attempt: 3, lost: true }])).toEqual([])
  })
  test('a hole in one of several workflows is enough', () => {
    const large = evenly(numbers(500, 1, 50), part(1, 8, 1, 18))
    const small = evenly(numbers(20, 1, 5, 6, 7), part(1, 8, 1, 18), { workflowId: 11 })
    expect(holes([...large, ...small])).toEqual([1])
    expect(holes(large)).toEqual([])
  })
  test('single runs of several workflows are a hole together', () => {
    const one = (workflowId: number) => evenly(numbers(48, 1, 25), part(1, 8, 1, 18), { workflowId })
    expect(holes(one(10))).toEqual([])
    // 2 of 98
    expect(holes([...one(10), ...one(11)])).toEqual([1])
  })
  describe('if there is time that nobody has read', () => {
    /** Runs until `last`, and from `next` on, with 40 numbers between them. */
    const around = (last: Stretch, next: Stretch) => [...evenly(numbers(20), last), ...evenly(numbers(20, 61), next)]
    test('a gap inside of one part is like any other', () => {
      const read = [part(0, 0, 0, 12), part(1, 0, 1, 12)]
      const inside = (from: number, to: number) => evenly([5, 60], { from: part(1, from, 1, from).from, to })
      expect(holes(evenly([5, 60], part(1, 4, 1, 12)), read)).toEqual([1])
      // from the first moment of the part to the last one
      const whole = [...inside(0, midnight + DAY + HOUR).slice(0, 1), ...evenly([60], part(1, 12, 1, 13))]
      expect(holes(whole, read)).toEqual([1])
    })
    test('and the gap reaches over it, the days at its ends are complete', () => {
      const read = [part(0, 0, 3, 12), part(5, 0, 8, 0)]
      expect(holes(around(part(3, 0, 3, 11), part(7, 0, 7, 12)), read)).toEqual([])
    })
    test('but a working day that was read without any of these runs is not', () => {
      const runs = around(part(3, 0, 3, 11), part(7, 0, 7, 12))
      expect(holes(runs, [part(0, 0, 3, 12), part(4, 0, 8, 0)])).toEqual([4, 5, 6, 7])
      const onlyFriday = part(4, 0, 5, 0)
      expect(holes(runs, [part(0, 0, 3, 12), onlyFriday])).toContain(4)
    })
  })
})

describe('7: runs that were lost since the last import', () => {
  const until = (day: number): Stretch => ({ from: MONDAY - 90 * DAY, to: MONDAY + day * DAY })
  /** The last import before read everything until day 10. */
  const lost = (runs: RunFields[], read = [until(40)], known = [until(10)]) =>
    lostSince(aHistory(runs).runs, read, known)

  test('none', () => {
    expect(lost(series(200, 1, 0, 2))).toBe(0)
  })
  test('a hole after it counts, one before it does not', () => {
    const before = series(100, 1, 0, 2) // until day 8
    expect(lost([...before, ...series(50, 141, 12, 2)])).toBe(40)
    expect(lost([...before.slice(0, 20), ...series(200, 61, 3, 2)])).toBe(0)
    // both in one history
    expect(lost([...before.slice(0, 20), ...series(50, 61, 3, 2), ...series(50, 151, 12, 2)])).toBe(40)
    // the next run was created in the moment in which the last import ended
    expect(lost([...before, ...series(200, 141, 10, 2)])).toBe(0)
  })
  test('one missing number, or not more than 2% of a workflow, can have other reasons', () => {
    const first = series(120, 1, 0, 2)
    expect(lost([...first, ...series(20, 122, 11, 2)])).toBe(0)
    expect(lost([...first, ...series(98, 123, 11, 2)])).toBe(0)
    const newer = series(97, 123, 11, 2)
    expect(lost([...first, ...newer])).toBe(2)
    // a repeated attempt is no further run
    expect(lost([...first, ...newer, { ...newer[3], attempt: 2 }])).toBe(2)
    // a run from the moment in which the last import ended is none of these 98
    expect(lost([...first, ...series(1, 121, 10, 2), ...series(97, 124, 11, 2)])).toBe(2)
  })
  test('several workflows are added up, each judged alone', () => {
    const runs = [...series(100, 1, 0, 2), ...series(100, 111, 11, 2)]
    const small = [...series(20, 1, 1, 2, 11), ...series(20, 26, 12, 2, 11)]
    expect(lost([...runs, ...small])).toBe(15)
    // a busy one does not hide what a small one has lost
    expect(lost([...series(600, 1, 0, 1), ...small])).toBe(5)
  })
  test('a workflow of which nothing was saved before is no loss', () => {
    expect(lost([...series(200, 1, 0, 2), ...series(100, 500, 12, 1, 11)])).toBe(0)
  })
  test('runs of a time that no import has read are not lost', () => {
    const runs = [...series(130, 1, 0, 2), ...series(50, 171, 14, 2)] // until day 11, and from day 14 on
    expect(lost(runs)).toBe(40)
    expect(lost(runs, [until(11), { from: MONDAY + 13 * DAY, to: now }])).toBe(0)
    expect(lost(runs, [{ from: until(11).to, to: now }, until(11)])).toBe(40)
  })
  describe('the last import read only the newest days, from day 20 to day 30, because somebody stopped it', () => {
    const known = [{ from: MONDAY + 20 * DAY, to: MONDAY + 30 * DAY }, until(10)]
    test('what is missing in the time between counts', () => {
      // until day 8, from day 12 to day 16, and from day 21 on
      const runs = [...series(100, 1, 0, 2), ...series(50, 121, 12, 2), ...series(120, 201, 21, 2)]
      expect(lost(runs, [until(40)], known)).toBe(20 + 30)
      expect(lost(runs, [until(40)], [until(30)])).toBe(0)
    })
    test('what is missing in the time that it read is no news', () => {
      expect(lost([...series(130, 1, 10, 2), ...series(100, 171, 22, 2)], [until(40)], known)).toBe(0)
    })
    test('it is compared with the runs of the times that no import had read before', () => {
      // 98 runs from day 10 to day 18, and two are missing after them
      const between = series(98, 1, 10.1, 2)
      const newest = series(100, 101, 20.1, 2)
      expect(lost([...between, ...newest], [until(40)], known)).toBe(0)
      expect(lost([...between.slice(1), ...newest], [until(40)], known)).toBe(2)
    })
  })
})

test('stretches that touch or overlap become one', () => {
  const read = [
    [5, 7],
    [0, 2],
    [7, 9],
    [6, 8],
    [10, 11],
  ].map(([from = 0, to = 0]) => ({ from, to }))
  expect(join(read)).toEqual([
    { from: 0, to: 2 },
    { from: 5, to: 9 },
    { from: 10, to: 11 },
  ])
  expect(read[0]).toEqual({ from: 5, to: 7 })
})
