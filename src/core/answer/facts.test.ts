import { describe, expect, test } from 'vitest'
import {
  aPoolRow,
  aRepository,
  aResult,
  counts,
  hoursOfWaiting,
  NONE,
  recorded,
  workingDays,
} from '../../../test/result.ts'
import type { Block, PushCounts, Result } from '../contract.ts'
import { factsInWords } from './facts.ts'

const blocks = (fields: Partial<Result> = {}, all = false) => factsInWords(aResult(fields), { all })
const table = (all: readonly Block[], heading: string) => {
  const found = all.find((block) => block.kind === 'table' && block.head[0] === heading)
  return found?.kind === 'table' ? found : undefined
}
const texts = (all: readonly Block[]) => all.flatMap((block) => (block.kind === 'text' ? [block.text] : []))
/** What stands below the table of the runners. */
const belowRunners = (fields: Partial<Result> = {}) =>
  texts(blocks(fields)).find((text) => text.startsWith('"Minutes" is')) ?? ''
const bars = (all: readonly Block[]) => all.filter((block) => block.kind === 'bars')
const checks = (all: readonly Block[]) => all.flatMap((block) => (block.kind === 'checks' ? block.rows : []))
/** What the first check says. `deletedRuns` of 9,600 runs are missing. */
const history = (passed: boolean, fields: Partial<Result> = {}, deletedRuns = 0) => {
  const tests: Result['tests'] = [{ name: 'history complete', passed, runs: 9600, deletedRuns, unsure: [] }]
  return checks(blocks({ tests, ...fields }))[0]?.text
}

test('the title names the days', () => {
  expect(blocks()[0]).toEqual({
    kind: 'title',
    text: 'What was recorded on 20 working days, 30 November to 25 December 2026',
  })
})

test('directly below it: weekends on which a team works too', () => {
  const words = (saturdays: number, sundays: number, pushes: number) => {
    const [, second] = blocks({
      period: { days: workingDays(20), left: [], weekends: { saturdays, sundays, pushes } },
    })
    return second?.kind === 'text' ? second.text : ''
  }
  expect(words(0, 4, 1150)).toBe('Only Monday to Friday count. 4 Sundays of this time had 1,150 pull requests too.')
  expect(words(1, 0, 1)).toBe('Only Monday to Friday count. 1 Saturday of this time had 1 pull request too.')
  expect(words(4, 5, 9)).toBe(
    'Only Monday to Friday count. 4 Saturdays and 5 Sundays of this time had 9 pull requests too.',
  )
  expect(blocks()[1]).toMatchObject({ kind: 'table' })
})

