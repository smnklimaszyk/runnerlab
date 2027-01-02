import { describe, expect, test } from 'vitest'
import { aHistory, HOUR, MINUTE, MONDAY, type RunFields, SECOND } from '../../../test/history.ts'
import { findPushes } from './find.ts'
import { mergesOf, pushesOf } from './pushes.ts'

const ALWAYS = { from: -Infinity, to: Infinity }
const pushes = (runs: RunFields[], doneWhen: string[] | null = ['test'], during = ALWAYS) =>
  pushesOf(findPushes(aHistory(runs), [doneWhen, null]), during)
const minute = (minutes: number) => MONDAY + minutes * MINUTE
const ends = (minutes: number, name = 'test') => ({ name, ended: minute(minutes) })
const skipped = (minutes: number, name = 'test') => ({ name, at: minute(minutes) })
/** Why each push does not count, or the minutes that it took. */
const results = (runs: RunFields[], doneWhen?: string[]) =>
  pushes(runs, doneWhen).map(({ counts, created, ended }) => (ended === null ? counts : (ended - created) / MINUTE))

describe('2.6: pushes', () => {
  test('from the first run to the end of the last job in doneWhen', () => {
    const runs = [
      { id: 1, push: 1, created: MONDAY, jobs: [ends(7), ends(9), ends(30, 'slow but optional')] },
      { id: 2, push: 1, created: MONDAY + 5 * SECOND, workflowId: 20, jobs: [ends(8, 'lint')] },
    ]
    expect(pushes(runs)).toEqual([
      {
        repository: 0,
        id: 1,
        created: MONDAY,
        ended: minute(9),
        counts: true,
        had: ['test'],
        lacked: [],
        late: false,
        repeated: false,
      },
    ])
    expect(results(runs, ['test', 'slow but optional'])).toEqual([30])
  })
  test('a name without brackets stands for its family', () => {
    const runs = [{ jobs: [ends(3, 'test (1)'), ends(6, 'test (2)')] }]
    expect(results(runs)).toEqual([6])
    expect(results(runs, ['test (1)'])).toEqual([3])
  })
  test('only first attempts, only pull requests, no merge queue', () => {
    const runs: RunFields[] = [
      { id: 1 },
      { id: 1, attempt: 2 },
      { id: 2, event: 'pull_request_target' },
      { id: 3, event: 'push', branchKind: 'default' },
      { id: 4, event: 'schedule' },
      { id: 5, branchKind: 'merge queue' },
    ]
    expect(pushes(runs).map(({ id }) => id)).toEqual([1, 2])
  })
  test('without doneWhen pushes are found, but have no end', () => {
    expect(pushes([{ id: 1 }, { id: 2 }], null)).toMatchObject([
      { id: 1, ended: null, counts: 'nothing ran' },
      { id: 2, ended: null, counts: 'nothing ran' },
    ])
    expect(pushes([{ id: 1, event: 'push' }], null).map(({ id }) => id)).toEqual([1])
  })
  test('a push none of whose required jobs ran does not count', () => {
    const docs = { workflowId: 20, jobs: [ends(5, 'docs')] }
    expect(results([{}, docs])).toEqual([70 / 60, 'nothing ran'])
    expect(results([{ jobs: [{ started: null, result: 'failure' }] }])).toEqual(['nothing ran'])
  })
  test('a push with a cancelled job does not count', () => {
    expect(results([{ jobs: [{}, { result: 'cancelled' }] }])).toEqual(['cancelled'])
    expect(results([{ jobs: [{}, { result: 'cancelled', ready: null, started: null }] }])).toEqual(['cancelled'])
    // all of them at once, because of a newer push
    const both = ['test (1)', 'test (2)'].map((name) => ({ ...ends(5, name), result: 'cancelled' as const }))
    expect(results([{ jobs: both }])).toEqual(['cancelled'])
  })
  test('a cancelled job that is not required does not matter', () => {
    expect(results([{ jobs: [ends(4), { name: 'lint', result: 'cancelled' }] }])).toEqual([4])
  })
  describe('with a gate job: it needs all others and runs in any case', () => {
    const stopped = { ...ends(3), result: 'cancelled' } as const
    const gate = (start: number, result: 'success' | 'failure' = 'failure') => ({
      ...ends(start + 1, 'gate'),
      started: minute(start),
      result,
    })
    const run = (...jobs: RunFields['jobs'] & object): RunFields => ({ created: MONDAY, jobs })
    test.each([
      ['fails after the others were stopped', run(stopped, gate(3.1)), 'cancelled'],
      ['succeeds after that', run(stopped, gate(3.1, 'success')), 'cancelled'],
      ['begins in the same moment', run(stopped, gate(3)), 'cancelled'],
      ['and GitHub calls the run cancelled', { ...run(stopped, gate(3.1)), cancelled: true }, 'cancelled'],
      ['had begun before', run(stopped, gate(2.9)), 3.9],
      ['nothing was stopped', run(ends(3), gate(3.1)), 4.1],
      // 2.4
      ['a failure stopped the others', run({ ...ends(2, 'lint'), result: 'failure' }, stopped, gate(3.1)), 4.1],
    ])('%s', (_, fields, result) => {
      expect(results([fields], ['gate'])).toEqual([result])
    })
  })
  test('a push that has not ended', () => {
    expect(results([{ jobs: [{}, { ended: null, open: 'in_progress' }] }])).toEqual(['not ended'])
    // GitHub says that it is completed, but not when
    expect(results([{ jobs: [{}, { ended: null }] }])).toEqual(['not ended'])
  })
  test('every repository by itself, in the order of creation', () => {
    const history = aHistory([
      { id: 1, repository: 1, jobs: [ends(2, 'ci')] },
      { id: 2 },
      { id: 3, repository: 1, jobs: [ends(3, 'ci')] },
    ])
    expect(
      pushesOf(findPushes(history, [['test'], ['ci']]), ALWAYS).map(({ repository, id }) => [repository, id]),
    ).toEqual([
      [1, 1],
      [0, 2],
      [1, 3],
    ])
    const together = aHistory([
      { id: 5, created: MONDAY },
      { id: 4, created: MONDAY, repository: 1 },
    ])
    expect(pushesOf(findPushes(together, [['test'], ['test']]), ALWAYS).map(({ id }) => id)).toEqual([4, 5])
  })
})

