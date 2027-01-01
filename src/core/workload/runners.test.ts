import { describe, expect, test } from 'vitest'
import { aHistory, at, type JobFields } from '../../../test/history.ts'
import { mostAtOnce, recordedRunners } from './runners.ts'

const job = (started: string, ended: string, fields: JobFields = {}): JobFields => ({
  ready: at(started),
  started: at(started),
  ended: at(ended),
  ...fields,
})

test('6.7: a job that has not ended is not among the jobs at once: nobody knows how long it ran', () => {
  const { jobs } = aHistory([
    { jobs: [job('07T09:00', '07T09:10'), job('07T09:05', '07T09:15', { ended: null, open: 'in_progress' })] },
  ])
  expect(mostAtOnce(jobs)).toBe(1)
  expect(mostAtOnce(jobs, { from: at('09T00:00'), to: at('10T00:00') })).toBe(0)
})

describe('5.6: the sets of labels that jobs asked for', () => {
  test('number of jobs, highest number at once and runner names', () => {
    const jobs = [
      job('07T09:00', '07T09:10', { runner: 'a' }),
      job('07T09:05', '07T09:15', { runner: 'b' }),
      job('07T09:10', '07T09:20', { runner: 'a' }), // begins when the first ends
      job('07T12:00', '07T12:01', { runner: 'a', labels: ['gpu'] }),
    ]
    expect(recordedRunners(aHistory([{ jobs }]))).toEqual({
      own: [
        {
          name: 'own',
          sets: [
            { labels: ['linux', 'self-hosted'], jobs: 3, atOnce: 2, names: 2 },
            { labels: ['gpu'], jobs: 1, atOnce: 1, names: 1 },
          ],
          runnerNames: null,
          selfHostedOnly: [],
        },
      ],
      others: [],
    })
  })
  test('most jobs first, and by their labels if there are as many', () => {
    const jobs = [['b'], ['a'], ['c'], ['c']].map((labels) => ({ labels }))
    const { own } = recordedRunners(aHistory([{ jobs }]))
    expect(own[0]?.sets.map(({ labels }) => labels)).toEqual([['c'], ['a'], ['b']])
    const { others } = recordedRunners(aHistory([{ jobs: jobs.map((other) => ({ ...other, where: 'larger' })) }]))
    expect(others.map(({ labels }) => labels)).toEqual([['c'], ['a'], ['b']])
  })
  test('larger runners are others, and an entry helps neither standard runners nor a job that ran nobody knows where', () => {
    const jobs: JobFields[] = [
      job('07T09:00', '07T09:10', { where: 'larger', labels: ['ubuntu-16-cores'] }),
      job('07T09:00', '07T09:10', { where: 'unclear', labels: ['vendor'] }),
      job('07T09:00', '07T09:10', { where: 'github', labels: ['ubuntu-latest'] }),
    ]
    const { own, others } = recordedRunners(aHistory([{ jobs }]))
    expect(own).toEqual([])
    expect(others.map(({ labels }) => labels)).toEqual([['ubuntu-16-cores']])
  })
  test('larger runners are named, although other jobs with their labels ran on standard runners', () => {
    const github = job('07T09:00', '07T09:10', { where: 'github', labels: ['big'] })
    const jobs: JobFields[] = [
      github,
      { ...github, where: 'larger' },
      // never got a runner, so it is not counted among the jobs that ran there
      { started: null, runner: null, labels: ['big'] },
    ]
    const { others } = recordedRunners(aHistory([{ jobs }]))
    expect(others).toEqual([{ labels: ['big'], jobs: 1, atOnce: 1, names: 1 }])
  })
  test('jobs that never got a runner count only if no other job tells where their labels run', () => {
    const waiting: JobFields = { started: null, where: 'none', runner: null }
    const jobs: JobFields[] = [
      job('07T09:00', '07T09:10'),
      { ...waiting },
      { ...waiting, labels: ['ubuntu-latest'] },
      job('07T09:00', '07T09:10', { where: 'github', labels: ['ubuntu-latest'] }),
      { ...waiting, labels: ['misspelt'] },
    ]
    const { own, others } = recordedRunners(aHistory([{ jobs }]))
    expect(own.map(({ sets }) => sets)).toEqual([[{ labels: ['linux', 'self-hosted'], jobs: 1, atOnce: 1, names: 1 }]])
    expect(others).toEqual([{ labels: ['misspelt'], jobs: 1, atOnce: 0, names: 0 }])
  })
})