describe('pull requests', () => {
  test('a table and what a bad day is', () => {
    const all = blocks()
    expect(table(all, 'Pull requests')).toEqual({
      kind: 'table',
      head: ['Pull requests', 'A bad day', 'Usual', 'Counted'],
      rows: [['acme/shop', '51 min', '21 min', '640']],
    })
    expect(texts(all)[0]).toBe(
      'A bad day is the second worst of 20 working days: 9 of 10 pull requests of that day were done within this time, ' +
        'from the push to the end of the last required job. Waiting is included, and so are pull requests in which a job ' +
        'failed. Each push counts as one pull request. "Usual" is the middle value: half of all pull requests were done ' +
        'within this time.',
    )
  })
  /** What stands below the text about a bad day. */
  const below = (pushes: Partial<PushCounts>) => {
    const all = texts(blocks({ repositories: [aRepository('acme/shop', { pushes: counts(700, pushes) })] }))
    return all.slice(
      1,
      all.findIndex((text) => text.startsWith('"Minutes" is')),
    )
  }
  test('those that do not count are told with the reason', () => {
    const missing = { jobMissing: 20, missingNames: ['test (20)', 'e2e'] }
    expect(below({ cancelled: 1050, notEnded: 3, noJobs: 6, ...missing, onlySome: 31, nothingRan: 200 })).toEqual([
      'Not counted: 1,050 in which a run or a job was cancelled (for example by a newer push), 3 in which a required job ' +
        "had not ended, 6 in which a workflow has no job in GitHub's record (for example because nobody approved the " +
        'run, or because of a mistake in the workflow file), 20 in which the job "test (20)" or "e2e" was missing, 31 in ' +
        'which only some of the required jobs started (for example because somebody edited the title), and 200 in which ' +
        'none of the required jobs ran (for example because another job had failed, or because closing a pull request ' +
        'started only other workflows).',
    ])
    expect(below({ cancelled: 1, notEnded: 2 })).toEqual([
      'Not counted: 1 in which a run or a job was cancelled (for example by a newer push), and 2 in which a required ' +
        'job had not ended.',
    ])
    expect(below({ jobMissing: 1, missingNames: ['e2e'] })).toEqual([
      'Not counted: 1 in which the job "e2e" was missing.',
    ])
    expect(below({})).toEqual([])
  })
  test('with several repositories the names of the missing jobs stand together', () => {
    const lacking = (name: string, missingNames: string[]) =>
      aRepository(name, { pushes: counts(9, { counted: 8, jobMissing: 1, missingNames }) })
    const repositories = [lacking('acme/a', ['test', 'lint']), lacking('acme/b', ['test']), aRepository('acme/c')]
    expect(texts(blocks({ repositories }))[1]).toMatch(
      /, 2 in which the job "test" or "lint" was missing, and 10 in which/,
    )
  })
  test('those in which a run began late, for example after an approval', () => {
    expect(below({ startedLate: 40, notEnded: 1 })).toEqual([
      'Not counted: 1 in which a required job had not ended.',
      'In 40 of the counted pull requests a run began more than 10 minutes after the push, for example because it waited ' +
        'for an approval or for another run. This time is included.',
    ])
    expect(below({ startedLate: 1 })).toEqual([expect.stringMatching(/^In 1 of the counted pull requests a run began/)])
  })
  test('those in which a run was repeated', () => {
    expect(below({ startedLate: 2, repeated: 1400 })).toEqual([
      expect.stringMatching(/^In 2 of the counted pull requests a run began/),
      'In 1,400 of the counted pull requests a run with a required job was repeated. Only its first attempt is in these times.',
    ])
  })
  test('days that were put together, and how many single days were worse', () => {
    // its days have 30 to 49 minutes
    const small = aRepository('acme/api', { groups: 6, daysLeftOut: 1, badDayMinutes: recorded(47) })
    const both = texts(blocks({ repositories: [aRepository('acme/shop'), small] }))
    expect(both[0]).toMatch(/^A bad day is the second worst of 20 working days: /)
    expect(both[1]).toBe(
      'In acme/api days are put together until they have 30 pull requests, and a bad day is the second worst of 6 such ' +
        'groups. 2 single days were worse.',
    )
    // without a repository in which every day counts by itself
    expect(texts(blocks({ repositories: [small] }))[0]).toBe(
      'Days are put together until they have 30 pull requests, and a bad day is the second worst of 6 such groups: 9 of ' +
        '10 pull requests of the group were done within this time, from the push to the end of the last required job. ' +
        'Waiting is included, and so are pull requests in which a job failed. 2 single days were worse. Each push counts ' +
        'as one pull request. "Usual" is the middle value: half of all pull requests were done within this time.',
    )
  })
  test('few pull requests: all days are taken together', () => {
    const one = aRepository('acme/api', { groups: 1, daysLeftOut: 0, badDayMinutes: recorded(49) })
    expect(texts(blocks({ repositories: [one] }))[0]).toBe(
      'There are few pull requests, so all days are taken together instead of a bad day: 9 of 10 pull requests were done ' +
        'within this time, from the push to the end of the last required job. Waiting is included, and so are pull ' +
        'requests in which a job failed. Each push counts as one pull request. "Usual" is the middle value: half of all ' +
        'pull requests were done within this time.',
    )
    const worse = { ...one, badDayMinutes: recorded(48) }
    expect(texts(blocks({ repositories: [aRepository('acme/shop'), worse] }))[1]).toBe(
      'In acme/api there are few pull requests, so all days are taken together instead of a bad day. 1 single day was worse.',
    )
  })
  test('several repositories, all with few pull requests: every one with the place of its value', () => {
    const few = [
      aRepository('acme/a', { groups: 3, daysLeftOut: 0 }),
      aRepository('acme/b', { groups: 1, daysLeftOut: 0 }),
    ]
    expect(texts(blocks({ repositories: few }))[0]).toBe(
      'Days are put together until they have 30 pull requests, and a bad day is the worst of these groups: 9 of 10 pull ' +
        'requests of the group were done within this time, from the push to the end of the last required job. Waiting is ' +
        'included, and so are pull requests in which a job failed. Each push counts as one pull request. "Usual" is the ' +
        'middle value: half of all pull requests were done within this time.',
    )
    const more = [
      aRepository('acme/d', { groups: 38, daysLeftOut: 2 }),
      ...few,
      aRepository('acme/c', { groups: 5, daysLeftOut: 1 }),
      aRepository('acme/e', { groups: 9, daysLeftOut: 1 }),
    ]
    expect(texts(blocks({ repositories: more }))[0]).toContain(
      'a bad day is the worst of these groups, in acme/c and acme/e the second worst, in acme/d the third worst: 9 of 10',
    )
  })
  test('several repositories: in which of them single days were worse', () => {
    // the days of each have 30 to 49 minutes
    const worse = (...minutes: number[]) => {
      const repositories = minutes.map((value, i) =>
        aRepository(`acme/r${i}`, { groups: 6, badDayMinutes: recorded(value) }),
      )
      const [first = ''] = texts(blocks({ repositories }))
      return first.replace(/^.* a job failed\. /, '').replace(/Each push counts .*$/, '')
    }
    expect(worse(49, 49)).toBe('')
    expect(worse(49, 47)).toBe('Single days were worse: 2 in acme/r1. ')
    // the one with most of them first
    expect(worse(47, 49, 42)).toBe('Single days were worse: 7 in acme/r2 and 2 in acme/r0. ')
    expect(worse(45, 46, 47, 48)).toBe(
      'Single days were worse: 4 in acme/r0, 3 in acme/r1, 2 in acme/r2 and 1 in acme/r3. ',
    )
    expect(worse(44, 45, 46, 47, 48)).toBe(
      'Single days were worse: 5 in acme/r0, 4 in acme/r1, 3 in acme/r2 and some in 2 more repositories. ',
    )
  })
  test('with many small repositories only some are named', () => {
    const small = Array.from({ length: 6 }, (_, i) => aRepository(`acme/r${i}`, { groups: 3 + i, daysLeftOut: 0 }))
    const all = texts(blocks({ repositories: [aRepository('acme/shop'), ...small] }))
    expect(all[1]).toMatch(/^In acme\/r0, acme\/r1, acme\/r2 and 3 more repositories days are put together until/)
  })
  test('a missing value is a dash, and the reason stands below', () => {
    const missing = { missing: 'doneWhen is missing' } as const
    const wrong = { missing: 'doneWhen has an unknown name' } as const
    const without = (why: typeof missing | typeof wrong) => ({
      badDayMinutes: why,
      daysLeftOut: why,
      groups: why,
      usualMinutes: why,
      pushes: { ...counts(9), counted: why, startedLate: why, cancelled: why, jobMissing: why },
    })
    const repositories = [
      aRepository('acme/a', { doneWhen: [], ...without(missing) }),
      aRepository('acme/shop', { doneWhen: ['test', 'E2E'], unknown: ['E2E'], ...without(wrong) }),
      aRepository('acme/c', { badDayMinutes: NONE, usualMinutes: NONE, pushes: counts(0), groups: 0 }),
    ]
    const all = blocks({ repositories })
    expect(table(all, 'Pull requests')?.rows).toEqual([
      ['acme/a', '-', '-', '-'],
      ['acme/shop', '-', '-', '-'],
      ['acme/c', '-', '-', '0'],
    ])
    expect(texts(all).join('\n')).not.toMatch(/bad day|Not counted|began more than/)
    expect(checks(all).filter(({ passed }) => !passed)).toEqual([
      {
        passed: false,
        text: 'Required jobs of acme/a: runnerlab.yml does not say which jobs must be green before merging (doneWhen).',
      },
      {
        passed: false,
        text:
          'Required jobs of acme/shop: most of the newest pull requests had no job "E2E", which doneWhen in ' +
          'runnerlab.yml names. Jobs of this repository: job 1, job 2, job 3, job 4, job 5, job 6 and job 7.',
      },
    ])
    expect(checks(all).at(-1)).toEqual({
      passed: true,
      text: 'acme/c had no pull request in this time, so it needs no required jobs.',
    })
  })
  test('without pull requests in this time nothing is missing in doneWhen, unless it is wrong', () => {
    const pushes = counts(0)
    const repositories = [
      aRepository('acme/a', { doneWhen: [], pushes, groups: 0 }),
      aRepository('acme/b', { doneWhen: ['E2E'], unknown: ['E2E'], pushes, groups: 0 }),
      aRepository('acme/c', { doneWhen: ['test'], pushes, groups: 0 }),
    ]
    expect(checks(blocks({ repositories, jobs: [] })).slice(2)).toEqual([
      {
        passed: false,
        text:
          'Required jobs of acme/b: most of the newest pull requests had no job "E2E", which doneWhen in runnerlab.yml ' +
          'names.',
      },
      { passed: true, text: 'acme/a and acme/c had no pull request in this time, so they need no required jobs.' },
    ])
  })
  test('a repository with states of the merge queue, but without a pull request', () => {
    const states = (fields: Partial<Result['repositories'][0]>) =>
      aRepository('acme/a', {
        pushes: counts(0),
        groups: 0,
        mergeQueue: { states: counts(7), usualMinutes: NONE, nineOfTenMinutes: NONE },
        ...fields,
      })
    const words = (fields: Partial<Result['repositories'][0]>, passed: boolean) => {
      const tests: Result['tests'] = [{ name: 'required jobs known', passed, repository: 'acme/a', needed: 10 }]
      return checks(blocks({ repositories: [states(fields)], tests }))
    }
    expect(words({ doneWhen: ['test'] }, true)).toEqual([
      { passed: true, text: 'The required jobs of acme/a are known.' },
    ])
    expect(words({ doneWhen: [] }, false)[0]?.text).toMatch(/^Required jobs of acme\/a: runnerlab\.yml does not say /)
  })
  describe('names in doneWhen that are wrong', () => {
    const [job] = aResult().jobs
    if (!job) throw new Error('no job')
    const jobs = Array.from({ length: 40 }, (_, i) => ({ ...job, name: `j${i}` }))
    const why = (some: Result['jobs'], states = counts(0)) => {
      const mergeQueue = { states, usualMinutes: NONE, nineOfTenMinutes: NONE }
      const repositories = [aRepository('acme/shop', { doneWhen: ['a', 'b'], unknown: ['a', 'b'], mergeQueue })]
      const tests: Result['tests'] = [
        { name: 'required jobs known', passed: false, repository: 'acme/shop', needed: 10 },
      ]
      return checks(blocks({ repositories, jobs: some, tests }))[0]?.text
    }
    const wrong =
      'Required jobs of acme/shop: most of the newest pull requests had no job "a" or no job "b", which doneWhen in ' +
      'runnerlab.yml names.'
    test('of many jobs only those with most minutes are named', () => {
      expect(why(jobs)).toBe(`${wrong} Jobs of this repository: j0, j1, j2, j3, j4, j5, j6, j7, j8, j9 and 30 more.`)
      // not those of another repository
      const other = { ...job, repository: 'acme/api', name: 'other' }
      expect(why([other, ...jobs.slice(0, 1)])).toBe(`${wrong} Jobs of this repository: j0.`)
      expect(why([other])).toBe(wrong)
    })
    test('a job that older pull requests had is not proposed again', () => {
      expect(why([{ ...job, name: 'b' }, ...jobs.slice(0, 2)])).toBe(`${wrong} Jobs of this repository: j0 and j1.`)
      expect(why([{ ...job, name: 'b' }])).toBe(wrong)
    })
    test('a name that jobs of two workflows have stands there once', () => {
      const same = jobs.slice(0, 2).map((one) => ({ ...one, workflow: '.github/workflows/other.yml' }))
      expect(why([...jobs.slice(0, 2), ...same])).toBe(`${wrong} Jobs of this repository: j0 and j1.`)
    })
    test('with a merge queue its states are among the newest', () => {
      expect(why([], counts(7))).toBe(wrong.replace('pull requests', 'pull requests and states of the merge queue'))
    })
  })
  describe('the merge queue', () => {
    const queue = (states: PushCounts, value = recorded(14)) =>
      aRepository('acme/shop', { mergeQueue: { states, usualMinutes: value, nineOfTenMinutes: value } })
    const belowQueue = (...repositories: Result['repositories']) =>
      texts(blocks({ repositories })).find((text) => text.startsWith('Each tested state'))
    test('has a table of its own', () => {
      expect(table(blocks(), 'Merge queue')).toBeUndefined()
      const all = blocks({ repositories: [queue(counts(52)), aRepository('acme/api')] })
      expect(table(all, 'Merge queue')).toEqual({
        kind: 'table',
        head: ['Merge queue', 'Counted', 'Usual', '9 of 10 within'],
        rows: [['acme/shop', '52', '14 min', '14 min']],
      })
      expect(belowQueue(queue(counts(52)))).toBeUndefined()
    })
    test('also if no state counts, or if nobody knows how many', () => {
      const none = blocks({ repositories: [queue(counts(4, { counted: 0, notEnded: 4 }), NONE)] })
      expect(table(none, 'Merge queue')?.rows).toEqual([['acme/shop', '0', '-', '-']])
      const missing = { missing: 'doneWhen is missing' } as const
      const unknown = { ...counts(4), counted: missing, cancelled: missing, startedLate: missing }
      const without = blocks({ repositories: [queue(unknown, missing)] })
      expect(table(without, 'Merge queue')?.rows).toEqual([['acme/shop', '-', '-', '-']])
      expect(belowQueue(queue(unknown, missing))).toBeUndefined()
    })
    test('says how many states do not count, in words that fit a queue', () => {
      const states = counts(480, { counted: 35, cancelled: 440, nothingRan: 2, startedLate: 3 })
      const other = counts(9, { counted: 6, jobMissing: 3, missingNames: ['e2e'], startedLate: 1, repeated: 2 })
      expect(belowQueue(queue(states), queue(other))).toBe(
        'Each tested state of the queue counts as one. Not counted: 440 in which a run or a job was cancelled (for ' +
          'example because the queue changed), 3 in which the job "e2e" was missing, and 2 in which none of the ' +
          'required jobs ran (for example because another job had failed). In 4 of the counted states a run began more ' +
          'than 10 minutes after the queue had asked for it, for example because it waited for another run. This time ' +
          'is included. In 2 of the counted states a run with a required job was repeated. Only its first attempt is in these times.',
      )
    })
  })
})