describe('2.6: one push with several runs', () => {
  const first = { id: 1, push: 1, created: MONDAY }
  const second = { id: 2, push: 1, created: MONDAY + 20 * SECOND }
  test('a workflow that started twice, for example because of a label: the last run counts', () => {
    expect(
      results([
        { ...first, jobs: [{ result: 'cancelled' }] },
        { ...second, jobs: [ends(9)] },
      ]),
    ).toEqual([9])
    expect(
      results([
        { ...first, jobs: [ends(12)] },
        { ...second, jobs: [ends(9)] },
      ]),
    ).toEqual([9])
    const open = { ended: null, open: 'queued', started: null }
    expect(
      results([
        { ...first, jobs: [ends(3)] },
        { ...second, jobs: [open] },
      ]),
    ).toEqual(['not ended'])
  })
  test('but not a last run in which no required job ran', () => {
    const label = { ...second, jobs: [ends(1, 'label')], skips: [{}] }
    expect(results([{ ...first, jobs: [ends(9)] }, label])).toEqual([9])
    expect(results([{ ...first, jobs: [{ result: 'cancelled' }] }, label])).toEqual(['cancelled'])
    const neverStarted = { ...second, jobs: [{ result: 'failure' as const, started: null }] }
    expect(results([{ ...first, jobs: [ends(9)] }, neverStarted])).toEqual([9])
  })
  test('two workflows are two', () => {
    expect(
      results([
        { ...first, jobs: [ends(9)] },
        { ...second, workflowId: 20, jobs: [ends(4)] },
      ]),
    ).toEqual([9])
  })
  test('runs for the push to the branch belong to the pull request: some teams run the jobs only there', () => {
    const inPush = { ...first, event: 'push', jobs: [ends(9)] }
    const inRequest = { ...second, jobs: [], skips: [{}] }
    expect(results([inPush, inRequest])).toEqual([9])
    expect(results([inPush, { ...second, jobs: [ends(11)] }])).toEqual([11])
    // another pull request had the jobs, for example one of a fork
    const fork = { id: 7, created: MONDAY + HOUR, jobs: [{}] }
    const branch = { id: 8, event: 'push', created: MONDAY + HOUR }
    expect(pushes([inPush, inRequest, fork, branch]).map(({ id }) => id)).toEqual([1, 7])
  })
  test('the runs for `push` and for `pull_request` can stop each other: then the other one counts', () => {
    const stopped = { cancelled: true, jobs: [{ ...ends(1), result: 'cancelled' as const }] }
    const whole = { jobs: [ends(11)] }
    expect(
      results([
        { ...first, event: 'push', ...stopped },
        { ...second, ...whole },
      ]),
    ).toEqual([11])
    expect(
      results([
        { ...first, ...stopped },
        { ...second, event: 'push', ...whole },
      ]),
    ).toEqual([11])
    // before it had a job
    expect(
      results([
        { ...first, event: 'push', cancelled: true, jobs: [] },
        { ...second, ...whole },
      ]),
    ).toEqual([11])
    // a newer push stopped both
    expect(
      results([
        { ...first, event: 'push', ...stopped },
        { ...second, ...stopped },
      ]),
    ).toEqual(['cancelled'])
    // the other one can still end, or it is a run of another workflow, or it had none of these jobs
    const open = { jobs: [{ ended: null, open: 'queued', started: null }] }
    expect(
      results([
        { ...first, event: 'push', ...stopped },
        { ...second, ...open },
      ]),
    ).toEqual(['not ended'])
    expect(
      results([
        { ...first, event: 'push', ...stopped },
        { ...second, workflowId: 20, ...whole },
      ]),
    ).toEqual(['cancelled'])
    expect(
      results([
        { ...first, event: 'push', ...stopped },
        { ...second, jobs: [ends(2, 'label')] },
      ]),
    ).toEqual(['cancelled'])
    expect(
      results([
        { ...first, event: 'push', skipped: true, jobs: [] },
        { ...second, ...stopped },
      ]),
    ).toEqual(['cancelled'])
    // this is not said of two starts by the same event
    const waited = { cancelled: true, jobs: [{ started: null, ended: minute(3), result: 'cancelled' as const }] }
    expect(
      results([
        { ...first, event: 'push', ...waited },
        { ...second, ...whole },
      ]),
    ).toEqual([11])
    expect(
      results([
        { ...first, ...waited },
        { ...second, ...whole },
      ]),
    ).toEqual([11])
    expect(
      results([
        { ...first, ...whole },
        { ...second, ...waited },
      ]),
    ).toEqual(['cancelled'])
  })
  test('but not for a run whose place a later start took', () => {
    const lint = { id: 3, push: 1, created: MONDAY, workflowId: 20, jobs: [ends(1, 'lint')] }
    const stopped = { ...second, cancelled: true, jobs: [{ ...ends(5), result: 'cancelled' as const }] }
    expect(results([{ ...first, jobs: [ends(3)] }, stopped, lint], ['test', 'lint'])).toEqual(['cancelled'])
  })
  test('a run that somebody started by hand does not belong to it', () => {
    const byHand = { ...second, event: 'workflow_dispatch', jobs: [ends(30)] }
    expect(results([{ ...first, jobs: [ends(9)] }, byHand])).toEqual([9])
  })
  test('without pull request runs that have such a job: runs of pushes to other branches', () => {
    const runs: RunFields[] = [
      { id: 1, jobs: [ends(1, 'label')] },
      { id: 2, event: 'push' },
      { id: 3, event: 'push', branchKind: 'default' },
      { id: 4, event: 'push', branchKind: 'merge queue' },
    ]
    expect(pushes(runs).map(({ id }) => id)).toEqual([2])
    // a row of a skipped job is not enough
    expect(pushes([{ id: 1, jobs: [], skips: [{}] }, ...runs.slice(1)]).map(({ id }) => id)).toEqual([2])
  })
  describe('the trigger of their workflow changed, or somebody tried another one', () => {
    const counted = (...events: [string, RunFields?][]) => {
      const runs = events.map(([event, fields], i): RunFields => ({ id: i + 1, event, ...fields }))
      return pushes(runs).map(({ id, counts }) => (counts === true ? id : `${id} ${counts}`))
    }
    const toBranch: [string] = ['push']
    const request: [string] = ['pull_request']
    test('before the first pull request with such a job, and after the last one, pushes to branches count too', () => {
      expect(counted(toBranch, toBranch, request, request)).toEqual([1, 2, 3, 4])
      expect(counted(request, request, toBranch, toBranch)).toEqual([1, 2, 3, 4])
      expect(counted(toBranch, toBranch, request, toBranch)).toEqual([1, 2, 3, 4])
    })
    test('but not between them: many branches have no pull request yet', () => {
      expect(counted(toBranch, request, toBranch, request, toBranch)).toEqual([1, 2, 4, 5])
    })
    test('nor those without such a job, and other pull requests stay', () => {
      const docs = { workflowId: 30, jobs: [ends(1, 'docs')] }
      expect(counted(['push', docs], ['pull_request', docs], request, ['pull_request', docs], ['push', docs])).toEqual([
        '2 nothing ran',
        3,
        '4 nothing ran',
      ])
    })
  })
  test('if no run of a branch has such a job either, the pull requests stay, and none of them counts', () => {
    const runs: RunFields[] = [
      { id: 1, jobs: [ends(1, 'label')] },
      { id: 2, event: 'push', jobs: [ends(1, 'docs')] },
      { id: 3, event: 'merge_group', branchKind: 'merge queue' },
    ]
    expect(pushes(runs)).toMatchObject([{ id: 1, counts: 'nothing ran' }])
  })
})

