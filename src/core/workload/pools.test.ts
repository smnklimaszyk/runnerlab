import { describe, expect, test } from 'vitest'
import { aHistory, aPool, type JobFields, MINUTE, MONDAY, SECOND } from '../../../test/history.ts'
import type { PoolSettings } from '../contract.ts'
import { assignPools } from './pools.ts'

const ALWAYS = { from: 0, to: Infinity }

/** The names of the pools in which the jobs end up. */
function places(pools: PoolSettings[], jobs: JobFields[], perRun = false, during = ALWAYS) {
  const history = perRun ? aHistory(jobs.map((job) => ({ jobs: [job] }))) : aHistory([{ jobs }])
  const { pools: found, of } = assignPools(history, pools, during)
  return of.map((place) => found[place]?.names.join('+') || found[place]?.kind)
}
const sizes = [
  { labels: ['linux', 'self-hosted', 'small', 'x64'], perServer: 2 },
  { labels: ['small'], perServer: 6 },
]

describe('2.8: the pool of a job', () => {
  test('a pool takes the jobs whose labels it has all', () => {
    const pools = [aPool({ name: 'linux', labels: ['linux', 'self-hosted', 'x64'] })]
    const jobs = [['linux'], ['self-hosted', 'x64'], ['gpu', 'linux'], ['linux', 'self-hosted', 'x64']]
    expect(
      places(
        pools,
        jobs.map((labels) => ({ labels })),
      ),
    ).toEqual(['linux', 'linux', 'no pool', 'linux'])
  })
  test('with slots of several sizes one of them must fit', () => {
    const pools = [aPool({ name: 'two sizes', sizes })]
    const jobs = [['linux', 'self-hosted'], ['small'], ['self-hosted', 'small'], ['gpu', 'linux']]
    expect(
      places(
        pools,
        jobs.map((labels) => ({ labels })),
      ),
    ).toEqual(['two sizes', 'two sizes', 'two sizes', 'no pool'])
  })
  test("GitHub's standard runners are a pool of their own, whatever the labels say", () => {
    expect(places([aPool({ labels: ['ubuntu-latest'] })], [{ where: 'github', labels: ['ubuntu-latest'] }])).toEqual([
      'github',
    ])
  })
  test('larger runners of GitHub belong to the pool with their labels', () => {
    const pool = aPool({ name: 'big', kind: 'github', labels: ['ubuntu-16-cores'] })
    expect(places([pool], [{ where: 'larger', labels: ['ubuntu-16-cores'] }])).toEqual(['big'])
  })
  test('a runner that looks like one of GitHub but is not named like one fits no pool', () => {
    expect(places([aPool({})], [{ where: 'unclear' }])).toEqual(['no pool'])
  })
  test('a job without labels at all fits no pool', () => {
    expect(places([aPool({})], [{ labels: [] }])).toEqual(['no pool'])
  })
  test('a pool that is given by its runner group', () => {
    const pool = aPool({ name: 'builders', sizes: [], group: 'big ones' })
    const jobs = [{ group: 'big ones' }, { group: 'default' }, { group: 'big ones', labels: ['group:big ones'] }]
    expect(places([pool], jobs)).toEqual(['builders', 'no pool', 'builders'])
  })
  test('a runner group among the labels', () => {
    expect(places([aPool({ labels: ['group:big ones', 'linux'] })], [{ labels: ['group:big ones'] }])).toEqual(['own'])
  })
})

