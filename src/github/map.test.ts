import { describe, expect, test } from 'vitest'
import { aJob, aRun } from '../../test/rows.ts'
import type { StoredJob, StoredRun } from '../core/contract.ts'
import { cleanLabels } from '../settings/schema.ts'
import { labelsOfJob, mapHistory } from './map.ts'

const history = (runs: StoredRun[], jobs: StoredJob[] = []) =>
  mapHistory([{ name: 'acme/shop', months: [{ runs, jobs }] }])
const one = (fields: Partial<StoredJob>) => history([aRun({ id: 1 })], [aJob({ run_id: 1, ...fields })]).jobs[0]
const time = (text: string) => Date.parse(`2026-12-${text}Z`)

test('0.4: runs are sorted by creation, id and attempt over all repositories, jobs by run and id', () => {
  const early = { created_at: '2026-12-07T08:00:00Z' }
  const { runs, jobs, repositories } = mapHistory([
    {
      name: 'acme/shop',
      months: [
        { runs: [aRun({ id: 5 })], jobs: [aJob({ id: 9, run_id: 5 }), aJob({ id: 8, run_id: 5 })] },
        { runs: [aRun({ id: 3 })], jobs: [] },
      ],
    },
    { name: 'acme/api', months: [{ runs: [aRun({ id: 7, ...early })], jobs: [aJob({ id: 1, run_id: 7 })] }] },
  ])
  expect(repositories).toEqual(['acme/shop', 'acme/api'])
  expect(runs.map(({ repository, id }) => [repository, id])).toEqual([
    [1, 7],
    [0, 3],
    [0, 5],
  ])
  expect(jobs.map(({ run, id }) => [run, id])).toEqual([
    [0, 1],
    [2, 8],
    [2, 9],
  ])
})

describe('1.1: rows that are left out and counted', () => {
  test('skipped jobs keep their run, their name and the time at which GitHub skipped them', () => {
    const skip = { conclusion: 'skipped', started_at: null, runner_id: null, runner_name: null }
    const { jobs, skipped, copies } = history(
      [aRun({ id: 1 }), aRun({ id: 2, run_attempt: 2 })],
      [
        aJob({ id: 1 }),
        aJob({ id: 4, run_id: 2, name: 'e2e (${{ matrix.os }})', ...skip, completed_at: '2026-12-07T09:03:00Z' }),
        aJob({ id: 3, run_id: 2, ...skip, completed_at: null }),
        // a copy in a repeated attempt has a later creation
        aJob({
          id: 5,
          run_id: 2,
          run_attempt: 2,
          ...skip,
          completed_at: '2026-12-07T09:03:00Z',
          created_at: '2026-12-08T09:00:00Z',
        }),
      ],
    )
    expect([jobs.map(({ id }) => id), copies]).toEqual([[1], []])
    expect(skipped).toEqual([
      { run: 1, name: 'test', at: time('07T09:00:05') },
      { run: 1, name: 'e2e (${{ matrix.os }})', at: time('07T09:03:00') },
      { run: 2, name: 'test', at: time('07T09:03:00') },
    ])
  })
  test('copies in a partial re-run: a later attempt that started before it was created', () => {
    const again = { run_attempt: 2, created_at: '2026-12-07T10:00:00Z' }
    const { jobs, skipped, copies } = history(
      [aRun({ id: 1, run_attempt: 2 })],
      [
        aJob({ id: 1 }),
        aJob({ id: 2, ...again }),
        aJob({ id: 3, ...again, started_at: '2026-12-07T10:00:09Z', completed_at: '2026-12-07T10:01:00Z' }),
      ],
    )
    expect([jobs.map(({ id }) => id), skipped, copies]).toEqual([[1, 3], [], [time('07T10:00:00')]])
  })
  test('a repeated job that starts in the second of its creation is no copy', () => {
    const again = { run_attempt: 2, created_at: '2026-12-07T10:00:00Z', started_at: '2026-12-07T10:00:00Z' }
    const { jobs, copies } = history([aRun({ id: 1, run_attempt: 2 })], [aJob({ id: 2, ...again })])
    expect([jobs.map(({ id }) => id), copies]).toEqual([[2], []])
  })
})