describe('runners', () => {
  test('every pool with its jobs, its busiest day and its waits', () => {
    const pools = [
      aPoolRow({ names: ['big', 'small'] }),
      aPoolRow({ names: [], kind: 'github' }),
      aPoolRow({
        names: [],
        kind: 'no pool',
        jobs: 2,
        runMinutes: 0,
        usualWaitSeconds: NONE,
        nineOfTenWaitSeconds: NONE,
        days: workingDays(20).map((day) => ({ day, mostAtOnce: 0 })),
      }),
    ]
    const all = blocks({ pools })
    expect(table(all, 'Runners')).toEqual({
      kind: 'table',
      head: ['Runners', 'Jobs', 'Minutes', 'At once', 'Usual wait', '9 of 10 within'],
      rows: [
        ['big + small', '3,120', '41,234', '32', '12 s', '5 min 40 s'],
        ['GitHub standard', '3,120', '41,234', '32', '12 s', '5 min 40 s'],
        ['other runners', '2', '0', '0', '-', '-'],
      ],
    })
    expect(belowRunners({ pools })).toMatch(/ Pools with a \+ between their names are one row, .* Other runners: /)
    expect(belowRunners()).toBe(
      '"Minutes" is the run time of all jobs of these working days together, "At once" the highest number of jobs that ' +
        'ran at the same time. Only jobs of the repositories in runnerlab.yml are in these numbers. A wait begins when a ' +
        'job could start and ends when it gets a runner. 9 of 10 jobs that ran waited no longer than the last column ' +
        'says. Waits of more than 25 hours are left out.',
    )
  })
  test('jobs that never got a runner are named, because the last two columns are without them', () => {
    const never = (...numbers: number[]) =>
      belowRunners({ pools: numbers.map((neverRan) => aPoolRow({ neverRan })) }).replace(
        /^.* 25 hours are left out\./,
        '',
      )
    expect(never(478, 2)).toBe(
      ' 480 of these jobs never got a runner: they were cancelled or failed while they waited. They are not in the last ' +
        'two columns.',
    )
    expect(never(0, 1)).toBe(
      ' 1 of these jobs never got a runner: it was cancelled or failed while it waited. It is not in the last two columns.',
    )
    expect(never(0, 0)).toBe('')
  })
  test("GitHub's runners and other ones only have a row if jobs of these days belong to them", () => {
    const without = (kind: 'github' | 'no pool') => aPoolRow({ names: [], kind, jobs: 0 })
    const all = blocks({ pools: [aPoolRow(), without('github'), without('no pool')] }, true)
    expect(table(all, 'Runners')?.rows.map(([name]) => name)).toEqual(['own'])
    expect(table(all, 'Most jobs at once')?.head).toEqual(['Most jobs at once', 'own'])
    expect(texts(all).join(' ')).not.toMatch(/Other runners|A bill/)

    const quiet = blocks({ pools: [without('github')], jobs: [] })
    expect(table(quiet, 'Runners')).toBeUndefined()
    expect(texts(quiet)).toContain('No jobs were recorded on these days.')
  })
  test("a bill of GitHub has other minutes, which matters only to those who use GitHub's runners", () => {
    const hosted = aPoolRow({ names: [], kind: 'github' })
    expect(belowRunners({ pools: [hosted] })).toContain(
      ' A bill from GitHub has more minutes, because it rounds each job up to a full one. ',
    )
  })
  test('why jobs are on other runners', () => {
    const why = (withoutPool: Result['withoutPool']) =>
      belowRunners({ pools: [aPoolRow({ names: [], kind: 'no pool' })], withoutPool }).replace(/^.* left out\. /, '')
    const sets = (...names: string[]) => names.map((label) => ({ labels: ['linux', label], jobs: 7 }))
    const todo =
      ' A job belongs to a pool only if the pool has all of its labels: add the missing ones to a pool, or add another pool.'
    expect(why({ labels: sets('big'), unclear: 0 })).toBe(
      `Other runners: the labels [linux, big] fit no pool in runnerlab.yml.${todo}`,
    )
    expect(why({ labels: sets('a', 'b', 'c', 'd', 'e'), unclear: 1 })).toBe(
      'Other runners: the labels [linux, a], [linux, b], [linux, c] and 2 more fit no pool in runnerlab.yml, and GitHub ' +
        `does not say where 1 job ran.${todo}`,
    )
    expect(why({ labels: [], unclear: 1200 })).toBe('Other runners: GitHub does not say where 1,200 jobs ran.')
    // GitHub tells neither labels nor a runner group of a job that asked for a group and never got a runner
    const nothing = 'Other runners: these jobs fit no pool in runnerlab.yml.'
    expect(why({ labels: [{ labels: [], jobs: 1 }], unclear: 0 })).toBe(nothing)
  })
  test('a pool without any job is named, because its labels are perhaps wrong', () => {
    const idle = aPoolRow({ names: ['8 cores'], jobs: 0 })
    expect(belowRunners({ pools: [aPoolRow(), idle] })).toMatch(/ No job of these days belongs to "8 cores"\.$/)
    const pools = [idle, aPoolRow({ names: ['mac'], jobs: 0 }), aPoolRow({ names: [], kind: 'github', jobs: 0 })]
    expect(belowRunners({ pools })).toMatch(/ No job of these days belongs to "8 cores" or "mac"\.$/)
  })
  test('waiting jobs by hour, from the first to the last hour in which one waited', () => {
    expect(bars(blocks())).toEqual([
      {
        kind: 'bars',
        heading: 'Jobs waiting at once, average of all working days, hours in Europe/Berlin',
        rows: [
          { label: '9:00', number: '4', part: 4 / 12 },
          { label: '10:00', number: '8', part: 8 / 12 },
          { label: '11:00', number: '12', part: 1 },
        ],
      },
    ])
  })
  test('GitHub does not say why a job waited, so the report says that too, and which jobs waited most', () => {
    expect(texts(blocks())[3]).toBe(
      'GitHub does not say why a job waited: for a runner, an approval, a timer, or another run that had to end first. ' +
        'ci.yml: job 1 waited most, 90 minutes in 1,000 jobs.',
    )
    const jobs = aResult().jobs.map((job, i) => ({
      ...job,
      waitMinutes: i === 3 ? 10_803 : 1,
      pool: { names: [], kind: 'github' as const },
    }))
    const pools = [aPoolRow(), aPoolRow({ names: [], kind: 'github' })]
    expect(texts(blocks({ jobs, pools }))[3]).toMatch(
      / ci\.yml: job 4 on GitHub's standard runners waited most, 10,803 minutes in 997 jobs\.$/,
    )
    const waited = (waitMinutes: number) =>
      texts(blocks({ jobs: aResult().jobs.map((job) => ({ ...job, waitMinutes })) }))[3]
    expect(waited(1)).toMatch(/ ci\.yml: job 1 waited most, 1 minute in 1,000 jobs\.$/)
    expect(waited(0)).toMatch(/another run that had to end first\.$/)
  })
  test('a table of the hours only for runners for which jobs waited a minute or more; --all shows the others', () => {
    const fast = aPoolRow({
      names: ['mac'],
      nineOfTenWaitSeconds: recorded(59),
      hours: hoursOfWaiting((hour) => (hour === 9 ? 0.9 : 0)),
    })
    const hosted = aPoolRow({ names: [], kind: 'github', nineOfTenWaitSeconds: recorded(60) })
    const headings = (all: boolean) =>
      bars(blocks({ pools: [aPoolRow(), fast, hosted] }, all)).map(({ heading }) => heading.split(',')[0])
    const heading = (name: string) => `Jobs waiting at once (${name})`
    expect(headings(false)).toEqual([heading('own'), heading('GitHub standard')])
    expect(headings(true)).toEqual([heading('own'), heading('mac'), heading('GitHub standard')])

    const short = blocks({ pools: [fast] })
    expect(bars(short)).toEqual([])
    expect(texts(short)).toContain(
      '9 of 10 jobs that ran waited less than a minute, so there is no list of jobs waiting at once.',
    )
    expect(texts(short).join(' ')).not.toContain('does not say why')
    expect(bars(blocks({ pools: [fast] }, true))).toHaveLength(1)
  })
  test('--all shows all hours of the day', () => {
    const [all] = bars(blocks({}, true))
    expect(all?.rows).toHaveLength(24)
    expect(all?.rows.slice(8, 13)).toEqual([
      { label: '8:00', number: '0', part: 0 },
      { label: '9:00', number: '4', part: 4 / 12 },
      { label: '10:00', number: '8', part: 8 / 12 },
      { label: '11:00', number: '12', part: 1 },
      { label: '12:00', number: '0', part: 0 },
    ])
  })
  test('without a table of the hours the job is named that waited most, if its jobs waited a minute or more', () => {
    const fast = aPoolRow({ nineOfTenWaitSeconds: recorded(6) })
    const [job] = aResult().jobs
    if (!job) throw new Error('no job')
    const words = (jobs: [name: string, count: number, minutes: number][], fields: Partial<Result> = {}, all = false) =>
      texts(
        blocks(
          {
            pools: [fast],
            jobs: jobs.map(([name, count, waitMinutes]) => ({ ...job, name, jobs: count, waitMinutes })),
            ...fields,
          },
          all,
        ),
      ).find((text) => text.startsWith('9 of 10 jobs that ran waited less than'))
    const why =
      'GitHub does not say why a job waited: for a runner, an approval, a timer, or another run that had to end first.'
    const short = '9 of 10 jobs that ran waited less than a minute, so there is no list of jobs waiting at once.'
    expect(
      words([
        ['lint', 9000, 8999],
        ['big', 10, 600],
        ['e2e', 240, 4824],
      ]),
    ).toBe(`${short} But ci.yml: e2e waited 4,824 minutes in 240 jobs. ${why}`)
    expect(words([['e2e', 1, 1]])).toBe(`${short} But ci.yml: e2e waited 1 minute in 1 job. ${why}`)
    expect(words([['lint', 9000, 8999]])).toBe(short)
    expect(words([])).toBe(short)
    const hosted = aPoolRow({ names: [], kind: 'github', nineOfTenWaitSeconds: recorded(6) })
    expect(words([['e2e', 240, 4824]], { pools: [fast, hosted] })).toContain(' But ci.yml: e2e on own waited 4,824 ')
    // every hour is 0, so there is no table with --all either
    const hours = hoursOfWaiting(() => 0)
    expect(words([['e2e', 1, 9]], { pools: [{ ...fast, hours }] }, true)).toBe(
      `9 of 10 jobs that ran waited less than a minute. But ci.yml: e2e waited 9 minutes in 1 job. ${why}`,
    )
  })
  test('jobs that waited although none of them got a runner have a table of the hours', () => {
    const stuck = aPoolRow({ neverRan: 3120, usualWaitSeconds: NONE, nineOfTenWaitSeconds: NONE })
    expect(bars(blocks({ pools: [stuck] }))).toHaveLength(1)
    expect(texts(blocks({ pools: [stuck] })).join(' ')).toContain('GitHub does not say why a job waited')
  })
  test('without waiting jobs, or with so few that every hour is 0, there is no table', () => {
    const hours = hoursOfWaiting(() => 0)
    const none = blocks({ pools: [aPoolRow({ hours, nineOfTenWaitSeconds: recorded(0) })] }, true)
    expect(bars(none)).toEqual([])
    expect(texts(none)).toContain('9 of 10 jobs that ran waited less than a minute.')
    const few = blocks({ pools: [aPoolRow({ hours, nineOfTenWaitSeconds: recorded(600) })] })
    expect(bars(few)).toEqual([])
    expect(texts(few).join(' ')).toContain('GitHub does not say why a job waited')
    expect(texts(few).join(' ')).not.toContain('less than a minute')
    const idle = aPoolRow({ hours, jobs: 0, nineOfTenWaitSeconds: NONE })
    expect(texts(blocks({ pools: [idle] })).join(' ')).not.toMatch(/less than a minute|why a job waited/)
    // beside others
    const fast = aPoolRow({ hours, nineOfTenWaitSeconds: recorded(3) })
    expect(texts(blocks({ pools: [fast, idle] })).join(' ')).toMatch(/waited less than a minute/)
    const slow = aPoolRow({ hours, nineOfTenWaitSeconds: recorded(600) })
    expect(texts(blocks({ pools: [fast, slow] })).join(' ')).not.toMatch(/less than a minute/)
  })
})