describe('5.6: runners that cannot replace each other get a pool each', () => {
  /** The pools of jobs with these labels, the first with most jobs. */
  const poolsOf = (...sets: string[][]) => {
    const jobs = sets.flatMap((labels, i) => Array.from({ length: 10 - i }, () => ({ labels, runner: `r${i}` })))
    return recordedRunners(aHistory([{ jobs }])).own.map(({ name, sets: own }) => [
      name,
      ...own.map(({ labels }) => labels.join(' ')),
    ])
  }
  test('other systems and other processors, by the labels that GitHub gives every own runner', () => {
    expect(
      poolsOf(
        ['linux', 'self-hosted', 'x64'],
        ['arm64', 'macos', 'self-hosted'],
        ['arm64', 'linux', 'self-hosted'],
        ['self-hosted', 'windows', 'x64'],
      ),
    ).toEqual([
      ['own', 'linux self-hosted x64'],
      ['macos-arm64', 'arm64 macos self-hosted'],
      ['arm64', 'arm64 linux self-hosted'],
      ['windows', 'self-hosted windows x64'],
    ])
  })
  test('labels that do not name a system or a processor go to the first pool that they do not exclude', () => {
    expect(poolsOf(['self-hosted'], ['macos'], ['linux', 'gpu'], ['arm64', 'macos'], ['deploy'])).toEqual([
      ['own', 'self-hosted', 'macos', 'arm64 macos', 'deploy'],
      ['linux', 'linux gpu'],
    ])
    expect(poolsOf(['linux'], ['linux', 'x64'], ['arm64', 'linux'])).toEqual([
      ['own', 'linux', 'linux x64'],
      ['arm64', 'arm64 linux'],
    ])
  })
})

describe('5.6: guesses', () => {
  const ranOn = (...names: string[]) => aHistory([{ jobs: names.map((runner) => ({ runner })) }])
  const guessRunnerNames = (history: ReturnType<typeof ranOn>) => recordedRunners(history).own[0]?.runnerNames ?? null

  test('servers from runner names that differ only in their last part', () => {
    const names = guessRunnerNames(ranOn('laptop', 'desktop', 'ci-2-x7', 'ci-2-x8', 'ci-2-x9', 'ci-1-a', 'ci-1-b'))
    expect([...(names ?? [])]).toEqual([
      ['ci-1', ['ci-1-*']],
      ['ci-2', ['ci-2-*']],
    ])
    expect(guessRunnerNames(ranOn('big.1', 'big.2', 'small_1', 'small_2'))).toEqual(
      new Map([
        ['big', ['big.*']],
        ['small', ['small_*']],
      ]),
    )
  })
  test.each([
    ['one server or many, nobody knows', ['runner-1', 'runner-2', 'runner-3']],
    ['every job has a machine of its own', ['pool-a1-runner-1', 'pool-b2-runner-1', 'pool-c3-runner-1']],
    ['no jobs', []],
  ])('none: %s', (_, names) => {
    expect(guessRunnerNames(ranOn(...names))).toBe(null)
  })
  test('none for more than 50 machines with two runners each', () => {
    const names = (machines: number) => Array.from({ length: 2 * machines }, (_, i) => `vm${i % machines}-${i}`)
    expect(guessRunnerNames(ranOn(...names(50)))?.size).toBe(50)
    expect(guessRunnerNames(ranOn(...names(51)))).toBe(null)
  })

  test('every pool has the servers of its own jobs', () => {
    const on = (runner: string, system: string): JobFields => ({ runner, labels: [system] })
    const linux = ['ci-1-a', 'ci-1-b', 'ci-2-a', 'ci-2-b', 'ci-2-c'].map((runner) => on(runner, 'linux'))
    const jobs = [...linux, on('mac-1-a', 'macos'), on('mac-1-b', 'macos'), on('mac-2-a', 'macos')]
    expect(
      recordedRunners(aHistory([{ jobs }])).own.map(({ runnerNames }) => [...(runnerNames?.keys() ?? [])]),
    ).toEqual([['ci-1', 'ci-2'], []])
  })

  test('jobs that must stay on own servers', () => {
    const jobs: JobFields[] = [
      { name: 'pre-release checks' },
      { name: 'Deploy (eu)' },
      { name: 'Deploy (us)' },
      { name: 'test' },
      { name: 'publish docs', where: 'github' },
    ]
    expect(recordedRunners(aHistory([{ jobs }])).own[0]?.selfHostedOnly).toEqual(['Deploy', 'pre-release checks'])
  })
})