describe('2.8: pools that share jobs', () => {
  const a = aPool({ name: 'a', labels: ['linux', 'x64'] })
  const b = aPool({ name: 'b', labels: ['gpu', 'linux'] })
  const c = aPool({ name: 'c', labels: ['mac'] })
  const named = (pool: PoolSettings, ...patterns: string[]) => ({
    ...pool,
    runnerNames: new Map([['server', patterns]]),
  })
  const jobs = [
    { labels: ['linux'], runner: 'a-1' },
    { labels: ['x64'], runner: 'a-1' },
    { labels: ['linux'], runner: 'b-7' },
    { labels: ['mac'], runner: 'm' },
  ]
  test('count as one if nobody says in which of them a job ran', () => {
    expect(places([a, b, c], jobs)).toEqual(['a+b', 'a+b', 'a+b', 'c'])
    expect(places([c, a, b], jobs)).toEqual(['a+b', 'a+b', 'a+b', 'c'])
  })
  test('also over a third one that shares jobs with both', () => {
    const [x, y, z] = ['x', 'y', 'z'].map((name) => aPool({ name, labels: [name, ...(name === 'z' ? ['y'] : ['x'])] }))
    if (!x || !y || !z) throw new Error('no pools')
    const each = [{ labels: ['x'] }, { labels: ['y'] }, { labels: ['z'] }]
    expect(places([c, x, y, z], each)).toEqual(['x+y+z', 'x+y+z', 'x+y+z'])
    expect(places([c, x, z, y], each)).toEqual(['x+z+y', 'x+z+y', 'x+z+y'])
  })
  test('stay apart if no job may use both', () => {
    expect(places([a, b, c], [{ labels: ['x64'] }, { labels: ['gpu'] }])).toEqual(['a', 'b'])
  })
  test('runnerNames tell them apart', () => {
    expect(places([named(a, 'a-*'), named(b, 'b-*'), c], jobs)).toEqual(['a', 'a', 'b', 'c'])
  })
  test('a name that fits no pattern belongs to the one pool without patterns', () => {
    expect(places([named(a, 'a-*'), b, c], jobs)).toEqual(['a', 'a', 'b', 'c'])
  })
  test('one job that cannot be told joins them', () => {
    expect(places([named(a, 'a-*'), named(b, 'b-*'), c], [...jobs, { labels: ['linux'], runner: 'x' }])).toEqual([
      'a+b',
      'a+b',
      'a+b',
      'c',
      'a+b',
    ])
  })
  describe('a job that cannot be told joins them', () => {
    const [both, x] = [[named(a, 'a-*'), named(b, 'b-*'), c], { labels: ['linux'], runner: 'x' }]
    /** It was ready at once, began after 10 s and ran for a minute. */
    const joined = (from: number, to: number) =>
      places(both, [x, ...jobs], false, { from: MONDAY + from * SECOND, to: MONDAY + to * SECOND }).at(-4)
    test.each([
      ['it ended before the first day of the report', 70, 100, 'a'],
      ['or after it began', 69, 100, 'a+b'],
      ['it was ready after the last day', -100, 0, 'a'],
      ['or before it ended', -100, 1, 'a+b'],
    ])('%s', (_, from, to, place) => {
      expect(joined(from, to)).toBe(place)
    })
    test('only those in which it can have run', () => {
      const [x1, y, z] = ['1', '2', '3'].map((name) => aPool({ name, labels: ['linux', `only ${name}`] }))
      if (!x1 || !y || !z) throw new Error('no pools')
      const unknown = { labels: ['linux'], runner: 'x' }
      // the name fits no pattern, so the job did not run in the first pool
      expect(places([named(x1, '1-*'), y, z], [unknown, { labels: ['only 1'] }])).toEqual(['2+3', '1'])
      expect(places([named(x1, '1-*'), y], [unknown, { labels: ['only 1'] }])).toEqual(['2', '1'])
    })
  })
  test('* stands for any characters, all others for themselves', () => {
    const pools = [named(a, 'ci.1-*-x'), b]
    const runners = ['ci.1-7-x', 'ciX1-7-x', 'ci.1-7-xy', 'pre ci.1-7-x']
    expect(
      places(
        pools,
        runners.map((runner) => ({ labels: ['linux'], runner })),
      ),
    ).toEqual(['a', 'b', 'b', 'b'])
  })
})