describe('jobs', () => {
  test('the five with most minutes, and all of them on request', () => {
    const short = table(blocks(), 'Jobs with most minutes')
    expect(short?.head).toEqual(['Jobs with most minutes', 'Jobs', 'Minutes', 'Minutes waited'])
    expect(short?.rows).toHaveLength(5)
    expect(short?.rows[0]).toEqual(['ci.yml: job 1', '1,000', '9,000', '90'])
    expect(table(blocks({}, true), 'Jobs with most minutes')?.rows).toHaveLength(7)
    expect(table(blocks({ jobs: aResult().jobs.slice(0, 1) }), 'Jobs with most minutes')?.rows).toHaveLength(1)
    expect(table(blocks({ jobs: [] }), 'Jobs with most minutes')).toBeUndefined()
  })
  test('with several kinds of runners a column says on which of them the jobs ran', () => {
    const [one, two] = aResult().jobs
    if (!one || !two) throw new Error('no jobs')
    const jobs = [one, { ...two, pool: { names: [], kind: 'github' as const } }]
    const idle = aPoolRow({ names: [], kind: 'github', jobs: 0 })
    expect(table(blocks({ jobs, pools: [aPoolRow(), idle] }), 'Jobs with most minutes')?.head).toHaveLength(4)
    const pools = [aPoolRow(), { ...idle, jobs: 1 }]
    expect(table(blocks({ jobs, pools }), 'Jobs with most minutes')).toMatchObject({
      head: ['Jobs with most minutes', 'Jobs', 'Minutes', 'Minutes waited', 'Runners'],
      rows: [
        ['ci.yml: job 1', '1,000', '9,000', '90', 'own'],
        ['ci.yml: job 2', '999', '8,000', '80', 'GitHub standard'],
      ],
    })
  })
  test('with several repositories the name of the repository stands before it', () => {
    const repositories = [aRepository('acme/shop'), aRepository('acme/api')]
    expect(table(blocks({ repositories }), 'Jobs with most minutes')?.rows[0]?.[0]).toBe('acme/shop ci.yml: job 1')
  })
})