describe('1.2: ready, and repeated attempts', () => {
  test('a job is ready when GitHub creates it', () => {
    expect(one({})).toMatchObject({
      ready: time('07T09:00:05'),
      started: time('07T09:01:00'),
      ended: time('07T09:09:00'),
    })
  })
  test('a repeated attempt is a run of its own that arrives when it was started', () => {
    const { runs } = history([aRun({ id: 1 }), aRun({ id: 1, run_attempt: 2, run_started_at: '2026-12-09T08:00:00Z' })])
    expect(runs.map(({ attempt, created, arrives }) => [attempt, created, arrives])).toEqual([
      [1, time('07T09:00:00'), time('07T09:00:00')],
      [2, time('07T09:00:00'), time('09T08:00:00')],
    ])
  })
  test('the attempts of a run follow each other, also if one was never saved', () => {
    const attempts = [5, 3, 4].map((attempt) => aRun({ id: 1, run_attempt: attempt }))
    expect(history(attempts).runs.map(({ attempt }) => attempt)).toEqual([1, 3, 4, 5])
  })
  test('the first attempt is there even if GitHub shows no job of it: it was cancelled before it had one', () => {
    const last = aRun({ id: 1, run_attempt: 2, run_started_at: '2026-12-07T10:00:00Z' })
    const second = { run_attempt: 2, created_at: '2026-12-07T10:00:01Z', started_at: '2026-12-07T10:00:09Z' }
    const { runs, jobs } = history([last], [aJob({ id: 2, ...second, completed_at: '2026-12-07T10:09:00Z' })])
    expect(runs).toMatchObject([
      { attempt: 1, arrives: time('07T09:00:00'), done: true, skipped: false, lost: false, unread: null },
      { attempt: 2, arrives: time('07T10:00:00') },
    ])
    expect(jobs.map(({ run }) => run)).toEqual([1])
  })
  test('an older attempt that is only known by its jobs begins with the first of them', () => {
    const third = aRun({ id: 1, run_attempt: 3, run_started_at: '2026-12-09T08:00:00Z' })
    const second = ['T11:00:05Z', 'T11:00:02Z', 'T11:00:09Z'].map((at, i) =>
      aJob({
        id: i + 2,
        run_attempt: 2,
        created_at: `2026-12-08${at}`,
        started_at: null,
        completed_at: `2026-12-08${at}`,
      }),
    )
    const { runs } = history([third], [aJob({ id: 1 }), ...second])
    expect(runs.map(({ attempt, arrives, done }) => [attempt, arrives, done])).toEqual([
      [1, time('07T09:00:00'), true],
      [2, time('08T11:00:02'), true],
      [3, time('09T08:00:00'), true],
    ])
  })
  test('GitHub lists only the last attempt: the first one is made from its jobs', () => {
    const last = aRun({ id: 1, run_attempt: 2, conclusion: 'failure', run_started_at: '2026-12-07T10:00:00Z' })
    const second = { run_attempt: 2, created_at: '2026-12-07T10:00:01Z', started_at: '2026-12-07T10:00:09Z' }
    const { runs, jobs } = history(
      [last],
      [aJob({ id: 1 }), aJob({ id: 2, ...second, completed_at: '2026-12-07T10:09:00Z' })],
    )
    expect(runs).toMatchObject([
      { attempt: 1, arrives: time('07T09:00:00'), done: true, number: 1, push: 1 },
      { attempt: 2, arrives: time('07T10:00:00'), done: true },
    ])
    expect(jobs.map(({ run }) => run)).toEqual([0, 1])
  })
  test('runs that were cancelled, and runs that GitHub skipped as a whole', () => {
    const { runs } = history([
      aRun({ id: 1, conclusion: 'cancelled' }),
      aRun({ id: 2, conclusion: 'skipped' }),
      aRun({ id: 3, conclusion: 'failure' }),
      aRun({ id: 4, status: 'in_progress', conclusion: null }),
    ])
    expect(runs.map(({ cancelled, skipped }) => [cancelled, skipped])).toEqual([
      [true, false],
      [false, true],
      [false, false],
      [false, false],
    ])
  })
  test('2.4: GitHub does not say of an older attempt whether it was cancelled, but its jobs do', () => {
    const second = aRun({ id: 1, run_attempt: 2 })
    const first = (...conclusions: string[]) => {
      const jobs = conclusions.map((conclusion, i) => aJob({ id: i + 1, conclusion }))
      return history([second], jobs).runs[0]?.cancelled
    }
    expect([first('success', 'cancelled'), first('cancelled', 'success')]).toEqual([true, true])
    expect(first('success', 'failure')).toBe(false)
    // a run that is cancelled before its first job begins can have only skipped jobs
    expect([first('skipped'), first('skipped', 'skipped'), first()]).toEqual([true, true, false])
    expect([first('skipped', 'success'), first('success', 'skipped')]).toEqual([false, false])
    // an import saw a job of it run, and no later one saw how it ended
    const open = aJob({ id: 2, status: 'in_progress', conclusion: null, completed_at: null })
    expect(history([second], [aJob({ id: 1, conclusion: 'skipped' }), open]).runs[0]?.cancelled).toBe(false)
    // but an import had already saved how this one ended
    const skipped = history([aRun({ id: 1, conclusion: 'skipped' }), second], [aJob({ id: 1, conclusion: 'skipped' })])
    expect(skipped.runs[0]).toMatchObject({ cancelled: false, skipped: true })
  })
  test.each(['failure', 'cancelled', 'startup_failure', null])(
    '2.4: only skipped jobs say that an older attempt was cancelled, also if the last one ended with %s',
    (conclusion) => {
      const second = aRun({ id: 1, run_attempt: 2, conclusion, status: conclusion ? 'completed' : 'in_progress' })
      const first = history([second], [aJob({ id: 1, conclusion: 'skipped' })]).runs[0]
      expect(first).toMatchObject({ cancelled: true, skipped: false })
    },
  )
  test('2.4: GitHub skipped the last attempt as a whole, and with the same conditions the one before too', () => {
    const second = aRun({ id: 1, run_attempt: 2, conclusion: 'skipped' })
    const first = (...conclusions: string[]) => {
      const jobs = conclusions.map((conclusion, i) => aJob({ id: i + 1, conclusion }))
      return history([second], jobs).runs[0]
    }
    expect(first('skipped', 'skipped')).toMatchObject({ cancelled: false, skipped: true })
    expect(first('skipped', 'success')).toMatchObject({ cancelled: false, skipped: false })
    expect(first('skipped', 'cancelled')).toMatchObject({ cancelled: true, skipped: false })
    // GitHub shows nothing of it, so nobody knows
    expect(first()).toMatchObject({ cancelled: false, skipped: false })
    // and all others before it
    const jobs = [1, 2].map((attempt) => aJob({ id: attempt, run_attempt: attempt, conclusion: 'skipped' }))
    const third = history([aRun({ id: 1, run_attempt: 3, conclusion: 'skipped' })], jobs)
    expect(third.runs.map(({ skipped }) => skipped)).toEqual([true, true, true])
  })
  test('an older attempt that was saved while it ran: its jobs say how it ended, because a later one exists', () => {
    const running = aRun({ id: 1, status: 'in_progress', conclusion: null })
    const first = (conclusion: string, later = [aRun({ id: 1, run_attempt: 2 })]) =>
      history([running, ...later], [aJob({ id: 1, conclusion })]).runs[0]
    expect(first('cancelled')).toMatchObject({ attempt: 1, done: true, cancelled: true })
    expect(first('failure')).toMatchObject({ attempt: 1, done: true, cancelled: false })
    // the last attempt can still run although all jobs that it has so far have ended
    expect(first('cancelled', [])).toMatchObject({ attempt: 1, done: false, cancelled: false })
  })
  test('an older attempt that was saved while it waited for an approval: a later one exists, so it ran since', () => {
    const waiting = aRun({ id: 1, conclusion: 'action_required' })
    const first = (conclusion: string) =>
      history([waiting, aRun({ id: 1, run_attempt: 2 })], [aJob({ id: 1, conclusion })]).runs[0]
    expect(first('failure')).toMatchObject({ attempt: 1, done: true, cancelled: false })
    expect(first('cancelled')).toMatchObject({ attempt: 1, done: true, cancelled: true })
  })
  test('an attempt that began after the list was read has not ended before all of its jobs have', () => {
    const jobs = [
      aJob({ id: 1 }),
      aJob({ id: 2, run_attempt: 2, status: 'queued', completed_at: null, runner_name: null }),
      aJob({ id: 3, run_attempt: 2 }),
    ]
    expect(history([aRun({ id: 1 })], jobs).runs.map(({ done }) => done)).toEqual([true, false])
  })
})

