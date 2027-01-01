import { describe, expect, test } from 'vitest'
import {
  aHistory,
  aReading,
  at,
  DAY,
  HOUR,
  MINUTE,
  MONDAY,
  type ReadFields,
  type RunFields,
} from '../../../test/history.ts'
import { calendar } from '../../cli/calendar.ts'
import type { Stretch, WhyLeftOut } from '../contract.ts'
import { choosePeriod, groupsOfDays, judgeDays, type LeftOut, leftOutValues } from './days.ts'

const midnight = at('07T00:00')
/** What is wrong with each of so many days from Monday, 7 December on. */
const judge = (...input: Parameters<typeof judgeAll>) => judgeAll(...input).left.map((day) => day?.why ?? null)
function judgeAll(
  count: number,
  runs: RunFields[],
  read: ReadFields = [[{ from: midnight - 400 * DAY, to: midnight + 60 * DAY }]],
  timeZone = 'UTC',
) {
  const history = aHistory(
    runs,
    read.map((_, i) => `acme/${i}`),
  )
  return judgeDays(calendar(midnight, midnight + count * DAY, timeZone), history, aReading(read))
}
/** So many runs on each of these days, with numbers that follow each other from `first` on. */
const runs = (perDay: number, days: readonly number[], first = 1): RunFields[] =>
  days.flatMap((day, i) =>
    Array.from({ length: perDay }, (_, j) => {
      const number = first + i * perDay + j
      return { id: number, number, created: MONDAY + day * DAY + j * MINUTE }
    }),
  )
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)