describe('what was checked', () => {
  test('all is well', () => {
    expect(checks(blocks())).toEqual([
      { passed: true, text: 'The history of these 20 working days is complete.' },
      { passed: true, text: '20 working days count. Later versions need at least 10 to give advice.' },
      { passed: true, text: 'The required jobs of acme/shop are known.' },
    ])
  })
  test('repositories whose jobs are known share one line, the others have one each', () => {
    const repositories = ['a', 'b', 'c', 'd', 'e'].map((name) => aRepository(`acme/${name}`))
    const some = aRepository('acme/x', { pushes: counts(3) })
    expect(checks(blocks({ repositories: [...repositories, some] })).slice(2)).toEqual([
      { passed: false, text: 'Required jobs of acme/x: 3 pull requests count, and 10 are needed.' },
      { passed: true, text: 'The required jobs of acme/a, acme/b, acme/c and 2 more repositories are known.' },
    ])
    expect(checks(blocks({ repositories: repositories.slice(1) })).at(-1)?.text).toBe(
      'The required jobs of acme/b, acme/c, acme/d and acme/e are known.',
    )
  })
  test('days that do not count are named with the reason', () => {
    const left: Result['period']['left'] = [
      { day: '2026-12-08', why: 'few pull requests', repositories: [] },
      { day: '2026-12-24', why: 'few pull requests', repositories: [] },
      { day: '2026-12-10', why: 'runs missing', repositories: ['acme/shop'] },
      ...workingDays(6).map((day) => ({ day, why: 'not read' as const, repositories: ['acme/shop'] })),
      { day: '2026-12-11', why: 'jobs missing', repositories: ['acme/shop'] },
      { day: '2026-12-14', why: 'jobs missing', repositories: ['acme/shop'] },
    ]
    const period = { days: workingDays(20), left }
    const words =
      'Some working days do not count. 8 December and 24 December: fewer than a third of the usual number of pull ' +
      'requests, for example because of holidays. 10 December: GitHub deleted runs of this day before they were saved. ' +
      '11 December and 14 December: GitHub did not show the jobs of some runs. 6 working days between 30 November and ' +
      '7 December: not read to their end by an import.'
    expect(history(false, { period })).toBe(words)
    // also if some runs of the other days are missing
    expect(history(false, { period }, 3)).toBe(
      `${words} 3 of 9,600 runs of the days that count are missing, because GitHub had deleted them before they were saved.`,
    )
  })
  test('runs that are missing on the days that count', () => {
    const missing =
      'of 9,600 runs of the days that count are missing, because GitHub had deleted them before they were saved.'
    expect(history(false, {}, 2400)).toBe(`2,400 ${missing}`)
    const one = '1 of 9,600 runs of the days that count is missing, because GitHub had deleted it before it was saved.'
    const nothing = 'No import has read a whole day of acme/api yet, so none of these numbers contains its jobs.'
    expect(history(false, { withoutHistory: ['acme/api'] }, 1)).toBe(`${one} ${nothing}`)
    // so few that they do not matter
    expect(history(true, {}, 3)).toBe(
      'The history of these 20 working days is complete, except for 3 of 9,600 runs that GitHub had deleted.',
    )
  })
  test('a single run whose jobs GitHub did not show is enough for a day', () => {
    const left = [{ day: '2026-12-08', why: 'jobs missing' as const, repositories: ['acme/shop'] }]
    const period = { days: workingDays(20), left }
    expect(history(false, { period })).toBe(
      'Some working days do not count. 8 December: GitHub did not show the jobs of at least one run.',
    )
  })
  test('with several repositories those are named in which something is missing', () => {
    const repositories = [aRepository('acme/shop'), aRepository('acme/api')]
    const words = (...missing: string[][]) => {
      const left = missing.map((names, i) => ({
        day: `2026-12-0${i + 1}`,
        why: 'not read' as const,
        repositories: names,
      }))
      return history(false, { repositories, period: { days: workingDays(20), left } })
    }
    expect(words(['acme/api'], ['acme/api'])).toBe(
      'Some working days do not count. 1 December and 2 December: not read to their end by an import (acme/api).',
    )
    expect(words(['acme/shop', 'acme/api'])).toBe(
      'Some working days do not count. 1 December: not read to its end by an import.',
    )
    // three days are named, and every repository that one of them is missing in
    repositories.push(aRepository('acme/web'))
    expect(words(['acme/api'], ['acme/web'], ['acme/api'])).toBe(
      'Some working days do not count. 1 December, 2 December and 3 December: not read to their end by an import ' +
        '(acme/api and acme/web).',
    )
  })
  test('a repository of which nothing is saved', () => {
    const words = (withoutHistory: string[], fields: Partial<Result> = {}) =>
      history(false, { withoutHistory, ...fields })
    expect(words(['acme/api'])).toBe(
      'The history of these 20 working days is complete, but no import has read a whole day of acme/api yet, so none of ' +
        'these numbers contains its jobs.',
    )
    const left = [{ day: '2026-12-08', why: 'not read' as const, repositories: ['acme/shop'] }]
    expect(words(['acme/api', 'acme/web'], { period: { days: workingDays(20), left } })).toBe(
      'Some working days do not count. 8 December: not read to its end by an import. No import has read a whole day of ' +
        'acme/api and acme/web yet, so none of these numbers contains their jobs.',
    )
    expect(words(['acme/api'], { period: { days: workingDays(20), left } })).toMatch(
      / No import has read a whole day of acme\/api yet, so none of these numbers contains its jobs\.$/,
    )
  })
  test('with few days it says what is wrong with the earlier ones', () => {
    const why = 'history begins' as const
    const earlier = ['2026-11-26', '2026-11-27'].map((day) => ({ day, why, repositories: ['acme/shop'] }))
    const period = { days: workingDays(8), left: [], earlier }
    expect(checks(blocks({ period }))[0]).toEqual({
      passed: true,
      text:
        'The history of these 8 working days is complete. The days before 30 November do not count. 26 November and 27 ' +
        'November: GitHub had already deleted a part of these days before the first import, or nobody worked then.',
    })
    const one = { ...period, days: workingDays(1), earlier: earlier.slice(1) }
    expect(checks(blocks({ period: one }))[0]?.text).toBe(
      'The history of this working day is complete. The days before 30 November do not count. 27 November: GitHub had ' +
        'already deleted a part of this day, or the saved history begins with it.',
    )
    // behind others that do not count
    const left = [{ day: '2026-12-08', why: 'few pull requests' as const, repositories: [] }]
    expect(checks(blocks({ period: { ...one, left } }))[0]?.text).toContain(
      ' because of a holiday. The days before 30 November do not count either. 27 November: ',
    )
  })
  test('the repositories whose history begins last are named, not all that began before them', () => {
    const repositories = ['acme/shop', 'acme/api', 'acme/web'].map((name) => aRepository(name))
    const words = (...missing: string[][]) => {
      const earlier = missing.map((names, i) => ({
        day: workingDays(3)[i] ?? '',
        why: 'history begins' as const,
        repositories: names,
      }))
      return history(true, { repositories, period: { days: workingDays(20).slice(3), left: [], earlier } })
    }
    expect(words(['acme/shop', 'acme/api'], ['acme/api'], ['acme/api'])).toMatch(
      /, or nobody worked then \(acme\/api\)\.$/,
    )
    expect(words(['acme/api'], ['acme/shop', 'acme/api', 'acme/web'])).toMatch(/, or nobody worked then\.$/)
  })
  test('a quiet repository with a workflow of which nothing older than these days is saved', () => {
    const words = (unsure: string[], fields: Partial<Result> = {}) => {
      const tests: Result['tests'] = [{ name: 'history complete', passed: true, runs: 9600, deletedRuns: 0, unsure }]
      return checks(blocks({ tests, ...fields }))[0]
    }
    const complete = 'The history of these 20 working days is complete.'
    const unsure =
      'a workflow had run before, but its first saved run is from one of these days or later. Probably nobody worked ' +
      'there in between, but GitHub can also have deleted runs of these days.'
    expect(words(['acme/api'])).toEqual({ passed: true, text: `${complete} In acme/api ${unsure}` })
    expect(words(['a', 'b', 'c', 'd', 'e'])?.text).toBe(`${complete} In a, b, c and 2 more repositories ${unsure}`)
    // before what is true of all
    const after = { days: workingDays(20), left: [], after: '2026-11-27' }
    expect(words(['acme/api'], { period: after })?.text).toMatch(/ of these days\. Only days after 27 November count, /)
  })
  test('holidays alone are no problem', () => {
    const words = (...days: string[]) => {
      const left = days.map((day) => ({ day, why: 'few pull requests' as const, repositories: [] }))
      return checks(blocks({ period: { days: workingDays(20), left } }))[0]
    }
    const complete = 'The history of these 20 working days is complete.'
    const few = 'fewer than a third of the usual number of pull requests, for example because of'
    expect(words('2026-12-08')).toEqual({
      passed: true,
      text: `${complete} 8 December does not count: ${few} a holiday.`,
    })
    expect(words('2026-12-24', '2026-12-25')).toEqual({
      passed: true,
      text: `${complete} 24 December and 25 December do not count: ${few} holidays.`,
    })
    expect(words('2026-12-08', '2026-12-23', '2026-12-24', '2026-12-25')?.text).toBe(
      `${complete} 4 working days between 8 December and 25 December do not count: ${few} holidays.`,
    )
  })
  test('too few days, too few pull requests', () => {
    const tests: Result['tests'] = [
      { name: 'enough days', passed: false, needed: 10 },
      { name: 'required jobs known', passed: false, repository: 'acme/shop', needed: 10 },
    ]
    const repositories = [aRepository('acme/shop', { pushes: counts(1) })]
    const words = (days: number) =>
      checks(blocks({ tests, repositories, period: { days: workingDays(days), left: [] } })).map(({ text }) => text)
    expect(words(3)).toEqual([
      '3 working days count. Later versions need at least 10 to give advice.',
      'Required jobs of acme/shop: 1 pull request counts, and 10 are needed.',
    ])
    expect(words(1)[0]).toBe('1 working day counts. Later versions need at least 10 to give advice.')
  })
  test('the days before the servers of today', () => {
    const period = { days: workingDays(20), left: [], after: '2026-11-27' }
    expect(checks(blocks({ period }))[0]?.text).toBe(
      'The history of these 20 working days is complete. Only days after 27 November count, because the servers in ' +
        'runnerlab.yml begin on that day.',
    )
    const left = [{ day: '2026-12-08', why: 'few pull requests' as const, repositories: [] }]
    expect(checks(blocks({ period: { ...period, left } }))[0]?.text).toBe(
      'The history of these 20 working days is complete. 8 December does not count: fewer than a third of the usual ' +
        'number of pull requests, for example because of a holiday. Only days after 27 November count, because the ' +
        'servers in runnerlab.yml begin on that day.',
    )
  })
  test('over New Year only days of the old year have a year', () => {
    const days = workingDays(30)
    expect([days[0], days.at(-1)]).toEqual(['2026-11-30', '2027-01-08'])
    const left = ['2026-12-24', '2027-01-01'].map((day) => ({ day, why: 'runs missing' as const, repositories: [] }))
    const period = {
      days,
      left,
      after: '2026-11-27',
      from: '2026-11-02',
      saved: { from: '2026-11-04', to: days[29] ?? '' },
    }
    const all = blocks({ period, repositories: [aRepository('acme/shop', {}, days)] }, true)
    expect(all[0]).toEqual({
      kind: 'title',
      text: 'What was recorded on 30 working days, 30 November 2026 to 8 January 2027',
    })
    expect(checks(all)[0]?.text).toBe(
      'Some working days do not count. 24 December 2026 and 1 January: GitHub deleted runs of these days before they ' +
        'were saved. Only days after 27 November 2026 count, because the servers in runnerlab.yml begin on that day. ' +
        'The saved history goes from 4 November 2026 to 8 January.',
    )
    const dates = table(all, 'acme/shop, day by day')?.rows.map(([day]) => day)
    expect([dates?.[0], dates?.at(-1)]).toEqual(['30 November 2026', '8 January'])
  })
  test('one day of the new year is enough for that', () => {
    const days = workingDays(25)
    const all = blocks(
      { period: { days, left: [], after: '2026-11-27' }, repositories: [aRepository('shop', {}, days)] },
      true,
    )
    expect(checks(all)[0]?.text).toContain('Only days after 27 November 2026 count')
    const dates = table(all, 'shop, day by day')?.rows.map(([day]) => day)
    expect(dates?.slice(-2)).toEqual(['31 December 2026', '1 January'])
    const missing = blocks({
      period: { days, left: [{ day: '2026-12-24', why: 'few pull requests', repositories: [] }] },
    })
    expect(checks(missing)[0]?.text).toContain('24 December 2026 does not count')
  })
  test('if more was asked for than is saved, it says what is saved', () => {
    const saved = { from: '2026-10-05', to: '2026-12-29' }
    const words = (asked: { from?: string; to?: string }) =>
      checks(blocks({ period: { days: workingDays(20), left: [], saved, ...asked } }))[0]?.text
    const complete = 'The history of these 20 working days is complete.'
    expect(words({ from: '2026-10-05', to: '2026-12-29' })).toBe(complete)
    expect(words({ from: '2026-10-01' })).toBe(`${complete} The saved history goes from 5 October to 29 December.`)
    expect(words({ to: '2026-12-31' })).toBe(`${complete} The saved history goes from 5 October to 29 December.`)
  })
})