test('2.6: a run that waits for an approval has not ended, although GitHub calls it completed', () => {
  const run = (conclusion: string) => history([aRun({ id: 1, conclusion })]).runs[0]?.done
  expect([run('action_required'), run('failure'), run('startup_failure')]).toEqual([false, true, true])
})

describe('1.3: a job without a runner', () => {
  const none = { runner_id: 0, runner_name: '', runner_group_name: '', conclusion: 'cancelled' }
  test('never started and waited until its end', () => {
    const job = one({ ...none, started_at: '2026-12-07T09:00:05Z', completed_at: '2026-12-07T09:30:00Z' })
    expect(job).toMatchObject({
      where: 'none',
      runner: null,
      started: null,
      ready: time('07T09:00:05'),
      ended: time('07T09:30:00'),
    })
  })
  test('that ended when it was created never became ready', () => {
    expect(one({ ...none, completed_at: '2026-12-07T09:00:05Z' })).toMatchObject({ ready: null, started: null })
    expect(one({ ...none, completed_at: '2026-12-07T09:00:03Z' })).toMatchObject({ ready: null, started: null })
  })
  test('that still waits', () => {
    const job = one({ ...none, conclusion: null, status: 'queued', completed_at: null })
    expect(job).toMatchObject({ open: 'queued', ready: time('07T09:00:05'), started: null, ended: null })
  })
})