describe('2.6: a required job that is not there', () => {
  test('was renamed: the time of the others would be too short', () => {
    const before = { jobs: [ends(1, 'lint'), ends(25, 'test (20)')] }
    const later = { created: MONDAY, jobs: [ends(1, 'lint'), ends(25, 'test (22)')] }
    expect(pushes([{ created: MONDAY, ...before }, later], ['lint', 'test (20)'])).toMatchObject([
      { counts: true, ended: minute(25), had: ['lint', 'test (20)'], lacked: [] },
      { counts: 'job missing', ended: null, had: ['lint'], lacked: ['test (20)'] },
    ])
    expect(results([before, later], ['lint', 'test'])).toEqual([25, 25])
  })
  test('is not needed if none of its workflows started', () => {
    const both = [
      { push: 1, created: MONDAY },
      { push: 1, created: MONDAY, workflowId: 20, jobs: [ends(30, 'e2e')] },
    ]
    const one = { created: MONDAY + HOUR, jobs: [ends(65)] }
    expect(pushes([...both, one], ['test', 'e2e'])).toMatchObject([
      { counts: true, ended: minute(30), had: ['test', 'e2e'], lacked: [] },
      { counts: true, ended: minute(65), had: ['test'], lacked: [] },
    ])
  })
  const known = { created: MONDAY - HOUR, jobs: [ends(-59, 'lint'), ends(-50)] }
  test.each([
    ['can still come', { done: false }, 'not ended'],
    ['was cancelled before GitHub made its row', { cancelled: true }, 'cancelled'],
    ['is missing in a run that has ended', {}, 'job missing'],
  ])('%s', (_, fields, reason) => {
    const run = { created: MONDAY, jobs: [ends(1, 'lint')], ...fields }
    expect(results([known, run], ['lint', 'test'])).toEqual([10, reason])
    // only the last one says something about the name
    expect(pushes([known, run], ['lint', 'test'])[1]?.lacked).toEqual(reason === 'job missing' ? ['test'] : [])
  })
  test('is missing in the first run of a push, and the others are there', () => {
    const without = { id: 5, push: 5, created: MONDAY, jobs: [ends(1, 'docs')] }
    const other = { id: 6, push: 5, created: MONDAY + SECOND, workflowId: 20, jobs: [ends(5)] }
    const before = [
      { id: 1, push: 1, created: MONDAY - HOUR, jobs: [ends(-59, 'lint')] },
      { id: 2, push: 1, created: MONDAY - HOUR, workflowId: 20, jobs: [ends(-50)] },
    ]
    expect(pushes([...before, without, other], ['lint', 'test'])).toMatchObject([
      { counts: true, lacked: [] },
      { counts: 'job missing', had: ['test'], lacked: ['lint'] },
    ])
  })
  test('is missing, but another job of the run had failed before the rest was cancelled (2.4)', () => {
    const failed = { ...ends(2, 'lint'), result: 'failure' } as const
    const stopped = { ...ends(3, 'docs'), result: 'cancelled' } as const
    const run = { created: MONDAY, cancelled: true, jobs: [failed, stopped] }
    expect(results([known, run], ['lint', 'test'])).toEqual([10, 2])
  })
  test('was skipped with its whole run, of which GitHub has no rows', () => {
    const lint = { id: 5, push: 5, created: MONDAY, workflowId: 20, jobs: [ends(1, 'lint')] }
    const run = { id: 6, push: 5, created: MONDAY, skipped: true, jobs: [] }
    expect(pushes([known, lint, run], ['lint', 'test'])[1]).toMatchObject({
      ended: minute(1),
      had: ['lint'],
      lacked: [],
    })
  })
  test('was skipped late with its whole run, and its rows are known because somebody repeated it', () => {
    const lint = { id: 5, push: 5, created: MONDAY, workflowId: 20, jobs: [ends(1, 'lint')] }
    const run = { id: 6, push: 5, created: MONDAY, skipped: true, jobs: [], skips: [{ name: 'test', at: minute(45) }] }
    expect(pushes([known, lint, run], ['lint', 'test'])[1]).toMatchObject({ ended: minute(1), late: false })
  })
  test('a second start that was skipped as a whole, for example for a label, says nothing about the first', () => {
    const label = { id: 6, push: 5, created: MONDAY + SECOND, skipped: true, jobs: [] }
    const start = (fields: RunFields) => [known, { id: 5, push: 5, created: MONDAY, ...fields }, label]
    expect(results(start({ jobs: [ends(1, 'lint')] }), ['lint', 'test'])).toEqual([10, 'job missing'])
    expect(results(start({ jobs: [], cancelled: true }), ['lint', 'test'])).toEqual([10, 'cancelled'])
    expect(results(start({ jobs: [], skipped: true }), ['lint', 'test'])).toEqual([10, 'nothing ran'])
  })
  describe('two workflows have it in other pushes', () => {
    const both = [
      { id: 1, push: 1, created: MONDAY - HOUR, jobs: [ends(-50)] },
      { id: 2, push: 1, created: MONDAY - HOUR, workflowId: 20, jobs: [ends(-50), ends(-59, 'lint')] },
    ]
    const later = (fields: RunFields) => [
      ...both,
      { id: 5, push: 5, created: MONDAY, workflowId: 20, jobs: [ends(1, 'lint')] },
      { id: 6, push: 5, created: MONDAY, jobs: [], ...fields },
    ]
    test('one was skipped as a whole: it is not needed', () => {
      expect(pushes(later({ skipped: true }), ['lint', 'test'])[1]).toMatchObject({ ended: minute(1), lacked: [] })
    })
    test('one has not ended: it can still come', () => {
      expect(pushes(later({ done: false }), ['lint', 'test'])[1]).toMatchObject({ counts: 'not ended', lacked: [] })
    })
  })
  describe('another workflow has a job of the same name, and that one ran', () => {
    const slow = { workflowId: 20, jobs: [ends(-40, 'build'), ends(-15)] }
    const both = [
      { id: 1, push: 1, created: MONDAY - HOUR, jobs: [ends(-50)] },
      { id: 2, push: 1, created: MONDAY - HOUR, ...slow },
    ]
    const build = [ends(3, 'build')]
    test.each<[string, RunFields, string | number]>([
      ['has no job, for example because of a mistake in the file', {}, 'no jobs'],
      ['was cancelled before it had a job', { cancelled: true }, 'cancelled'],
      ['was cancelled before this job', { cancelled: true, jobs: build }, 'cancelled'],
      ['has not ended', { done: false, jobs: build }, 'not ended'],
      ['was skipped as a whole, so it is not needed', { skipped: true }, 10],
      ['ended, and nobody can tell that its job is missing', { jobs: build }, 10],
    ])('but the slower one %s', (_, fields, result) => {
      const fast = { id: 5, push: 5, created: MONDAY, jobs: [ends(10)] }
      const other = { id: 6, push: 5, created: MONDAY, workflowId: 20, jobs: [], ...fields }
      expect(results([...both, fast, other])).toEqual([45, result])
    })
  })
  describe('its workflow ran without any job, for example because of a mistake in the file', () => {
    const lint = { id: 5, push: 5, created: MONDAY, workflowId: 20, jobs: [ends(1, 'lint')] }
    const empty = { id: 6, push: 5, created: MONDAY, jobs: [] }
    test('so nobody knows whether it has the job', () => {
      expect(pushes([known, lint, empty], ['lint', 'test'])[1]).toMatchObject({ counts: 'no jobs', lacked: [] })
      expect(results([known, { ...empty, push: 6 }], ['lint', 'test'])).toEqual([10, 'no jobs'])
      // it succeeded, and GitHub has deleted its jobs
      expect(results([known, lint, { ...empty, lost: true }], ['lint', 'test'])).toEqual([10, 'no jobs'])
    })
    test('also if another workflow that can have it ran without it', () => {
      const both = { created: MONDAY - 2 * HOUR, workflowId: 20, jobs: [ends(-119, 'lint'), ends(-110)] }
      expect(pushes([both, known, lint, empty], ['lint', 'test'])[2]).toMatchObject({ counts: 'no jobs', lacked: [] })
    })
    test('a skipped job is a row too', () => {
      const run = { ...empty, skips: [{ name: 'deploy' }] }
      expect(pushes([known, lint, run], ['lint', 'test'])[1]).toMatchObject({ counts: 'job missing', lacked: ['test'] })
    })
    test('a workflow that never has such a job does not matter', () => {
      const docs = { ...empty, push: 1, created: MONDAY - HOUR, workflowId: 30 }
      expect(results([{ ...known, push: 1 }, docs], ['lint', 'test'])).toEqual([10])
    })
  })
  describe('1.6: GitHub did not show all jobs of its run', () => {
    const lint = { id: 5, push: 5, created: MONDAY, workflowId: 20, jobs: [ends(1, 'lint')] }
    const unread = { id: 6, push: 5, created: MONDAY, unread: { from: MONDAY, to: MONDAY }, jobs: [] }
    test('none of them, or all but this one: nobody knows whether the others ran, and how long', () => {
      expect(pushes([known, lint, unread], ['lint', 'test'])[1]).toMatchObject({ counts: 'no jobs', lacked: [] })
      // the job that is there is one of a matrix
      const one = { ...unread, jobs: [ends(3, 'test (1)')] }
      expect(pushes([known, one], ['test'])[1]).toMatchObject({ counts: 'no jobs', had: ['test'] })
      const another = { ...unread, jobs: [ends(3, 'build')] }
      expect(pushes([known, lint, another], ['lint', 'test'])[1]).toMatchObject({ counts: 'no jobs', lacked: [] })
    })
    test('of a second start: that of the first one can be the wrong time', () => {
      const first = { id: 6, push: 5, created: MONDAY, jobs: [ends(3)] }
      const second = { ...unread, id: 7, created: MONDAY + SECOND }
      expect(results([known, lint, first, second], ['lint', 'test'])).toEqual([10, 'no jobs'])
    })
    test('a workflow that never has such a job does not matter', () => {
      const docs = { ...unread, workflowId: 30 }
      expect(
        results([known, lint, { ...lint, id: 7, workflowId: 10, jobs: [ends(3)] }, docs], ['lint', 'test']),
      ).toEqual([10, 3])
    })
  })
  test('only the merge queue has it, so a pull request does not need it', () => {
    const queue = { event: 'merge_group', branchKind: 'merge queue' as const, jobs: [ends(1), ends(40, 'e2e')] }
    const runs = [{ created: MONDAY, jobs: [ends(5)] }, queue]
    expect(results(runs, ['test', 'e2e'])).toEqual([5])
  })
  test('the reasons in their order', () => {
    const run = (...jobs: RunFields['jobs'] & object): RunFields => ({ created: MONDAY, jobs })
    const open = { name: 'lint', ended: null, open: 'in_progress' }
    const cancelled = { name: 'docs', result: 'cancelled' } as const
    const e2e = { workflowId: 20, jobs: [ends(1, 'e2e')] }
    const empty = (push: number): RunFields => ({ created: MONDAY + SECOND, push, workflowId: 20, jobs: [] })
    const all = [
      known,
      { ...e2e, created: MONDAY - HOUR },
      { ...run(open, cancelled), id: 5 },
      empty(5),
      { ...run(ends(1, 'lint'), cancelled), id: 7 },
      empty(7),
      { ...run(ends(1, 'lint'), ends(1, 'docs')), id: 9 },
      empty(9),
      { ...run(ends(1, 'lint'), ends(1, 'docs')), id: 11 },
    ]
    expect(results(all, ['lint', 'docs', 'test', 'e2e']).slice(2)).toEqual([
      'not ended',
      'cancelled',
      'no jobs',
      'job missing',
    ])
  })
})