test('no complete day: why, and what to do', () => {
  const left = workingDays(2).map((day) => ({ day, why: 'history begins' as const, repositories: ['acme/shop'] }))
  const saved = { from: '2026-11-28', to: '2026-12-01' }
  const empty = blocks({
    period: { days: [], left, saved },
    repositories: [aRepository('acme/shop', { badDayMinutes: NONE, usualMinutes: NONE, days: [], groups: 0 })],
  })
  expect(empty).toEqual([
    { kind: 'title', text: 'No complete working day yet' },
    {
      kind: 'text',
      text:
        '30 November 2026 and 1 December 2026: GitHub had already deleted a part of these days before the first import, ' +
        'or nobody worked then. The saved history goes from 28 November to 1 December 2026. A report needs at least one ' +
        'working day, Monday to Friday, that an import has read to its end.',
    },
  ])
  expect(blocks({ period: { days: [], left: [] } })[1]).toEqual({
    kind: 'text',
    text: 'A report needs at least one working day, Monday to Friday, that an import has read to its end.',
  })
})

test('repositories without any run: another import would not help', () => {
  const words = (...withoutRuns: string[]) => {
    const repositories = withoutRuns.map((name) => aRepository(name, { pushes: counts(0), days: [] }))
    return blocks({ period: { days: [], left: [] }, repositories, withoutRuns })
  }
  expect(words('acme/new')).toEqual([
    { kind: 'title', text: 'No complete working day yet' },
    { kind: 'text', text: 'There are no runs of acme/new in the saved history.' },
  ])
  expect(words('acme/a', 'acme/b')[1]).toMatchObject({
    text: 'There are no runs of acme/a and acme/b in the saved history.',
  })
  // one of them has some, but none of a complete day
  const repositories = [aRepository('acme/shop'), aRepository('acme/new', { pushes: counts(0) })]
  const one = blocks({ period: { days: [], left: [] }, repositories, withoutRuns: ['acme/new'] })
  expect(one[1]).toMatchObject({ text: expect.stringMatching(/^A report needs at least one working day/) })
})