describe('1.4: whose runner it was', () => {
  const github = {
    runner_id: 1_000_000_123,
    runner_name: 'GitHub Actions 1000000123',
    runner_group_name: 'GitHub Actions',
  }
  test.each([
    ['github', { ...github, labels: ['ubuntu-latest'] }],
    ['larger', { ...github, labels: ['macos-15-xlarge'] }],
    ['larger', { ...github, labels: ['macos-15-large'] }],
    ['larger', { ...github, labels: ['macos-15-large', 'xcode'] }],
    ['github', { ...github, runner_id: 1_000_000_000, runner_name: 'GitHub Actions 1000000000' }],
    ['larger', { ...github, runner_group_name: 'Big ones', labels: ['ubuntu-16-cores'] }],
    ['unclear', { ...github, runner_name: 'box' }],
    ['own', { runner_id: 999_999_999, runner_name: 'GitHub Actions 999999999', runner_group_name: 'GitHub Actions' }],
    ['own', { runner_id: 7, runner_name: 'ci-7' }],
    ['none', { runner_id: 0, runner_name: '', conclusion: 'cancelled' }],
    ['none', { runner_id: null, runner_name: null, conclusion: 'cancelled' }],
    ['unclear', { runner_id: null, runner_name: 'ci-7' }],
    // it succeeded, so it ran, also if GitHub does not say where
    ['unclear', { runner_id: 0, runner_name: '', conclusion: 'success' }],
  ])('%s: %o', (where, fields) => {
    expect(one(fields)?.where).toBe(where)
  })
})