describe('2.6: a required job that was skipped', () => {
  test('is done at that moment: a job that needs a failed one', () => {
    const failed = { ...ends(12, 'unit'), result: 'failure' } as const
    const run = { jobs: [ends(1, 'lint'), failed], skips: [skipped(12, 'build')] }
    expect(pushes([run], ['lint', 'build'])).toMatchObject([{ ended: minute(12), had: ['lint', 'build'], lacked: [] }])
  })
  test('nothing but skipped jobs is no pull request that counts', () => {
    expect(results([{ jobs: [ends(1, 'docs')], skips: [{}] }])).toEqual(['nothing ran'])
  })
  const all = { created: MONDAY - HOUR, jobs: [ends(-59, 'lint'), ends(-40, 'test (20)')] }
  test('the row of a skipped matrix stands for each of its jobs, but does not prove that there is one of this name', () => {
    const docsOnly = { created: MONDAY, jobs: [ends(1, 'lint')], skips: [skipped(0, 'test (${{ matrix.node }})')] }
    expect(pushes([all, docsOnly], ['lint', 'test (20)'])[1]).toMatchObject({
      ended: minute(1),
      had: ['lint'],
      lacked: [],
    })
    const failed = { ...ends(12, 'unit'), result: 'failure' } as const
    const afterFailure = {
      ...docsOnly,
      jobs: [ends(1, 'lint'), failed],
      skips: [skipped(12, 'test (${{ matrix.node }})')],
    }
    expect(results([all, afterFailure], ['lint', 'test (20)'])).toEqual([20, 12])
  })
  test.each([
    ['unit / test', 'unit (20) / test', 'unit (${{ matrix.node }})'],
    ['Test unit', 'Test unit (Node 20)', 'Test ${{ matrix.suite }} (Node ${{ matrix.node }})'],
  ])('the row of a skipped matrix also stands for the family "%s"', (family, name, row) => {
    const runs: RunFields[] = [
      { created: minute(-60), jobs: [ends(-59, 'lint'), ends(-40, name)] },
      { created: MONDAY, jobs: [{ ...ends(2, 'lint'), result: 'failure' }], skips: [skipped(2, row)] },
    ]
    expect(results(runs, ['lint', family])).toEqual([20, 2])
  })
  test('it does not stand for a job that was skipped in every other run too', () => {
    const jobs = [ends(1, 'lint')]
    const never = { created: MONDAY - HOUR, jobs: [ends(-59, 'lint')], skips: [skipped(-59, 'test (20)')] }
    const docsOnly = { created: MONDAY, jobs, skips: [skipped(0, 'test (${{ matrix.node }})')] }
    expect(results([never, docsOnly], ['lint', 'test (20)'])).toEqual([1, 'job missing'])
  })
  test('a row that was there beside the job itself belongs to another job', () => {
    const publish = skipped(0, '${{ matrix.target }}')
    const renamed = { created: MONDAY, jobs: [ends(1, 'lint'), ends(25, 'test (22)')], skips: [publish] }
    expect(results([{ ...all, skips: [publish] }, renamed], ['lint', 'test (20)'])).toEqual([20, 'job missing'])
  })
  describe('a row that has only an expression as its name fits every job', () => {
    const publish = skipped(24, '${{ matrix.target }}')
    test('but it says nothing about the jobs of other workflows', () => {
      const images = { push: 1, workflowId: 20, created: MONDAY, jobs: [ends(25, 'build')], skips: [publish] }
      expect(results([{ push: 1, created: MONDAY, jobs: [ends(10)] }, images])).toEqual([10])
    })
    test('so a job of a new workflow is still missing', () => {
      const place = (i: number) => ({ push: 2 * i + 1, created: minute(i), number: i + 1, branch: String(i) })
      const runs = [0, 1, 2, 3, 4, 5].flatMap((i): RunFields[] => [
        { ...place(i), id: 2 * i + 1, jobs: [{ name: 'lint' }], skips: [{ name: '${{ matrix.target }}' }] },
        ...(i < 3 ? [] : [{ ...place(i), id: 2 * i + 2, number: i - 2, workflowId: 20, jobs: [{ name: 'e2e' }] }]),
      ])
      const counts = pushes(runs, ['lint', 'e2e']).map((push) => push.counts)
      expect(counts).toEqual(['job missing', 'job missing', 'job missing', true, true, true])
    })
  })
  test('several jobs of one family, of which each pull request skips some or all', () => {
    const run = (jobs: RunFields['jobs'] & object, ...names: string[]): RunFields => ({
      created: MONDAY,
      jobs: [ends(1, 'lint'), ...jobs],
      skips: names.map((name) => skipped(0, name)),
    })
    const runs = [
      run([ends(9, 'test (web)')], 'test (api)'),
      run([ends(12, 'test (api)')], 'test (web)'),
      run([], 'test (web)', 'test (api)'),
    ]
    expect(pushes(runs, ['lint', 'test']).map(({ ended, had }) => [ended, had])).toEqual([
      [minute(9), ['lint', 'test']],
      [minute(12), ['lint', 'test']],
      [minute(1), ['lint', 'test']],
    ])
  })
  test('several calls of one workflow: the row of the one that was skipped belongs to it and not to the other', () => {
    const run = (jobs: RunFields['jobs'] & object, ...names: string[]): RunFields => ({
      created: MONDAY,
      jobs: [ends(1, 'lint'), ...jobs],
      skips: names.map((name) => skipped(0, name)),
    })
    const runs = [
      run([ends(9, 'build (web) / docker')], 'build (api)'),
      run([ends(12, 'build (api) / docker')], 'build (web)'),
      run([], 'build (web)', 'build (api)'),
    ]
    expect(results(runs, ['lint', 'build / docker'])).toEqual([9, 12, 1])
  })
  describe('in a run that was cancelled', () => {
    const run = (cancelledAt: number | null, ...more: RunFields['jobs'] & object): RunFields => ({
      created: MONDAY,
      cancelled: true,
      jobs: [
        ends(1, 'lint'),
        ...(cancelledAt === null ? [] : [{ ...ends(cancelledAt, 'e2e'), result: 'cancelled' as const }]),
        ...more,
      ],
      skips: [skipped(2)],
    })
    test.each([
      ['more than 5 minutes before the first job was stopped: it was skipped for another reason', 7.1, 2],
      ['within 5 minutes before: perhaps because of that', 7, 'cancelled'],
      ['after it', 1.5, 'cancelled'],
      ['no job was stopped', null, 'cancelled'],
    ])('%s', (_, cancelledAt, result) => {
      expect(results([run(cancelledAt)], ['lint', 'test'])).toEqual([result])
    })
    test('the first job that was stopped counts, and one of several skipped jobs is enough', () => {
      const later = { ...ends(12, 'docs'), result: 'cancelled' as const }
      expect(results([run(7, later)], ['lint', 'test'])).toEqual(['cancelled'])
      const two = { ...run(20), skips: [skipped(2), skipped(19, 'deploy')] }
      expect(results([two], ['lint', 'test', 'deploy'])).toEqual(['cancelled'])
    })
    test('the row of a skipped matrix is judged like that of its job', () => {
      const matrix = (cancelledAt: number) => ({
        ...run(cancelledAt),
        skips: [skipped(2, 'test (${{ matrix.node }})')],
      })
      expect(results([all, matrix(7.1), matrix(7)], ['lint', 'test (20)'])).toEqual([20, 2, 'cancelled'])
    })
    test('2.4: because another job had failed', () => {
      const failed = { ...ends(1.5, 'unit'), result: 'failure' as const }
      expect(results([run(2, failed)], ['lint', 'test'])).toEqual([2])
    })
  })
})