describe('7: history complete', () => {
  test('a day must have been read to its end, in every repository', () => {
    const until = (to: number): Stretch[] => [{ from: midnight - DAY, to }]
    expect(judge(3, [], [until(midnight + 2.5 * DAY)])).toEqual([null, null, 'not read'])
    expect(judge(3, [], [until(midnight + 9 * DAY), until(midnight + DAY)])).toEqual([null, 'not read', 'not read'])
  })
  test('the repositories behind the first reason of a day are named', () => {
    const [short, long] = [midnight + DAY, midnight + 9 * DAY].map((to): Stretch[] => [{ from: midnight - DAY, to }])
    if (!short || !long) throw new Error('no stretches')
    const open: RunFields = { repository: 1, jobs: [{ open: 'queued', ended: null }] }
    expect(judgeAll(2, [open, { ...open, created: MONDAY + DAY }], [short, long, short]).left).toEqual([
      { why: 'jobs not ended', repositories: [1] },
      { why: 'not read', repositories: [0, 2] },
    ])
  })
  test('the time that was read can consist of parts, but not have holes', () => {
    const noon = midnight + 12 * HOUR
    expect(
      judge(
        1,
        [],
        [
          [
            { from: noon, to: noon + DAY },
            { from: midnight, to: noon },
          ],
        ],
      ),
    ).toEqual([null])
    expect(
      judge(
        1,
        [],
        [
          [
            { from: midnight, to: noon },
            { from: noon + 1000, to: noon + DAY },
          ],
        ],
      ),
    ).toEqual(['not read'])
  })
  test('no job may still wait or run, but one that waits for an approval is fine', () => {
    const open = (word: string) => judge(2, [{ jobs: [{ open: word, ended: null }] }])
    expect(open('queued')).toEqual(['jobs not ended', null])
    expect(open('in_progress')).toEqual(['jobs not ended', null])
    expect(open('waiting')).toEqual([null, null])
    expect(open('pending')).toEqual([null, null])
  })
  test('1.6: GitHub did not show all jobs of a run: no day counts on which they can have run', () => {
    const unread = (from: number, to: number): RunFields => ({ unread: { from, to }, jobs: [] })
    const missing = 'jobs missing'
    const second = MONDAY + DAY
    expect(judge(3, [unread(second, second + HOUR)])).toEqual([null, missing, null])
    // approved after a day, and then it ran past midnight
    expect(judge(5, [unread(second, second + 2 * DAY)])).toEqual([null, missing, missing, missing, null])
    // a day begins at midnight, and the last second of the day before does not belong to it
    expect(judge(3, [unread(second, midnight + 2 * DAY)])).toEqual([null, missing, missing])
    expect(judge(3, [unread(second, midnight + 2 * DAY - 1000)])).toEqual([null, missing, null])
    expect(judge(3, [unread(midnight + 2 * DAY - 1000, second + DAY)])).toEqual([null, missing, missing])
    // an import that was stopped had not read the day to its end, and this reason says more
    const until = [{ from: midnight - DAY, to: midnight + DAY }]
    expect(judge(3, [unread(second, second)], [until])).toEqual([null, missing, 'not read'])
    // one is enough, whatever the size of the day
    const others = runs(500, [0])
    const late = { id: 9000, number: 501, created: MONDAY + 9 * HOUR, ...unread(MONDAY, MONDAY) }
    expect(judge(1, [...others, late])).toEqual([missing])
  })
  test('a job that had not ended: neither the day of its run nor its own day counts', () => {
    const again = { attempt: 2, arrives: MONDAY + DAY, jobs: [{ open: 'queued', ended: null }] }
    expect(judge(2, [{ id: 1 }, { id: 1, ...again, created: MONDAY }])).toEqual([null, 'jobs not ended'])
    // it waited for an approval, or for other jobs until after midnight: its own day is not complete either
    const late = { jobs: [{}, { open: 'in_progress', ready: MONDAY + 2 * DAY, ended: null }] }
    expect(judge(4, [late])).toEqual(['jobs not ended', null, 'jobs not ended', null])
    // at midnight a day begins
    const atMidnight = { created: midnight + DAY, jobs: [{ open: 'queued', ended: null }] }
    expect(judge(3, [atMidnight])).toEqual([null, 'jobs not ended', null])
  })
  test('one or 2% of the runs of a workflow may be missing', () => {
    const missing = (all: number, ...gone: number[]) =>
      judge(
        1,
        runs(all, [0]).filter(({ number }) => !gone.includes(number ?? 0)),
      )
    expect(missing(10, 5)).toEqual([null])
    expect(missing(10, 5, 7)).toEqual(['runs missing'])
    expect(missing(100, 50, 51)).toEqual([null])
    expect(missing(100, 50, 51, 60)).toEqual(['runs missing'])
  })
  test('every workflow is counted by itself', () => {
    const other = runs(4, [0]).filter(({ number }) => number !== 2 && number !== 3)
    const both = [...runs(500, [0]), ...other.map((run) => ({ ...run, id: 9000 + (run.id ?? 0), workflowId: 11 }))]
    expect(judge(1, both)).toEqual(['runs missing'])
  })
  test('all workflows of a repository together may miss one or 2% as well', () => {
    // one run of each workflow is missing, and that is half of the day
    const two = (workflowId: number, repository = 0): RunFields[] =>
      [1, 3].map((number) => {
        const created = MONDAY + number * HOUR
        return { id: workflowId * 10 + number, number, workflowId, repository, created }
      })
    expect(judge(1, two(10))).toEqual([null])
    expect(judge(1, [...two(10), ...two(11)])).toEqual(['runs missing'])
    const both: Stretch[][] = [0, 1].map(() => [{ from: midnight - DAY, to: midnight + 2 * DAY }])
    expect(judge(1, [...two(10), ...two(11, 1)], both)).toEqual([null])
    const many = runs(196, [0]).map((run) => ({ ...run, id: 9000 + (run.id ?? 0), workflowId: 12 }))
    expect(judge(1, [...two(10), ...two(11), ...many])).toEqual([null])
  })
  test('a hole of 20 days, because GitHub deleted the runs before they were saved', () => {
    const all = [...runs(20, range(0, 3)), ...runs(20, range(24, 27), 3101)]
    const days = judge(28, all)
    expect(days.slice(0, 3)).toEqual([null, null, null])
    expect(new Set(days.slice(3, 25))).toEqual(new Set(['runs missing']))
    expect(days.slice(25)).toEqual([null, null, null])
  })
  test('missing runs of a time that no import has read: the days at its ends are complete', () => {
    // nobody imported from Thursday noon of the second week until the Monday of the fourth
    const read = [
      { from: midnight - DAY, to: midnight + 10.5 * DAY },
      { from: midnight + 21 * DAY, to: midnight + 60 * DAY },
    ]
    const days = judge(26, [...runs(20, range(0, 9)), ...runs(20, range(21, 25), 401)], [read])
    expect(new Set(days.slice(0, 10))).toEqual(new Set([null]))
    expect(new Set(days.slice(10, 21))).toEqual(new Set(['not read']))
    expect(new Set(days.slice(21))).toEqual(new Set([null]))
  })
  test('but working days that were read and have none of these runs are not', () => {
    const read = [
      { from: midnight - DAY, to: midnight + 10.5 * DAY },
      { from: midnight + 21 * DAY, to: midnight + 60 * DAY },
    ]
    const days = judge(28, [...runs(20, range(0, 9)), ...runs(20, range(24, 27), 401)], [read])
    expect(days[9]).toBeNull()
    expect(new Set(days.slice(21, 25))).toEqual(new Set(['runs missing']))
    expect(days.slice(25)).toEqual([null, null, null])
  })
  test('a history that begins late: days from which GitHub had deleted everything are no quiet days', () => {
    const days = judge(20, runs(20, range(12, 19), 5001))
    expect(new Set(days.slice(0, 13))).toEqual(new Set(['history begins']))
    expect(days.slice(13)).toEqual(Array.from({ length: 7 }, () => null))
    // also if its first run began exactly at midnight
    const early = runs(20, range(12, 19), 5001).map((run) => ({ ...run, created: (run.created ?? 0) - 9 * HOUR }))
    expect(judge(20, early)).toEqual(days)
  })
  test('a young repository and a quiet one take no day away', () => {
    expect(new Set(judge(20, runs(20, range(12, 19))))).toEqual(new Set([null]))
    expect(new Set(judge(20, runs(1, [19], 57)))).toEqual(new Set([null]))
    // 14 runs in 61 days are few, whatever was read in the first two of them
    const everyDay = runs(1, range(0, 13), 57)
    const read = [
      { from: midnight - DAY, to: midnight + DAY },
      { from: midnight + DAY + HOUR, to: midnight + 60 * DAY },
    ]
    expect(judge(3, everyDay, [read])).toEqual([null, 'not read', null])
  })
  describe('a repository has high numbers, but its first saved run is from the sixth week', () => {
    const whole = { from: midnight - DAY, to: midnight + 40 * DAY }
    /** Another repository had runs every day. This one had so many on each of the last five days, from Monday on. */
    const both = (perDay: number) => [
      ...runs(3, range(0, 39)),
      ...runs(perDay, range(35, 39), 57).map((run) => ({ ...run, id: 9000 + (run.id ?? 0), repository: 1 })),
    ]
    const begins = (count: number) => Array.from({ length: count }, () => 'history begins')
    const count = (length: number) => Array.from({ length }, () => null)

    test('with many runs: GitHub had deleted the earlier ones, so no day before it counts', () => {
      const { left, unsure } = judgeAll(40, both(3), [[whole], [whole]])
      expect(left.map((day) => day?.why ?? null)).toEqual([...begins(36), ...count(4)])
      expect(left[0]?.repositories).toEqual([1])
      expect(unsure.flat()).toEqual([])
    })
    test('with few runs: probably nobody worked there before, so these days count, but it is not sure', () => {
      const { left, unsure } = judgeAll(40, both(2), [[whole], [whole]])
      expect(left).toEqual(count(40))
      expect(unsure.slice(0, 36)).toEqual(range(0, 35).map(() => [1]))
      expect(unsure.slice(36).flat()).toEqual([])
    })
    describe('an import had read the days at most four days later: GitHub keeps runs for longer', () => {
      const importedOn = (...days: number[]) =>
        days.map((day) => ({ from: midnight - DAY, to: midnight + day * DAY, at: midnight + day * DAY }))
      /** The first import was on the third day, and the others on every day from this one on. */
      const everyDay = (from: number) => importedOn(3, ...range(from, 41))
      test.each([
        ['every day since Friday of the third week', everyDay(18.5), 15],
        ['and the day before it was over at midnight', everyDay(18), 14],
        ['with a break of three days', [...importedOn(3, 18.5, 21.5), ...everyDay(24.5)], 15],
        ['with a break of four days', [...importedOn(3, 18), ...everyDay(22)], 14],
        [
          'not at the weekend, and on Monday a minute later than on Friday',
          [...importedOn(3, 18.5), ...everyDay(21.5 + 1 / 1440)],
          15,
        ],
      ])('%s', (_, read, first) => {
        const { left, unsure } = judgeAll(40, both(3), [[whole], read])
        expect(left.map((day) => day?.why ?? null)).toEqual([...begins(first), ...count(40 - first)])
        expect(unsure.flat()).toEqual([])
      })
      test('a longer break: nobody knows it of its first days', () => {
        const until = (day: number) => judge(40, both(3), [[whole], [...importedOn(3, 18), ...everyDay(day)]])
        expect(until(22 + 1 / 86_400)).toEqual([...begins(14), ...count(4), ...begins(1), ...count(21)])
        expect(until(24)).toEqual([...begins(14), ...count(4), ...begins(2), ...count(20)])
      })
      test('not before the first import, because GitHub can keep runs for a single day', () => {
        const from = (first: number) => judge(40, both(3), [[whole], importedOn(...range(first, 41))])
        expect(from(37.5)).toEqual([...begins(36), ...count(4)])
        expect(from(18.5)).toEqual([...begins(19), ...count(21)])
        expect(from(18)).toEqual([...begins(18), ...count(22)])
      })
      test('with few runs there is no doubt about them either', () => {
        const { unsure } = judgeAll(40, both(2), [[whole], everyDay(18.5)])
        expect(unsure.flatMap((repositories, day) => (repositories.length > 0 ? [day] : []))).toEqual(range(0, 14))
      })
      test('an import writes a line for each month in UTC, and a day in Berlin can be in both', () => {
        const january = Date.parse('2027-01-01T00:00:00Z')
        const read = everyDay(18.5).flatMap((one) =>
          one.to <= january
            ? [one]
            : [
                { ...one, to: january },
                { ...one, from: january },
              ],
        )
        const { left } = judgeAll(39, both(3), [[whole], read], 'Europe/Berlin')
        expect(left.map((day) => day?.why ?? null)).toEqual([...begins(15), ...count(25)])
      })
    })
  })
})