describe('1.5: labels', () => {
  const clean = (labels: string[], group: string | null = null) => labelsOfJob(labels, group, 20000000001, 2)
  test('lower case, sorted, each once', () => {
    expect(clean(['X64', 'self-hosted', 'Linux', 'linux'])).toEqual(['linux', 'self-hosted', 'x64'])
  })
  test('the labels in runnerlab.yml become the same', () => {
    const labels = ['X64', 'self-hosted', 'Linux', 'linux', 'Ärger', '10', '9']
    expect(cleanLabels(labels.toReversed())).toEqual(clean(labels))
  })
  test.each([
    ['ci-run-20000000001-2', 'ci-run-'],
    ['ci-20000000001', 'ci-'],
    ['runs-on=20000000001/runner=2cpu', 'runs-on=/runner=2cpu'],
    ['job-20000000001-20', 'job--20'],
    ['v2-200000000010', 'v2-200000000010'],
    ['2-cores', '2-cores'],
  ])('the id of the run is cut out, the attempt only directly after it: %s', (label, result) => {
    expect(clean([label])).toEqual([result])
  })
  test('a job without labels is known by its runner group', () => {
    expect(clean([], 'Big Ones')).toEqual(['group:big ones'])
    expect(clean(['20000000001'], 'Big Ones')).toEqual(['group:big ones'])
    expect(clean([], null)).toEqual([])
    expect(one({ labels: [], runner_group_name: 'Big Ones' })).toMatchObject({
      group: 'big ones',
      labels: ['group:big ones'],
    })
    expect(one({ labels: [], runner_group_name: '' })).toMatchObject({ group: null, labels: [] })
    expect(one({ labels: [], runner_group_name: null })).toMatchObject({ group: null, labels: [] })
  })
})

test.each([
  ['success', 'success'],
  ['failure', 'failure'],
  ['timed_out', 'failure'],
  ['cancelled', 'cancelled'],
  ['neutral', 'other'],
  [null, 'other'],
])('the conclusion %s is the result "%s"', (conclusion, result) => {
  expect(one({ conclusion })?.result).toBe(result)
})

test('times that contradict each other never make a negative wait or run time', () => {
  const job = one({
    created_at: '2026-12-07T09:00:05Z',
    started_at: '2026-12-07T09:00:04Z',
    completed_at: '2026-12-07T09:00:02Z',
  })
  expect(job).toMatchObject({ ready: time('07T09:00:04'), started: time('07T09:00:04'), ended: time('07T09:00:04') })
})

test('a month can have more runs than a function can have arguments', () => {
  const runs = Array.from({ length: 150_000 }, (_, i) => aRun({ id: i + 1, run_number: i + 1 }))
  expect(history(runs).runs).toHaveLength(150_000)
})

test('a job whose run is not stored is left out, because nothing is known about it', () => {
  expect(history([], [aJob({ run_id: 99 })]).jobs).toEqual([])
})