describe('2.6: a push that started only quicker workflows than its branch before', () => {
  const MINUTES = new Map([
    ['ci', 20],
    ['e2e', 40],
    ['deploy', 40],
    ['lint', 1],
    ['title', 0.2],
  ])
  const PART = 'only some'
  type Words = [branch: string | null, minutes: number, ...workflows: string[]]
  /** One push for every row: its branch, its time, and its workflows, if need be with a word about the run. */
  const runsOf = (rows: readonly Words[]) =>
    rows.flatMap(([branch, time, ...workflows], i) =>
      workflows.map((words, j): RunFields => {
        const [name = '', about] = words.split(', ')
        const place = { id: 10 * i + j + 1, push: 10 * i + 1, branch, created: minute(time), number: 99 }
        const job = ends(time + (MINUTES.get(name) ?? 0), name)
        return {
          ...place,
          workflowId: [...MINUTES.keys()].indexOf(name) + 20,
          event: about === 'push' ? 'push' : 'pull_request',
          jobs: [job],
          ...(about === 'skipped' && { skipped: true, jobs: [] }),
          ...(about === 'cancelled' && {
            cancelled: true,
            jobs: [{ ...job, ended: minute(time), result: 'cancelled' }],
          }),
          ...(about === 'failed' && { jobs: [{ ...job, ended: minute(time), result: 'failure' }] }),
        }
      }),
    )
  const judged = (...rows: Words[]) => results(runsOf(rows), [...MINUTES.keys()])

  test('somebody edited the title, once or several times', () => {
    expect(judged(['a', 0, 'ci', 'title'], ['a', 30, 'title'], ['a', 31, 'title'])).toEqual([20, PART, PART])
    // not even the check of the title ended
    expect(judged(['a', 0, 'ci', 'title'], ['a', 30, 'title, cancelled'])).toEqual([20, PART])
  })
  test('a label started a workflow again in which another one skips all of its jobs', () => {
    expect(judged(['a', 0, 'ci', 'title'], ['a', 30, 'ci, skipped', 'title'])).toEqual([20, PART])
  })
  test('a new commit starts all of them again', () => {
    expect(judged(['a', 0, 'ci', 'title'], ['a', 30, 'ci', 'title'])).toEqual([20, 20])
  })
  test('a quicker workflow that only runs when a pull request is opened is not missed', () => {
    expect(judged(['a', 0, 'ci', 'title'], ['a', 30, 'ci'])).toEqual([20, 20])
    // neither is one that takes as long
    expect(judged(['a', 0, 'e2e', 'deploy'], ['a', 50, 'e2e'])).toEqual([40, 40])
  })
  test('only the same branch tells it, and only for seven days', () => {
    expect(judged(['a', 0, 'ci', 'title'], ['b', 30, 'title'])).toEqual([20, 0.2])
    expect(judged([null, 0, 'ci', 'title'], [null, 30, 'title'])).toEqual([20, 0.2])
    const week = 7 * 24 * 60
    expect(judged(['a', 0, 'ci', 'title'], ['a', week, 'title'])).toEqual([20, PART])
    expect(judged(['a', 0, 'ci', 'title'], ['a', week + 1 / 60, 'title'])).toEqual([20, 0.2])
    // it is the last push that ran the slower workflow, whatever else came after it or was missing in it
    const again: Words[] = [
      ['a', 0, 'ci'],
      ['a', 30, 'ci'],
      ['a', 60, 'title'],
      ['a', week + 30, 'title'],
    ]
    expect(judged(...again)).toEqual([20, 20, PART, PART])
    const fewer: Words[] = [
      ['a', 0, 'e2e', 'ci'],
      ['a', week, 'ci', 'title'],
      ['a', 2 * week, 'title'],
    ]
    expect(judged(...fewer)).toEqual([40, PART, PART])
  })
  test('how long a workflow takes is the middle value of its runs that were not cancelled', () => {
    const before: Words[] = [
      ['x', -90, 'ci', 'lint'],
      ['y', -60, 'ci', 'lint'],
    ]
    // here it failed at once
    expect(judged(...before, ['a', 0, 'ci, failed', 'lint'], ['a', 30, 'lint'])).toEqual([20, 20, 1, PART])
    const stopped: Words[] = ['p', 'q', 'r', 's'].map((branch, i) => [branch, i - 30, 'ci, cancelled'])
    expect(judged(...before, ...stopped, ['a', 0, 'ci', 'lint'], ['a', 30, 'lint']).slice(-2)).toEqual([20, PART])
  })
  describe('with workflows that run for the event `push`', () => {
    test('the pull request was opened later than two minutes after the push', () => {
      const before: Words = ['b', -60, 'ci, push', 'lint']
      const opened: Words[] = [
        ['a', 0, 'ci, push'],
        ['a', 10, 'lint'],
      ]
      expect(judged(before, ...opened)).toEqual([20, PART])
      expect(judged(before, ...opened, ['a', 60, 'ci, push', 'lint'])).toEqual([20, PART, 20])
    })
    test('there GitHub only compares the new changes, so a commit can need fewer of them', () => {
      expect(judged(['a', 0, 'e2e, push', 'lint'], ['a', 50, 'ci, push', 'lint'])).toEqual([40, 20])
      const fewer: Words[] = [
        ['a', 0, 'e2e, push', 'lint'],
        ['a', 50, 'lint'],
      ]
      expect(judged(...fewer)).toEqual([40, PART])
      // any run for `push` shows that it was a commit
      const place = { id: 19, push: 11, branch: 'a', created: minute(50), workflowId: 5, event: 'push' }
      expect(results([...runsOf(fewer), { ...place, jobs: [ends(51, 'docs')] }], [...MINUTES.keys()])).toEqual([40, 1])
      // but not fewer of those that run for the pull request
      expect(judged(['a', 0, 'lint, push', 'e2e'], ['a', 50, 'lint, push'], ['a', 60, 'lint, push', 'ci'])).toEqual([
        40,
        PART,
      ])
    })
  })
  test('a push that ran none of them is another case', () => {
    const closed = { id: 99, push: 99, branch: 'a', created: minute(30), workflowId: 5, jobs: [ends(31, 'clean up')] }
    expect(results([...runsOf([['a', 0, 'ci']]), closed], ['ci'])).toEqual([20, 'nothing ran'])
  })
  test('such pushes say nothing about a new workflow', () => {
    const old = Array.from({ length: 12 }, (_, i): Words => [`old ${i}`, i, 'ci', 'title'])
    const edited = (i: number): Words[] => [20, 21, 22].map((time) => [`new ${i}`, 60 * i + time, 'title'])
    const later = [1, 2, 3].flatMap((i): Words[] => [[`new ${i}`, 60 * i, 'ci', 'title', 'e2e'], ...edited(i)])
    const runs = runsOf([...old, ...later]).map((run, i) => (run.workflowId === 21 ? { ...run, number: i % 2 } : run))
    const answers = results(runs, [...MINUTES.keys()])
    expect(answers.slice(0, 12)).toEqual(old.map(() => 'job missing'))
    expect(answers.slice(12)).toEqual([1, 2, 3].flatMap(() => [40, PART, PART, PART]))
  })
  test('nor about a deleted one', () => {
    const twelve = Array.from({ length: 12 }, (_, i) => i)
    const opened = twelve.map((i): Words => [`old ${i}`, i, 'ci, push', 'lint'])
    const openedLater = twelve.flatMap((i): Words[] => [
      [`new ${i}`, 60 * i + 60, 'ci, push'],
      [`new ${i}`, 60 * i + 70, 'lint'],
    ])
    const all = pushes(runsOf([...opened, ...openedLater]), ['ci', 'lint'])
    expect(all.map(({ counts }) => counts)).toEqual([...twelve.map(() => true), ...twelve.map(() => PART)])
    expect(all.flatMap(({ lacked }) => lacked)).toEqual([])
  })
})