test('no complete day between the days that were asked for', () => {
  const period = { days: [], left: [], from: '2026-12-05', to: '2026-12-06', after: '2026-11-27' }
  expect(blocks({ period: { ...period, saved: { from: '2026-10-05', to: '2026-12-29' } } })).toEqual([
    { kind: 'title', text: 'No complete working day in this time' },
    {
      kind: 'text',
      text:
        'Only days after 27 November 2026 count, because the servers in runnerlab.yml begin on that day. The saved ' +
        'history goes from 5 October to 29 December 2026. A report needs at least one working day, Monday to Friday, ' +
        'that an import has read to its end.',
    },
  ])
  for (const asked of [{ from: '2026-12-05' }, { to: '2026-12-06' }]) {
    expect(blocks({ period: { days: [], left: [], ...asked } })[0]).toMatchObject({
      text: 'No complete working day in this time',
    })
  }
})

test('it says that nothing is predicted, and which version made it', () => {
  expect(texts(blocks()).at(-1)).toBe(
    "All values are counted from GitHub's record, nothing is predicted. Minutes are rounded to full minutes. Runner Lab " +
      '0.1.0 of 31 December 2026 saves the history and shows what happened. It gives no advice yet: later versions read ' +
      'what this one saves, and calculate from it how many servers you need. So import regularly, best every day.',
  )
  expect(texts(blocks()).at(-2)).toBe('runnerlab report --all shows every day, every hour and every job.')
  expect(texts(blocks({}, true)).join('\n')).not.toMatch(/--all/)
})