describe('1.6: runs of which GitHub did not show all jobs', () => {
  const jobs = (count: number, run_attempt = 1) =>
    Array.from({ length: count }, (_, i) => aJob({ id: run_attempt * 1000 + i, run_attempt }))
  const unread = (rows: Partial<StoredRun>[], some: StoredJob[] = []) =>
    history(
      rows.map((row) => aRun({ id: 1, ...row })),
      some,
    ).runs.map((run) => run.unread !== null)
  test('none, or fewer than it counts, but 2% can be missing', () => {
    expect(unread([{ jobs: null }])).toEqual([true])
    expect(unread([{ jobs: 100 }], jobs(97))).toEqual([true])
    expect(unread([{ jobs: 100 }], jobs(98))).toEqual([false])
    expect(unread([{}], jobs(1))).toEqual([false])
  })
  test('an empty list is no sign that jobs are missing, and rule 1.6 looks at the result of the run', () => {
    const { runs } = history([aRun({ id: 1, jobs: 0 }), aRun({ id: 2, jobs: 0, conclusion: 'failure' })])
    expect(runs.map((run) => [run.unread, run.lost])).toEqual([
      [null, true],
      [null, false],
    ])
  })
  test('such a run has not lost its jobs: they were never seen', () => {
    const { runs } = history([aRun({ id: 1, jobs: null, conclusion: 'success' })])
    expect(runs.map((run) => [run.unread !== null, run.lost])).toEqual([[true, false]])
  })
  test('GitHub shows the jobs of all attempts together, so the last row of a run says it of all of them', () => {
    const second = { run_attempt: 2 }
    // the first attempt is only known by a job
    expect(unread([{ ...second, jobs: null }], jobs(1))).toEqual([true, true])
    // it was refused at first, and later both came
    expect(unread([{ jobs: null }, second], [...jobs(1), ...jobs(1, 2)])).toEqual([false, false])
    expect(unread([{ jobs: null }, { ...second, jobs: null }])).toEqual([true, true])
    // it counts all of them too
    expect(unread([{ ...second, jobs: 100 }], [...jobs(60), ...jobs(38, 2)])).toEqual([false, false])
    expect(unread([{ ...second, jobs: 100 }], [...jobs(60), ...jobs(37, 2)])).toEqual([true, true])
  })
  test('but an attempt whose jobs were all saved while it was the last one is whole', () => {
    const second = { run_attempt: 2, jobs: null }
    expect(unread([{}, second], jobs(1))).toEqual([false, true])
    expect(unread([{ jobs: 0, conclusion: 'failure' }, second])).toEqual([false, true])
    // the jobs of the second attempt are none of the four that the first one had
    expect(unread([{ jobs: 4 }, second], [...jobs(2), ...jobs(2, 2)])).toEqual([true, true])
    expect(unread([{ jobs: 4 }, second], [...jobs(4), ...jobs(2, 2)])).toEqual([false, true])
  })
  test('GitHub calls a run completed that waits for an approval, so such a row is not whole', () => {
    const waited = { jobs: 0, conclusion: 'action_required' }
    // it was approved and ran, somebody repeated it, and then GitHub did not show the jobs
    expect(unread([waited, { run_attempt: 2, jobs: null }])).toEqual([true, true])
  })
  test('2.4: some are missing, so nobody knows whether all jobs of an older attempt were skipped', () => {
    const first = (conclusion: string) =>
      history([aRun({ id: 1, run_attempt: 2, jobs: 3 })], [aJob({ id: 1, conclusion })]).runs[0]
    expect(first('skipped')).toMatchObject({ cancelled: false, skipped: false })
    expect(first('cancelled')).toMatchObject({ cancelled: true, skipped: false })
    const second = aRun({ id: 1, run_attempt: 2, jobs: 3, conclusion: 'skipped' })
    const before = history([second], [aJob({ id: 1, conclusion: 'skipped' })]).runs[0]
    expect(before).toMatchObject({ cancelled: false, skipped: false })
  })
  test('2.4: but an attempt that was saved whole came with the jobs of those before it', () => {
    const rows = [aRun({ id: 1, run_attempt: 2 }), aRun({ id: 1, run_attempt: 3, jobs: null })]
    const first = history(rows, [aJob({ id: 1, conclusion: 'skipped' }), ...jobs(1, 2)]).runs[0]
    expect(first).toMatchObject({ attempt: 1, cancelled: true, skipped: false, unread: null })
  })
  describe('when the others can have run', () => {
    const text = (moment: number | undefined) => moment && new Date(moment).toISOString().slice(0, 16)
    /** Of every attempt that lacks jobs: from and to. Every row begins on 7 December at 09:00, if it says nothing else. */
    const times = (rows: Partial<StoredRun>[], some: StoredJob[] = []) =>
      history(
        rows.map((row) => aRun({ id: 1, created_at: '2026-12-07T09:00:00Z', jobs: null, ...row })),
        some,
      ).runs.flatMap(({ attempt, unread: lack }) => (lack ? [[attempt, text(lack.from), text(lack.to)]] : []))
    const ends = (run_attempt: number, day: string, endDay = day): Partial<StoredRun> => ({
      run_attempt,
      run_started_at: `2026-12-${day}T09:00:00Z`,
      updated_at: `2026-12-${endDay}T10:00:00Z`,
    })
    /** It was saved after its end, with an empty list. Nothing is missing then if it is the first attempt. */
    const empty = (row: Partial<StoredRun>): Partial<StoredRun> => ({ ...row, jobs: 0, conclusion: 'failure' })

    test('from its creation until its end, because it can have waited for an approval', () => {
      expect(times([ends(1, '07', '09')])).toEqual([[1, '2026-12-07T09:00', '2026-12-09T10:00']])
    })
    test('a repetition: from its own start, if the attempt before was saved with its jobs', () => {
      expect(times([empty(ends(1, '07')), ends(2, '15', '16')])).toEqual([[2, '2026-12-15T09:00', '2026-12-16T10:00']])
    })
    test('a repetition: since the last end that is known, because nobody knows when the attempts between them ran', () => {
      expect(times([ends(2, '15')])).toEqual([
        [1, '2026-12-07T09:00', '2026-12-15T10:00'],
        [2, '2026-12-07T09:00', '2026-12-15T10:00'],
      ])
      expect(times([empty(ends(1, '07', '08')), ends(3, '15')])).toEqual([[3, '2026-12-08T10:00', '2026-12-15T10:00']])
      // the second one is known, but only by one of its jobs
      const job = aJob({ run_attempt: 2, created_at: '2026-12-10T09:00:00Z' })
      expect(times([empty(ends(1, '07', '08')), ends(3, '15')], [job])).toEqual([
        [2, '2026-12-10T09:00', '2026-12-15T10:00'],
        [3, '2026-12-08T10:00', '2026-12-15T10:00'],
      ])
      // it was saved while it ran
      const ran = { ...ends(2, '10'), status: 'in_progress', conclusion: null }
      expect(times([empty(ends(1, '07', '08')), ran, ends(3, '15')]).at(-1)).toEqual([
        3,
        '2026-12-08T10:00',
        '2026-12-15T10:00',
      ])
    })
    describe('a repetition of a repetition', () => {
      const first = ends(1, '07')
      const ran = { ...first, status: 'in_progress', conclusion: null }
      const waited = { ...first, conclusion: 'action_required', jobs: 0 }
      /** What an import can have saved of the first attempt without all its jobs. */
      const unknown = [[], [first], [ran], [waited]]
      const second = { ...ends(2, '15'), jobs: 1 }
      const job = aJob({ run_attempt: 2, created_at: '2026-12-15T09:00:00Z' })
      test('an attempt that was saved with its jobs came with those of all attempts before it', () => {
        for (const before of [...unknown, [empty(first)]]) {
          const from = '2026-12-20T09:00'
          expect(times([...before, second, ends(3, '20')], [job])).toEqual([[3, from, '2026-12-20T10:00']])
          // nothing was saved of the third one
          const since = '2026-12-15T10:00'
          expect(times([...before, second, ends(4, '20')], [job])).toEqual([[4, since, '2026-12-20T10:00']])
          // an empty list after it
          expect(times([...before, second, empty(ends(3, '18')), ends(4, '20')], [job])).toEqual([
            [4, from, '2026-12-20T10:00'],
          ])
        }
      })
      test('but an empty list says nothing about the attempts before it', () => {
        for (const before of unknown) {
          const lacks = times([...before, empty(ends(2, '15')), ends(3, '20')])
          expect(lacks[0]?.slice(0, 2)).toEqual([1, '2026-12-07T09:00'])
          expect(lacks.at(-1)).toEqual([3, '2026-12-07T09:00', '2026-12-20T10:00'])
          // and neither do two of them
          const two = times([...before, empty(ends(2, '15')), empty(ends(3, '18')), ends(4, '20')])
          expect(two.at(-1)).toEqual([4, '2026-12-07T09:00', '2026-12-20T10:00'])
        }
        // the first one had been saved after its end
        const saved = [empty(first), empty(ends(2, '15')), ends(3, '20')]
        expect(times(saved)).toEqual([[3, '2026-12-20T09:00', '2026-12-20T10:00']])
      })
    })
    test('an attempt ends before the next one begins, also if it was saved before its end', () => {
      expect(times([ends(1, '07'), ends(2, '15')])).toEqual([
        [1, '2026-12-07T09:00', '2026-12-07T10:00'],
        [2, '2026-12-07T09:00', '2026-12-15T10:00'],
      ])
      const open = { ...ends(1, '07'), status: 'in_progress', conclusion: null, jobs: 1 }
      expect(times([open, ends(2, '08')], [aJob({})])).toEqual([
        [1, '2026-12-07T09:00', '2026-12-08T10:00'],
        [2, '2026-12-07T09:00', '2026-12-08T10:00'],
      ])
    })
    test('nor has one ended that waited for an approval when it was saved', () => {
      const waiting = { ...ends(1, '07'), conclusion: 'action_required', jobs: 0 }
      expect(times([waiting, ends(2, '09')])).toEqual([
        [1, '2026-12-07T09:00', '2026-12-09T10:00'],
        [2, '2026-12-07T09:00', '2026-12-09T10:00'],
      ])
      // but as long as it waits, no job runs
      expect(times([{ ...waiting, jobs: null }])).toEqual([[1, '2026-12-07T09:00', '2026-12-07T10:00']])
    })
    test('GitHub ends a run after 35 days, so one that had not ended can go on until then', () => {
      const open = { status: 'in_progress', conclusion: null }
      expect(times([{ ...ends(1, '07'), ...open }])).toEqual([[1, '2026-12-07T09:00', '2027-01-11T09:00']])
      // a repetition has 35 days of its own
      const again = [empty(ends(1, '07')), { ...ends(2, '15'), ...open }]
      expect(times(again)).toEqual([[2, '2026-12-15T09:00', '2027-01-19T09:00']])
    })
    test('a later time is not its end: GitHub changes old rows when it deletes the logs', () => {
      const until = (updated_at: string) => times([{ ...ends(1, '07'), updated_at }])
      expect(until('2027-01-11T09:00:00Z')).toEqual([[1, '2026-12-07T09:00', '2027-01-11T09:00']])
      expect(until('2027-01-11T09:00:01Z')).toEqual([[1, '2026-12-07T09:00', '2026-12-07T09:00']])
      const again = [empty(ends(1, '07')), { ...ends(2, '15'), updated_at: '2027-03-16T10:00:00Z' }]
      expect(times(again)).toEqual([[2, '2026-12-15T09:00', '2026-12-15T09:00']])
    })
  })
})

test('1.6: a finished run without jobs has lost them only if it succeeded', () => {
  const lost = (run: Partial<StoredRun>, jobs: StoredJob[] = []) =>
    history([aRun({ id: 1, ...run })], jobs).runs[0]?.lost
  expect(lost({})).toBe(true)
  expect(lost({ conclusion: 'cancelled' })).toBe(false)
  expect(lost({ conclusion: 'skipped' })).toBe(false)
  expect(lost({ status: 'in_progress', conclusion: null })).toBe(false)
  expect(lost({}, [aJob({ run_id: 1, conclusion: 'skipped' })])).toBe(false)
})