describe('2.6: a workflow file that was added or deleted', () => {
  /**
   * One push for every sign. A letter is the branch of a push that ran lint and the workflow of e2e, and a point is a
   * push that ran only lint. A colon is one that ran only another workflow. The same happens at a comma because the pull
   * request of the push before was closed. The answer has a dash if lint or e2e was missing.
   */
  const judged = (signs: string, firstNumber = 1, fields: RunFields = {}, names = ['lint', 'e2e']): string => {
    const first = signs.search(/\w/)
    const runs = signs.split('').flatMap((sign, i): RunFields[] => {
      const before = signs.slice(0, i + 1).replaceAll(',', '')
      const branch = /\w$/.test(before) ? before.slice(-1) : `other ${before.length}`
      const push = { push: 2 * i + 1, created: minute(i), branch }
      const lint = { number: 3 + i, jobs: [{ name: 'lint' }] }
      const other = { number: 3 + i, workflowId: 30, jobs: [{ name: 'clean up' }] }
      const e2e = { number: firstNumber + i - first, workflowId: 20, jobs: [{ name: 'e2e' }], ...fields }
      return [
        { id: 2 * i + 1, ...push, ...(/[,:]/.test(sign) ? other : lint) },
        ...(/\w/.test(sign) ? [{ id: 2 * i + 2, ...push, ...e2e }] : []),
      ]
    })
    const answer = new Map<string | true, string>([['job missing', '-']])
    return pushes(runs, names)
      .map(({ counts }, i) => answer.get(counts) ?? (counts === true || counts === 'nothing ran' ? signs[i] : '?'))
      .join('')
  }
  const none = (count: number) => '.'.repeat(count)
  const missing = (count: number) => '-'.repeat(count)

  test('new: the pushes before it ran without its jobs', () => {
    expect(judged(`${none(30)}abcab`)).toBe(`${missing(30)}abcab`)
    expect(judged(`${none(30)}a`)).toBe(`${missing(30)}a`)
    // GitHub had deleted the first run
    expect(judged(`${none(30)}abcab`, 2)).toBe(`${missing(30)}abcab`)
  })
  test('it had runs before the history begins, so it is not new', () => {
    expect(judged(`${none(30)}abcab`, 3)).toBe(`${none(30)}abcab`)
  })
  describe('an older file that starts to run for pull requests is new for them', () => {
    const e2e = (i: number, fields: RunFields = {}): RunFields => ({
      id: 2 * i + 2,
      push: 2 * i + 1,
      created: minute(i),
      branch: String(i),
      number: 400 + i,
      workflowId: 20,
      jobs: [{ name: 'e2e' }],
      ...fields,
    })
    const judge = (from: number, ...others: RunFields[]) => {
      const lint = Array.from({ length: 15 }, (_, i) =>
        e2e(i, { id: 2 * i + 1, workflowId: 10, jobs: [{ name: 'lint' }] }),
      )
      const later = Array.from({ length: 15 - from }, (_, i) => e2e(from + i))
      const counts = pushes([...lint, ...later, ...others], ['lint', 'e2e']).map((push) => push.counts)
      return counts.filter((why) => why === 'job missing').length
    }
    const nightly = { id: 900, push: 900, number: 300, event: 'schedule', branchKind: 'default' } as const
    test('because an older run by a schedule is saved', () => {
      expect(judge(10)).toBe(0)
      expect(judge(10, e2e(0, nightly))).toBe(10)
      expect(judge(10, e2e(0, { ...nightly, branchKind: 'merge queue', event: 'merge_group' }))).toBe(10)
    })
    test('not if its first run for a pull request is older', () => {
      expect(judge(10, e2e(0), e2e(1, nightly))).toBe(0)
    })
  })
  test('new, with a `paths` filter: pushes do not need it from the second branch on', () => {
    expect(judged(`${none(20)}a.bc.d..ef`)).toBe(`${missing(20)}a-bc.d..ef`)
  })
  test('new, and tried for a long time on the branch on which somebody wrote it', () => {
    expect(judged('......t....t...t.......t...t....abc')).toBe('------t----t---t-------t---t----abc')
  })
  test('new after two branches had tried it: it begins where at least half of the next ten pushes ran it', () => {
    expect(judged('.t....u.........abcdefghijklmn')).toBe('-t----u---------abcdefghijklmn')
    expect(judged('.t....u.........abc')).toBe('.t....u.........abc')
  })
  test('deleted: more than ten pushes since its last run, and it had run in at least half of more than ten', () => {
    expect(judged(`abcdefghijk${none(11)}`, 3)).toBe(`abcdefghijk${missing(11)}`)
    expect(judged(`abcdefghijk${none(10)}`, 3)).toBe(`abcdefghijk${none(10)}`)
    expect(judged(`abcdefghij${none(11)}`, 3)).toBe(`abcdefghij${none(11)}`)
    expect(judged(`.a.b.c.d.e.f${none(11)}`, 3)).toBe(`.a.b.c.d.e.f${missing(11)}`)
    expect(judged(`..a.b.c.d.e.f${none(11)}`, 3)).toBe(`..a.b.c.d.e.f${none(11)}`)
  })
  test('not deleted: it ran in every push until somebody gave it a `paths` filter, and since then seldom', () => {
    const seldom = `${none(9)}a`
    const filtered = `${'abcdefghij'.repeat(4)}${seldom}${seldom}`
    expect(judged(`${filtered}${none(15)}`, 3)).toBe(`${filtered}${none(15)}`)
    // at least a third of the twenty pushes up to its last run shows that it was deleted
    const often = (count: number) => `${'abcdefghij'.repeat(4)}${none(20 - count)}${'klmnopq'.slice(0, count)}`
    expect(judged(`${often(7)}${none(11)}`, 3)).toBe(`${often(7)}${missing(11)}`)
    expect(judged(`${often(6)}${none(11)}`, 3)).toBe(`${often(6)}${none(11)}`)
  })
  test('new, and deleted later', () => {
    expect(judged(`${none(30)}abcdefghijklmn${none(11)}`)).toBe(`${missing(30)}abcdefghijklmn${missing(11)}`)
    // also if there were many more pushes after it than with it
    expect(judged(`${none(30)}abcdefghijklmn${none(90)}`)).toBe(`${missing(30)}abcdefghijklmn${missing(90)}`)
    // since the second branch ran it there were eleven pushes with it here, and ten there
    expect(judged(`${none(30)}abcdefghijkl${none(60)}`)).toBe(`${missing(30)}abcdefghijkl${missing(60)}`)
    expect(judged(`${none(30)}abcdefghijk${none(60)}`)).toBe(`${none(30)}abcdefghijk${none(60)}`)
  })
  test.each([
    ['in the middle', `..a.......b.....ccccc.......d.........${none(20)}`],
    ['in the newest pushes', '..a.......b.............ccccc'],
    ['in the oldest pushes', `aaaaa${none(40)}`],
    ['nearly in the oldest pushes', `.....aaaaa${none(40)}`],
  ])('a `paths` filter that seldom fits takes no push away, also with five runs in a row %s', (_, signs) => {
    expect(judged(signs)).toBe(signs)
  })
  describe('pushes that ran no workflow with a required job', () => {
    const many = 'abcdefghijk'
    const closed = (signs: string) => signs.replaceAll(/./g, '$&,,')
    test('because a pull request was closed: they say nothing about the workflows of the others', () => {
      expect(judged(closed('...abcd'))).toBe('---------a--b,,c,,d,,')
      expect(judged(closed('...abcd'), 3)).toBe(closed('...abcd'))
      expect(judged(closed(`${many}${none(11)}`), 3)).toBe(`${closed(many).slice(0, -2)}${missing(35)}`)
      expect(judged(closed(`${many}${none(10)}`), 3)).toBe(closed(`${many}${none(10)}`))
    })
    test('because it needs none of them: neither do these', () => {
      expect(judged('.::.::.::a::b::c::d::')).toBe('---------a--b::c::d::')
    })
    test.each([[['lint', 'e2e']], [['e2e']]])('%s: many closed one after the other say nothing either', (names) => {
      const evening = `${many}${','.repeat(30)}`
      expect(judged(evening, 3, {}, names)).toBe(evening)
    })
    test.each([[['lint', 'e2e']], [['e2e']]])(
      '%s: but on new branches they show that all files were replaced',
      (names) => {
        expect(judged(`${many}${':'.repeat(11)}`, 3, {}, names)).toBe(`${many}${missing(11)}`)
        expect(judged(`${many}${':'.repeat(10)}`, 3, {}, names)).toBe(`${many}${':'.repeat(10)}`)
        // the pull request of branch a is older, and its file still exists
        const after = (count: number) => `${many}:::::a${':'.repeat(count)}`
        expect(judged(after(10), 3, {}, names)).toBe(after(10))
        expect(judged(after(11), 3, {}, names)).toBe(`${after(0)}${missing(11)}`)
      },
    )
    describe('without another workflow with a required job', () => {
      const only = (signs: string, firstNumber: number) => judged(signs, firstNumber, {}, ['e2e'])
      test('only the first push of every branch tells whether it was deleted', () => {
        expect(only(`${many}${none(11)}`, 3)).toBe(`${many}${missing(11)}`)
        expect(only(`${none(30)}${many}lmn${none(11)}`, 1)).toBe(`${none(30)}${many}lmn${missing(11)}`)
        const seldom = `aaaa..bbbb...cccc..dddd...${none(11)}`
        expect([only(seldom, 1), only(seldom, 3)]).toEqual([seldom, seldom])
      })
      test('no time was too short before it was added: none of the required jobs ran then', () => {
        expect(only(`${none(30)}${many}`, 1)).toBe(`${none(30)}${many}`)
      })
    })
  })
  test('whatever became of its runs: only a push without a run of it is missing it', () => {
    expect(judged(`${none(3)}abc`, 1, { skipped: true, jobs: [] })).toBe('...abc')
    const ofFirst = (fields: RunFields) => {
      const lint = [1, 2, 3].map((id): RunFields => ({ id, number: id, jobs: [{ name: 'lint' }] }))
      const e2e = [4, 5, 6].map((id): RunFields => ({ id, number: id, workflowId: 20, jobs: [{ name: 'e2e' }] }))
      const first = { id: 7, push: 1, number: 1, workflowId: 20, created: MONDAY, jobs: [], ...fields }
      return results([...lint, ...e2e, first], ['lint', 'e2e'])[0]
    }
    expect(ofFirst({ cancelled: true })).toBe('cancelled')
    expect(ofFirst({ done: false })).toBe('not ended')
  })
  test('several workflows have the job: run number 1 or 2 of each must be saved', () => {
    const before = (lowest: number) => {
      const place = (i: number) => ({ push: 2 * i + 1, created: minute(i), branch: String(i) })
      const lint = Array.from({ length: 16 }, (_, i): RunFields => ({
        id: 2 * i + 1,
        ...place(i),
        jobs: [{ name: 'lint' }],
      }))
      const e2e = [10, 11, 12, 13, 14, 15].map((i): RunFields => {
        const workflow = i % 2 === 0 ? { workflowId: 20, number: i - 9 } : { workflowId: 30, number: lowest + i - 11 }
        return { id: 2 * i + 2, ...place(i), ...workflow, jobs: [{ name: 'e2e' }] }
      })
      return pushes([...lint, ...e2e], ['lint', 'e2e'])[0]?.counts
    }
    expect([before(1), before(2), before(3)]).toEqual(['job missing', 'job missing', true])
  })
  test('its job moved to another file and kept the name, so nothing is missing', () => {
    const run = (i: number): RunFields => ({
      number: (i % 20) + 1,
      workflowId: i < 20 ? 20 : 30,
      jobs: [{ name: 'e2e' }],
    })
    const runs = Array.from({ length: 40 }, (_, i) => run(i))
    expect(results(runs, ['e2e'])).toEqual(runs.map(() => 70 / 60))
  })
  describe('its job moved to another file, and its old workflow still runs for the other jobs', () => {
    /** The first ten pushes ran lint and e2e in one workflow. Since then every third one runs e2e in another workflow. */
    const runs = Array.from({ length: 20 }, (_, i): RunFields[] => {
      const place = { push: 2 * i + 1, created: minute(i), number: 50 + i, branch: String(i) }
      const both = [{ name: 'lint' }, { name: 'e2e' }]
      return [
        { ...place, id: 2 * i + 1, jobs: i < 10 ? both : both.slice(0, 1) },
        ...(i < 10 || i % 3 > 0 ? [] : [{ ...place, id: 2 * i + 2, number: i, workflowId: 20, jobs: [both[1] ?? {}] }]),
      ]
    }).flat()
    const missingIn = (from: number, to = 20, more: RunFields[] = []) =>
      pushes([...runs, ...more], ['lint', 'e2e'], { from: minute(from), to: minute(to) }).flatMap(
        ({ counts, created }) => (counts === true ? [] : `${(created - MONDAY) / MINUTE} ${counts}`),
      )
    const without = [10, 11, 13, 14, 16, 17, 19].map((i) => `${i} job missing`)
    test('the days of the report tell which workflow has it', () => {
      expect(missingIn(10)).toEqual([])
      expect(missingIn(9)).toEqual(without)
      expect(missingIn(0, 10)).toEqual(without)
    })
    test('if nothing on these days had it, all days before and after tell it', () => {
      expect(missingIn(10, 12)).toEqual(without)
    })
    test('only the merge queue has it on these days: pull requests do not need it any more', () => {
      const state = {
        event: 'merge_group',
        branchKind: 'merge queue' as const,
        workflowId: 30,
        jobs: [{ name: 'e2e' }],
      }
      expect(missingIn(10, 12, [{ ...state, id: 901, created: minute(11) }])).toEqual([])
      // but if it ran the old workflow, pull requests still need the job from there
      expect(missingIn(10, 12, [{ ...state, id: 901, created: minute(11), workflowId: 10 }])).toEqual(without)
    })
  })
  test('2.7: the merge queue by itself', () => {
    const state = (i: number, fields: RunFields): RunFields => ({
      push: 2 * i + 1,
      created: minute(i),
      event: 'merge_group',
      branchKind: 'merge queue',
      ...fields,
    })
    const states = [0, 1, 2, 3, 4].flatMap((i): RunFields[] => [
      state(i, { id: 2 * i + 1, jobs: [{ name: 'lint' }] }),
      ...(i < 3 ? [] : [state(i, { id: 2 * i + 2, number: i - 2, workflowId: 20, jobs: [{ name: 'e2e' }] })]),
    ])
    const requests = [5, 6].map((i): RunFields => ({ id: 2 * i + 1, created: minute(i), jobs: [{ name: 'lint' }] }))
    const found = findPushes(aHistory([...states, ...requests]), [['lint', 'e2e'], null])
    expect(mergesOf(found, ALWAYS).map(({ counts }) => counts)).toEqual([
      'job missing',
      'job missing',
      'job missing',
      true,
      true,
    ])
    expect(pushesOf(found, ALWAYS).map(({ counts }) => counts)).toEqual([true, true])
  })
  describe('2.7: a workflow that moved between the pull requests and the merge queue', () => {
    const request = { branchKind: 'other' } as const
    const state = { event: 'merge_group', branchKind: 'merge queue' } as const
    const nightly = { event: 'schedule', branchKind: 'default' } as const
    const minutes = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i)
    /** One run of a workflow every minute. */
    const everyMinute = (name: string, kind: RunFields, from: number, to: number): RunFields[] =>
      minutes(from, to).map((i) => {
        const push = 6 * i + 2 * [request, state, nightly].findIndex((one) => one === kind) + 1
        const place = { push, created: minute(i), number: i - from + 1, branch: `${kind.branchKind} ${i}` }
        const isE2e = name === 'e2e'
        return { ...kind, ...place, id: isE2e ? push + 1 : push, workflowId: isE2e ? 20 : 10, jobs: [{ name }] }
      })
    const withoutJob = (kind: RunFields, runs: RunFields[], during = ALWAYS) =>
      (kind === state ? mergesOf : pushesOf)(findPushes(aHistory(runs), [['lint', 'e2e'], null]), during).flatMap(
        ({ created, counts }) => (counts === true ? [] : (created - MONDAY) / MINUTE),
      )
    test.each([
      ['from the pull requests into the merge queue', request, state],
      ['from the merge queue into the pull requests', state, request],
    ])('%s: its file was not deleted', (_, kind, other) => {
      const before = [...everyMinute('lint', kind, 0, 32), ...everyMinute('e2e', kind, 0, 12)]
      expect(withoutJob(kind, before)).toEqual(minutes(12, 32))
      expect(withoutJob(kind, [...before, ...everyMinute('e2e', other, 12, 32)])).toEqual([])
      // its last run is the last one of both
      expect(withoutJob(kind, [...before, ...everyMinute('e2e', other, 12, 22)])).toEqual([])
      expect(withoutJob(kind, [...before, ...everyMinute('e2e', other, 12, 21)])).toEqual(minutes(21, 32))
    })
    test('runs by a schedule do not count, so a file that is only kept for them is deleted', () => {
      const before = [...everyMinute('lint', request, 0, 32), ...everyMinute('e2e', request, 0, 12)]
      expect(withoutJob(request, [...before, ...everyMinute('e2e', nightly, 0, 32)])).toEqual(minutes(12, 32))
    })
    test('but it is new where it did not run before', () => {
      const both = [request, state].flatMap((kind) => everyMinute('lint', kind, 0, 32))
      const runs = [...both, ...everyMinute('e2e', state, 0, 32), ...everyMinute('e2e', request, 12, 32)]
      expect([withoutJob(request, runs), withoutJob(state, runs)]).toEqual([minutes(0, 12), []])
    })
    test.each([
      ['lint', 'e2e'],
      ['e2e', 'lint'],
    ])('only the others ran lint on the days of the report, and %s ran here before %s did', (old, added) => {
      const states = [...everyMinute(old, state, 0, 12), ...everyMinute(added, state, 6, 12)]
      const days = { from: minute(20), to: minute(32) }
      expect(withoutJob(state, [...states, ...everyMinute('lint', request, 20, 32)], days)).toEqual(minutes(0, 6))
    })
  })
})