describe('6.2: the period', () => {
  const days = calendar(midnight, midnight + 70 * DAY, 'UTC') // ten weeks, 50 working days
  const complete = days.map((): LeftOut | null => null)
  const because = (why: WhyLeftOut): LeftOut => ({ why, repositories: [0] })
  const choose = (
    pushes: (date: string, i: number) => number,
    more: { left?: typeof complete; from?: string; to?: string; after?: string } = {},
  ) => {
    const period = choosePeriod({
      days,
      left: complete,
      pushes: days.map((day, i) => pushes(day.date, i)),
      ...more,
    })
    const inWords = (some: typeof period.left) => some.map(({ day, why }) => [days[day]?.date, why])
    return {
      dates: period.days.map((i) => days[i]?.date),
      left: inWords(period.left),
      earlier: inWords(period.earlier),
    }
  }

  test('the newest 20 complete working days', () => {
    const { dates, left } = choose(() => 30)
    expect([dates.length, dates[0], dates.at(-1), left]).toEqual([20, '2027-01-18', '2027-02-12', []])
  })
  test('days that are not complete are named, and older ones take their place', () => {
    const left = complete.map((day, i) => (days[i]?.date === '2027-02-10' ? because('jobs not ended') : day))
    const result = choose(() => 30, { left })
    expect([result.dates.length, result.dates[0], result.left]).toEqual([
      20,
      '2027-01-15',
      [['2027-02-10', 'jobs not ended']],
    ])
  })
  test('a holiday, with fewer than a third of the pushes of the middle day, does not count', () => {
    const { dates, left } = choose((date) => (date === '2027-02-01' ? 9 : 30))
    expect([dates.length, dates.includes('2027-02-01'), dates[0]]).toEqual([20, false, '2027-01-15'])
    expect(left).toEqual([['2027-02-01', 'few pull requests']])
    expect(choose((date) => (date === '2027-02-01' ? 10 : 30)).left).toEqual([])
  })
  test('this is repeated, because the older days change the middle', () => {
    // 8 days with 9 pushes, 5 with 29, then 90. First only the 8 are low, but with older days in their place the 5 are too.
    const result = choose((date) => (date >= '2027-02-03' ? 9 : date >= '2027-01-27' ? 29 : 90))
    expect([result.dates.length, result.dates.at(-1), result.left.length]).toEqual([20, '2027-01-26', 13])
  })
  describe('a company is closed for longer than half of the period', () => {
    /** 30 pushes a day, but on ten working days, two weeks, only those of bots. */
    const closed = (first: string, last: string, bots: number) => (date: string) =>
      date >= first && date <= last ? bots : 30
    const closedDays = (result: ReturnType<typeof choose>) =>
      result.left.filter(([, why]) => why === 'few pull requests').map(([date]) => date)

    test.each([0, 1, 9])('until yesterday, with %d pull requests a day', (bots) => {
      const result = choose(closed('2027-02-01', '2027-02-12', bots))
      expect([result.dates.length, result.dates[0], result.dates.at(-1)]).toEqual([20, '2027-01-04', '2027-01-29'])
      expect([closedDays(result).length, result.left.length]).toEqual([10, 10])
    })
    test('and is open again', () => {
      const result = choose(closed('2027-01-25', '2027-02-05', 0))
      expect([result.dates.length, result.dates[0], result.dates.at(-1)]).toEqual([20, '2027-01-04', '2027-02-12'])
      expect([closedDays(result)[0], closedDays(result).at(-1)]).toEqual(['2027-01-25', '2027-02-05'])
    })
    test('and --from and --to, or new servers, take only some of the days before it', () => {
      const isClosed = closed('2027-02-01', '2027-02-12', 0)
      const [asked, begun] = [choose(isClosed, { from: '2027-01-25' }), choose(isClosed, { after: '2027-01-24' })]
      for (const result of [asked, begun]) {
        expect([result.dates.length, result.dates.at(-1), closedDays(result).length]).toEqual([5, '2027-01-29', 10])
      }
      // a closure after --to does not matter
      expect(choose(isClosed, { to: '2027-01-29' }).left).toEqual([])
    })
    test('but whoever asks only for these days gets them', () => {
      const result = choose(closed('2027-02-01', '2027-02-12', 0), { from: '2027-02-02', to: '2027-02-05' })
      expect([result.dates.length, result.left]).toEqual([4, []])
    })
    test('after four weeks fewer pull requests are the usual number', () => {
      expect(choose((date) => (date >= '2027-01-19' ? 5 : 30)).left).toHaveLength(19)
      const fewer = choose((date) => (date >= '2027-01-18' ? 5 : 30))
      expect([fewer.dates.length, fewer.dates[0], fewer.left]).toEqual([20, '2027-01-18', []])
    })
    test('and with more pull requests than before a holiday is recognised by the new number', () => {
      const more = choose((date) => (date === '2027-02-10' ? 25 : date >= '2027-01-18' ? 90 : 30))
      expect(more.left).toEqual([['2027-02-10', 'few pull requests']])
    })
  })
  test('with fewer than three pushes on the middle day no day is left out', () => {
    // every third day has none
    const seldom = (high: number) => choose((_, i) => (i % 3 ? high : 0))
    expect(seldom(2)).toMatchObject({ left: [], earlier: [] })
    expect(seldom(2).dates).toHaveLength(20)
    expect(new Set(seldom(3).left.map(([, why]) => why))).toEqual(new Set(['few pull requests']))
  })
  test('a young repository: the first days with few pushes are no holidays', () => {
    const perDay = [1, 0, 1, 1, 2, 2, 6, 7, 5, 8, 6, 9]
    const first = days.filter(({ weekday }) => weekday < 5).slice(-perDay.length)
    const left = complete.map((_, i) => ((days[i]?.date ?? '') < '2027-01-28' ? because('history begins') : null))
    const result = choose((date) => perDay[first.findIndex((day) => day.date === date)] ?? 0, { left })
    expect([result.dates.length, result.left]).toEqual([12, []])
  })
  test('the higher one of the two usual numbers counts, also if the other one is below 3', () => {
    const fewer = choose((date) => (date === '2027-02-10' ? 0 : date >= '2027-01-19' ? 2 : 5))
    expect(fewer.left).toEqual([['2027-02-10', 'few pull requests']])
  })
  test('of two days the one with fewer pushes is the middle one', () => {
    const left = complete.map((_, i) => ((days[i]?.date ?? '') < '2027-02-11' ? because('history begins') : null))
    const result = choose((date) => (date === '2027-02-11' ? 1 : 9), { left })
    expect([result.dates, result.left]).toEqual([['2027-02-11', '2027-02-12'], []])
  })
  test('--from and --to set another period, and nothing takes the place of a holiday', () => {
    const result = choose((date) => (date === '2026-12-25' ? 0 : 30), { from: '2026-12-21', to: '2027-01-08' })
    expect([result.dates.length, result.dates[0], result.dates.at(-1)]).toEqual([14, '2026-12-21', '2027-01-08'])
    expect(result.left).toEqual([['2026-12-25', 'few pull requests']])
    expect(choose(() => 30, { from: '2026-12-07' }).dates).toHaveLength(50)
    expect(choose(() => 30, { to: '2027-01-08' }).dates).toHaveLength(20)
  })
  test('days up to the first entry of servers do not count: before it the runners were others', () => {
    const { dates, left } = choose(() => 30, { after: '2027-02-01' })
    expect([dates[0], dates.length, left]).toEqual(['2027-02-02', 9, []])
  })
  test('without a single complete day there is no period, and every working day has its reason', () => {
    const { dates, left, earlier } = choose(() => 30, { left: complete.map(() => because('not read')) })
    expect([dates, left.length, left[0], earlier]).toEqual([[], 50, ['2026-12-07', 'not read'], []])
  })
  test('if there are fewer than 20 days, it says what is wrong with the earlier ones', () => {
    const begins = (first: string) =>
      complete.map((_, i) => ((days[i]?.date ?? '') < first ? because('history begins') : null))
    const few = choose(() => 30, { left: begins('2027-02-10') })
    expect([few.dates, few.left, few.earlier.length, few.earlier.at(-1)]).toEqual([
      ['2027-02-10', '2027-02-11', '2027-02-12'],
      [],
      47,
      ['2027-02-09', 'history begins'],
    ])
    // enough days
    expect(choose(() => 30, { left: begins('2027-01-18') })).toMatchObject({ left: [], earlier: [] })
    // --from asks for the earlier ones, so they are missing
    const asked = choose(() => 30, { left: begins('2027-02-10'), from: '2027-02-08' })
    expect([asked.left, asked.earlier]).toEqual([
      [
        ['2027-02-08', 'history begins'],
        ['2027-02-09', 'history begins'],
      ],
      [],
    ])
  })
})

describe('6.1: days with few pushes are put together', () => {
  test.each([
    [
      [30, 30, 30],
      [[0], [1], [2]],
    ],
    [
      [10, 10, 10, 30, 5],
      [
        [0, 1, 2],
        [3, 4],
      ],
    ],
    [
      [29, 1, 0, 40],
      [
        [0, 1],
        [2, 3],
      ],
    ],
    [Array.from({ length: 10 }, () => 2), [range(0, 9)]],
    [[], []],
  ])('%j', (pushes, groups) => {
    expect(groupsOfDays(pushes)).toEqual(groups)
  })
})

test.each([
  [4, 20, 0],
  [5, 20, 1],
  [20, 20, 1],
  [28, 30, 1],
  [29, 30, 2],
  [39, 40, 3],
  [10, 10, 0],
  [20, 19, 0],
])('6.3: of %d values of %d working days %d are left out', (values, days, out) => {
  expect(leftOutValues(values, days)).toBe(out)
})
