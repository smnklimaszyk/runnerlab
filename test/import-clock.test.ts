import { afterEach, describe, expect, test, vi } from 'vitest'
import { runImport } from '../src/cli/import.ts'
import { EXIT } from '../src/cli/problems.ts'
import { company, NOW, savedOf, SHOP, truthOf } from './truth.ts'
import { aWorld, contentOf, type TestOptions, type TestWorld } from './world.ts'

const HOUR = 3_600_000
const DAY = 24 * HOUR

afterEach(() => {
  vi.restoreAllMocks()
})

describe('the clock of this computer is wrong', () => {
  /** `ahead`: so much more it shows than the clock of GitHub. */
  const wrong = (ahead: number, options: Partial<TestOptions> = {}): TestWorld => {
    const world = aWorld(company, { now: NOW, ...options })
    world.clock.ahead = ahead
    return world
  }

  test.each([
    ['60 days ahead', 60 * DAY],
    ['2 hours behind', -2 * HOUR],
  ])('%s: the import notes the time of GitHub', async (_, ahead) => {
    const world = wrong(ahead)
    expect(await runImport(world, ['acme/shop'], {})).toBe(EXIT.done)
    const { reads = [] } = contentOf(world.archive).get(SHOP) ?? {}
    expect(new Set(reads.map(({ at }) => at))).toEqual(new Set(['2026-12-30T14:00:00Z']))
    expect(reads.at(-1)?.to).toBe('2026-12-30T14:00:00Z')
    expect(savedOf(world, SHOP)).toEqual(truthOf(SHOP, NOW))
  })
  test('60 days ahead during a single import: the runs of the weeks after it are not left out', async () => {
    const first = wrong(60 * DAY)
    await runImport(first, ['acme/shop'], {})
    const later = NOW + 20 * DAY
    await runImport(aWorld(company, { now: later, like: first }), ['acme/shop'], {})
    expect(savedOf(first, SHOP)).toEqual(truthOf(SHOP, later))
  })
  test.each([
    ['2 hours ahead', 2 * HOUR],
    ['3 days behind', -3 * DAY],
  ])('%s: the import waits for the next hour of GitHub as with a right clock', async (_, ahead) => {
    const right = wrong(0, { limit: 100 })
    expect(await runImport(right, ['acme/shop'], {})).toBe(EXIT.done)
    expect(right.clock.now - NOW).toBeGreaterThan(2 * HOUR)
    const world = wrong(ahead, { limit: 100 })
    expect(await runImport(world, ['acme/shop'], {})).toBe(EXIT.done)
    expect(savedOf(world, SHOP)).toEqual(savedOf(right, SHOP))
    expect([world.requests.length, world.clock.now]).toEqual([right.requests.length, right.clock.now])
  })
  test('2 hours ahead: the time until the next try is right too', async () => {
    const world = wrong(2 * HOUR, {
      answers: [],
      fault: (_, count) => (count > 2 && count < 7 ? new Response('', { status: 502 }) : undefined),
    })
    await runImport(world, ['acme/shop'], {})
    // after the second one it asks for fewer rows
    expect(world.printed.err.match(/next try is in \d+ s/g)).toEqual([1, 1, 2].map((s) => `next try is in ${s} s`))
  })
  test('--from is compared with the time of GitHub', async () => {
    const world = wrong(-10 * DAY)
    expect(await runImport(world, ['acme/shop'], { from: '2026-12-28' })).toBe(EXIT.done)
    expect(savedOf(world, SHOP).runs.size).toBeGreaterThan(5)
  })
})

describe('the clock of this computer is set while the lists are read', () => {
  test.each([
    ['back by 30 seconds', -30_000],
    // a computer that slept
    ['on by 3 hours', 3 * HOUR],
  ])('%s: the import ends as always, with a sensible estimate', async (_, step) => {
    const world: TestWorld = aWorld(company, {
      now: NOW,
      fault: (_request, count) => {
        if (count === 2) world.clock.ahead += step
        return undefined
      },
    })
    expect(await runImport(world, ['acme/shop'], {})).toBe(EXIT.done)
    expect(world.printed.out).toMatch(
      /requests, one for every run that GitHub did not skip: (less than a|about 1) minute\./,
    )
    expect(savedOf(world, SHOP)).toEqual(truthOf(SHOP, NOW))
  })
})