describe('2.6: a run that began late, for example after an approval', () => {
  const late = (...runs: RunFields[]) => pushes(runs, ['test', 'lint'])[0]?.late
  const waited = (minutes: number, name = 'test') => ({ name, ready: minute(minutes) })
  test('its first job was created more than ten minutes after the push', () => {
    expect(late({ created: MONDAY, jobs: [waited(10)] })).toBe(false)
    expect(late({ created: MONDAY, jobs: [waited(10.1), waited(12, 'docs')] })).toBe(true)
    expect(late({ created: MONDAY, jobs: [waited(10.1), waited(0, 'docs')] })).toBe(false)
    expect(late({ created: MONDAY, jobs: [waited(10.1)], skips: [skipped(0, 'docs')] })).toBe(false)
    expect(late({ created: MONDAY, jobs: [waited(10.1), { name: 'docs', ready: null, started: null }] })).toBe(true)
  })
  test('one of several runs is enough, but it needs a required job, that ran or was skipped', () => {
    const first = { id: 1, push: 1, created: MONDAY, jobs: [waited(0)] }
    const second = { id: 2, push: 1, created: MONDAY, workflowId: 20 }
    expect(late(first, { ...second, jobs: [waited(11, 'lint')] })).toBe(true)
    expect(late(first, { ...second, jobs: [waited(11, 'docs')] })).toBe(false)
    expect(late(first, { ...second, jobs: [], skips: [skipped(11, 'lint')] })).toBe(true)
    // the time of a pull request begins with the push, not with this run
    expect(late(first, { ...second, created: minute(1), jobs: [waited(10.5, 'lint')] })).toBe(true)
  })
  test('not one whose place a later start took', () => {
    const first = { id: 1, push: 1, created: MONDAY, jobs: [waited(11)] }
    expect(late(first, { id: 2, push: 1, created: minute(1), jobs: [waited(1)] })).toBe(false)
  })
})