describe('2.8: a job without a runner', () => {
  const pools = [aPool({ name: 'a', labels: ['linux', 'x64'] }), aPool({ name: 'b', labels: ['gpu', 'linux'] })]
  const patterns = pools.map((pool) => ({ ...pool, runnerNames: new Map([['s', [`${pool.name}-*`]]]) }))
  const waiting: JobFields = { labels: ['linux'], started: null }
  const inA: JobFields = { labels: ['linux'], runner: 'a-1' }
  const inB: JobFields = { labels: ['linux'], runner: 'b-1' }
  const other = { name: 'other' }
  const github: JobFields = { where: 'github', labels: ['ubuntu-latest'] }
  test('goes where the last job with its name and its labels ran before it, or the first one after it', () => {
    const jobs = [waiting, inB, inB, waiting, inA, { ...inB, ...other }, waiting, { ...waiting, ...other }, inB]
    expect(places(patterns, jobs, true)).toEqual(['b', 'b', 'b', 'b', 'a', 'b', 'a', 'b', 'b'])
  })
  test('in the time after a move to other runners: the labels are new', () => {
    const own: JobFields = { labels: ['gpu'] }
    const jobs = [github, github, github, { ...own, started: null }, own, { ...github, started: null }]
    expect(places(patterns, jobs, true)).toEqual(['github', 'github', 'github', 'b', 'b', 'github'])
  })
  test('or else where a job of another name with its labels ran', () => {
    const jobs = [{ ...github, ...other }, { ...inB, ...other }, { ...github, started: null }, waiting, inA]
    expect(places(patterns, jobs.slice(0, 4), true)).toEqual(['github', 'b', 'github', 'b'])
    // the same name comes first, also if it ran only later
    expect(places(patterns, jobs, true)).toEqual(['github', 'b', 'github', 'a', 'a'])
  })
  test('GitHub does not say for which runner group it waited, so its name tells it', () => {
    const builders = [aPool({ name: 'builders', sizes: [], group: 'big ones' })]
    const ran = { labels: ['group:big ones'], group: 'big ones' }
    const never = { labels: [], group: null, started: null }
    expect(places(builders, [ran, never, { ...never, ...other }])).toEqual(['builders', 'builders', 'no pool'])
  })
  test('a job of which nobody knows where it ran tells nothing', () => {
    expect(places(patterns, [inB, { labels: ['linux'], where: 'unclear' }, waiting], true).at(-1)).toBe('b')
    // it fits both pools, but it ran before the report
    const before = { from: MONDAY + 3 * MINUTE, to: Infinity }
    expect(places(patterns, [inB, { labels: ['linux'], runner: 'x' }, waiting], true, before)).toEqual(['b', 'a', 'b'])
    // in the report it joins them
    expect(places(patterns, [inB, { labels: ['linux'], runner: 'x' }, waiting], true).at(-1)).toBe('a+b')
  })
  test('looks first at its own workflow, and every repository has its own', () => {
    const history = aHistory([
      { jobs: [inA] },
      { workflow: '.github/workflows/nightly.yml', jobs: [inB, inB] },
      { repository: 1, jobs: [inB, inB, waiting] },
      { jobs: [waiting] },
    ])
    const { pools: found, of } = assignPools(history, patterns, ALWAYS)
    expect(of.map((place) => found[place]?.names[0])).toEqual(['a', 'b', 'b', 'b', 'b', 'b', 'a'])
  })
  test('goes by its labels alone if no job with them ever ran', () => {
    expect(places(patterns, [{ labels: ['gpu'], started: null }])).toEqual(['b'])
    expect(places(patterns, [{ labels: ['windows'], started: null }])).toEqual(['no pool'])
    // it fits both, but does not join them
    expect(
      places(patterns, [
        { ...waiting, ...other },
        { labels: ['gpu'], runner: 'b-1' },
      ]),
    ).toEqual(['a', 'b'])
  })
  test('of a name that every object has', () => {
    for (const name of ['constructor', '__proto__', 'toString']) {
      expect(places(patterns, [{ name, labels: ['x64'], started: null }])).toEqual(['a'])
    }
  })
})