test('--all: every day, every hour, every job, and what was left out', () => {
  const weekend = { counted: 4, usualMinutes: recorded(8), nineOfTenMinutes: recorded(9) }
  const empty = aRepository('acme/web', { groups: 0 })
  const all = blocks({ repositories: [aRepository('acme/shop', { weekend }), aRepository('acme/api'), empty] }, true)
  expect(table(all, 'acme/shop, day by day')).toMatchObject({
    head: ['acme/shop, day by day', '9 of 10 within', 'Counted'],
  })
  expect(table(all, 'acme/shop, day by day')?.rows.slice(0, 2)).toEqual([
    ['30 November', '30 min', '32'],
    ['1 December', '31 min', '32'],
  ])
  expect(table(all, 'acme/web, day by day')).toBeUndefined()
  expect(table(all, 'Most jobs at once')).toMatchObject({ head: ['Most jobs at once', 'own'] })
  expect(table(all, 'Most jobs at once')?.rows[3]).toEqual(['3 December', '32'])
  expect(table(all, 'Weekends')?.rows).toEqual([['acme/shop', '4', '8 min', '9 min']])
  expect(texts(all)).toContain(
    'Not in these numbers: 214 jobs on weekends and other days that do not count (1,630 minutes), 812 skipped jobs, 14 ' +
      'copies of jobs that a partial re-run did not run again, and 3 jobs that never could start, for example because ' +
      'the run was cancelled.',
  )
})

test('--all with more than four pools: four of them in every table of days', () => {
  const pools = Array.from({ length: 9 }, (_, i) =>
    aPoolRow({ names: [`p${i}`], days: workingDays(20).map((day) => ({ day, mostAtOnce: i })) }),
  )
  const tables = blocks({ pools }, true).flatMap((block) =>
    block.kind === 'table' && block.head[0] === 'Most jobs at once' ? [[block.head.slice(1), block.rows[0]]] : [],
  )
  expect(tables).toEqual([
    [
      ['p0', 'p1', 'p2', 'p3'],
      ['30 November', '0', '1', '2', '3'],
    ],
    [
      ['p4', 'p5', 'p6', 'p7'],
      ['30 November', '4', '5', '6', '7'],
    ],
    [['p8'], ['30 November', '8']],
  ])
})