describe('2.4: cancelled after a failure', () => {
  const failed = { name: 'lint', result: 'failure', ended: MONDAY + MINUTE } as const
  const cancelled = (seconds: number) => ({ result: 'cancelled', ended: MONDAY + MINUTE + seconds * SECOND }) as const
  test.each([
    [0, true],
    [120, true],
    [121, 'cancelled'],
    [-1, 'cancelled'],
  ])('%d s after another job of the run had failed: %s', (seconds, counts) => {
    expect(pushes([{ jobs: [ends(1), failed, cancelled(seconds)] }])[0]?.counts).toBe(counts)
  })
  test('a failure in another run is no reason', () => {
    const other = { push: 1, workflowId: 20, jobs: [failed] }
    expect(results([other, { push: 1, jobs: [ends(1), cancelled(5)] }])).toEqual(['cancelled'])
  })
})

describe('2.7: merge queue', () => {
  const queue = { branchKind: 'merge queue', event: 'merge_group' } as const
  const merges = (runs: RunFields[], doneWhen: string[] | null = ['test', 'lint']) =>
    mergesOf(findPushes(aHistory(runs), [doneWhen, ['ci']]), ALWAYS)
  test('all runs of one merge are one, from the first run to the last required job', () => {
    const runs = [
      { ...queue, id: 1, push: 1, created: MONDAY, jobs: [ends(4), ends(40, 'optional')] },
      { ...queue, id: 2, push: 1, created: MONDAY + SECOND, workflowId: 20, jobs: [ends(12, 'lint')] },
      { ...queue, id: 3, push: 1, event: 'push', created: MONDAY + SECOND, jobs: [ends(1, 'links')] },
    ]
    expect(merges(runs)).toEqual([
      {
        repository: 0,
        id: 1,
        created: MONDAY,
        ended: minute(12),
        counts: true,
        had: ['test', 'lint'],
        lacked: [],
        late: false,
        repeated: false,
      },
    ])
  })
  test('the same reasons not to count as for a pull request, no repeated attempts, no pull requests', () => {
    const runs: RunFields[] = [
      { ...queue, jobs: [{}, { name: 'lint', result: 'cancelled' }] },
      { ...queue, jobs: [{}] },
      { ...queue, workflowId: 20, jobs: [ends(3, 'optional')] },
      { ...queue, jobs: [{ ended: null, open: 'in_progress' }] },
      { ...queue, attempt: 2 },
      {},
      { ...queue, repository: 1, jobs: [ends(9, 'ci')] },
    ]
    expect(merges(runs).map(({ repository, counts }) => [repository, counts])).toEqual([
      [0, 'cancelled'],
      [0, 'job missing'],
      [0, 'nothing ran'],
      [0, 'not ended'],
      [1, true],
    ])
    expect(merges([{ ...queue }], null)).toMatchObject([{ ended: null }])
  })
  test('a gate job that began after the others were stopped (2.6)', () => {
    const stopped = { name: 'unit', result: 'cancelled', ended: minute(3) } as const
    const gate = { ...ends(4), started: minute(3.1), result: 'failure' } as const
    expect(merges([{ ...queue, created: MONDAY, jobs: [stopped, gate] }], ['test'])[0]?.counts).toBe('cancelled')
  })
})
