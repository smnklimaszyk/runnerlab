import { describe, expect, test } from 'vitest'
import { aHistory, DAY, HOUR, MINUTE, MONDAY, type RunFields } from '../../../test/history.ts'
import { guessDoneWhen } from './guess.ts'

describe('5.6: a guess for doneWhen', () => {
  const run = (...names: string[]): RunFields => ({ jobs: names.map((name) => ({ name })) })
  const guess = (runs: RunFields[]) => guessDoneWhen(aHistory(runs), 0)
  test('families that ran in at least 90% of the pushes, and the others', () => {
    const runs = [
      run('test (1)', 'test (2)', 'lint', 'docs'),
      ...Array.from({ length: 8 }, () => run('test (1)', 'lint')),
      run('test (1)'),
    ]
    expect(guess(runs)).toEqual({ jobs: ['lint', 'test'], others: ['docs'] })
    expect(guess([...runs, run('test (1)')])).toEqual({ jobs: ['test'], others: ['lint', 'docs'] })
    // 33 of 37 are 89.2%
    const most = Array.from({ length: 37 }, (_, i) => (i < 33 ? run('test', 'lint') : run('test')))
    expect(guess(most)).toEqual({ jobs: ['test'], others: ['lint'] })
  })
  test('of the others the one in most pushes comes first, then the names decide', () => {
    const some = [run('b', 'c'), run('b', 'a (1)', 'a (2)'), run('b', 'd'), run('a (1)', 'd')]
    expect(guess(some)).toEqual({ jobs: [], others: ['b', 'a', 'd', 'c'] })
  })
  test('a job that needs others does not run after a failure: such pushes say nothing about it', () => {
    const good = () => run('lint', 'build')
    const failed = (): RunFields => ({ jobs: [{ name: 'docs' }, { name: 'lint', result: 'failure' }] })
    const stopped = (): RunFields => ({ jobs: [{ name: 'lint', result: 'cancelled' }] })
    const some = [...Array.from({ length: 10 }, good), failed(), failed(), stopped()]
    expect(guess(some)).toEqual({ jobs: ['build', 'lint'], others: ['docs'] })
    // with fewer than ten pushes without a failure all of them count
    expect(guess(some.slice(1))).toEqual({ jobs: ['lint'], others: ['build', 'docs'] })
  })
  test('neither do pushes with a run without jobs, for example because nobody approved it', () => {
    const good = () => run('lint', 'build')
    const some = (fields: RunFields) => [...Array.from({ length: 10 }, good), { jobs: [], ...fields }, run('docs')]
    const without = { jobs: ['build', 'lint'], others: ['docs'] }
    expect(guess(some({}))).toEqual(without)
    expect(guess(some({ done: false }))).toEqual(without)
    expect(guess(some({ done: false, jobs: [{ name: 'lint' }] }))).toEqual(without)
    expect(guess(some({ cancelled: true }))).toEqual(without)
    // 1.6: GitHub did not show all of its jobs
    expect(guess(some({ unread: { from: MONDAY, to: MONDAY }, jobs: [{ name: 'lint' }] }))).toEqual(without)
    // but a run that was skipped, or all of its jobs, is an answer
    expect(guess(some({ skipped: true }))).toEqual({ jobs: [], others: ['build', 'lint', 'docs'] })
    expect(guess(some({ skips: [{}] }))).toEqual({ jobs: [], others: ['build', 'lint', 'docs'] })
  })
  test('neither do pushes that started only workflows which seldom run on a new branch', () => {
    const opened = (i: number): RunFields => ({ branch: `b${i}`, ...run('test') })
    const closed = (i: number): RunFields => ({ branch: `b${i}`, workflowId: 20, ...run('cleanup') })
    const pullRequests = (count: number) => Array.from({ length: count }, (_, i) => i)
    const some = pullRequests(12).flatMap((i) => [opened(i), closed(i)])
    expect(guess(some)).toEqual({ jobs: ['test'], others: ['cleanup'] })
    // a failure or two change nothing: the others are still ten
    const failed: RunFields = { branch: 'b0', jobs: [{ result: 'failure' }] }
    expect(guess([failed, failed, ...some])).toEqual({ jobs: ['test'], others: ['cleanup'] })
    // with fewer than ten of them a failure counts, but a closed pull request does not
    expect(guess([...some.slice(0, 18), failed])).toEqual({ jobs: ['test'], others: ['cleanup'] })
    // at least half of the new branches are enough
    const half = pullRequests(10).map((i): RunFields => ({ branch: `b${i}`, workflowId: i < 5 ? 10 : 20 }))
    expect(guess(half)).toEqual({ jobs: ['test'], others: [] })
    // a new workflow is soon in most of the new branches
    const old = pullRequests(300).map((i): RunFields => ({ branch: `old${i}`, workflowId: 30, ...run('unit') }))
    expect(guess([...old, ...pullRequests(50).flatMap((i) => [opened(i), closed(i)])])).toEqual({
      jobs: ['test'],
      others: ['cleanup'],
    })
  })
  describe('neither do pushes that started only quicker workflows than their branch had before', () => {
    /** One workflow for each job, a day after the other for every branch. */
    const started = (i: number, later: number, minutes: Record<string, number>, event = 'pull_request'): RunFields[] =>
      Object.entries(minutes).map(([name, length]) => {
        const created = MONDAY + i * DAY + later * MINUTE
        const push = 1000 * i + 10 * later
        const place = { id: push + name.length, push, branch: `b${i}`, event, workflowId: 20 + name.length }
        return { ...place, created, jobs: [{ name, ended: created + length * MINUTE }] }
      })
    const branches = (count: number) => Array.from({ length: count }, (_, i) => i)
    test('a check of the title runs again after every edit', () => {
      const opened = (i: number) => started(i, 0, { lint: 2, title: 0.2, 'all tests': 20 })
      const edited = (i: number) => [30, 31].flatMap((later) => started(i, later, { title: 0.2 }))
      const all = { jobs: ['all tests', 'lint', 'title'], others: [] }
      expect(guess(branches(12).flatMap((i) => [...opened(i), ...edited(i)]))).toEqual(all)
      // however many edits there are, the newest 100 others are looked at
      const old = branches(5).flatMap((i) => started(i, 0, { unit: 9 }))
      const newer = branches(95).flatMap((i) => [...opened(i + 5), ...edited(i + 5)])
      expect(guess([...old, ...newer])).toEqual({ ...all, others: ['unit'] })
    })
    test('the tests run for the push, and the pull request is opened later and only gets a label', () => {
      const pushed = (i: number) => started(i, 0, { lint: 2, 'all tests': 20 }, 'push')
      const opened = (i: number) => started(i, 10, { label: 0.2 }, 'pull_request_target')
      const some = branches(12).flatMap((i) => [...pushed(i), ...opened(i)])
      expect(guess(some)).toEqual({ jobs: ['all tests', 'lint'], others: [] })
      // a new commit starts all of them
      const both = (i: number) => [
        ...started(i, 60, { lint: 2, 'all tests': 20 }, 'push'),
        ...started(i, 60, { label: 0.2 }),
      ]
      expect(guess([...some, ...both(3)])).toEqual({ jobs: ['all tests', 'label', 'lint'], others: [] })
    })
  })
  test('jobs that did not run, and other repositories, do not count', () => {
    const history = aHistory([{ jobs: [{}, { name: 'gate', started: null }] }, { repository: 1, ...run('other') }])
    expect(guessDoneWhen(history, 0)).toEqual({ jobs: ['test'], others: [] })
    expect(guess([])).toEqual({ jobs: [], others: [] })
  })
  test('the jobs of all runs of a push belong together', () => {
    const runs = [
      { push: 1, ...run('test') },
      { push: 1, ...run('lint') },
      { push: 3, ...run('test', 'lint') },
    ]
    expect(guess(runs)).toEqual({ jobs: ['lint', 'test'], others: [] })
  })
  test('only the newest 100 pushes: jobs get new names', () => {
    const old = Array.from({ length: 300 }, () => run('test'))
    const later = (count: number) => Array.from({ length: count }, () => run('unit'))
    expect(guess([...old, ...later(100)])).toEqual({ jobs: ['unit'], others: [] })
    expect(guess([...old, ...later(89)])).toEqual({ jobs: [], others: ['unit', 'test'] })
  })
  test('a job that runs only for the push to the branch of a pull request', () => {
    const push = { push: 1, event: 'push', ...run('test') }
    expect(guess([push, { push: 1, jobs: [], skips: [{}] }]).jobs).toEqual(['test'])
  })
  test('nothing is guessed from runs an hour apart that are repeated', () => {
    expect(guess([{ attempt: 2, created: MONDAY + HOUR }])).toEqual({ jobs: [], others: [] })
  })
})
