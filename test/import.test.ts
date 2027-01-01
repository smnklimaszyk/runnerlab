import { readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { runImport } from '../src/cli/import.ts'
import { EXIT } from '../src/cli/problems.ts'
import { API, company, isAboutJobs, NOW, savedOf, SHOP, truthOf } from './truth.ts'
import { aWorld, contentOf, textsIn } from './world.ts'

const HOUR = 3_600_000
const DAY = 24 * HOUR

describe('what is saved', () => {
  test('every run and every job that GitHub has', async () => {
    const world = aWorld(company, { now: NOW })
    expect(await runImport(world, ['acme/shop', 'acme/api'], {})).toBe(EXIT.done)
    for (const repository of [SHOP, API]) {
      const truth = truthOf(repository, NOW)
      expect(truth.runs.size).toBeGreaterThan(150)
      expect(savedOf(world, repository)).toEqual(truth)
    }
  })

  test('a second import asks for no job again, and a skipped run costs no request', async () => {
    const first = aWorld(company, { now: NOW })
    await runImport(first, ['acme/shop'], {})
    const truth = truthOf(SHOP, NOW)
    const skipped = [...truth.runs.values()].filter(({ conclusion }) => conclusion === 'skipped').length
    expect(skipped).toBeGreaterThan(50)
    expect(first.requests.filter(isAboutJobs)).toHaveLength(truth.runs.size - skipped)

    const second = aWorld(company, { now: NOW, like: first })
    await runImport(second, ['acme/shop'], {})
    const open = [...truth.runs.values()].filter(({ status }) => status !== 'completed').length
    expect(second.requests.filter(isAboutJobs)).toHaveLength(open)
    expect(savedOf(second, SHOP)).toEqual(truth)
  })

  test('a run in progress is asked again, and its old rows do not win', async () => {
    const running = company.runs.findLast((run) => run.repository === SHOP && run.created < NOW)
    const now = (running?.attempts[0]?.jobs[0]?.start ?? 0) + 60_000
    const first = aWorld(company, { now })
    await runImport(first, ['acme/shop'], {})
    const open = [...savedOf(first, SHOP).jobs.values()].filter(({ status }) => status !== 'completed')
    expect(open.length).toBeGreaterThan(0)
    const second = aWorld(company, { now: now + 5 * HOUR, like: first })
    await runImport(second, ['acme/shop'], {})
    expect(savedOf(second, SHOP)).toEqual(truthOf(SHOP, now + 5 * HOUR))
  })

  test('runs that were repeated weeks later, with one import a month', async () => {
    const late = company.runs.find(
      (run) => run.repository === SHOP && (run.attempts[1]?.started ?? 0) > run.created + 5 * DAY,
    )
    const now = (late?.created ?? 0) + DAY
    const later = now + 31 * DAY
    const truth = truthOf(SHOP, later)
    const attempts = [truthOf(SHOP, now), truth].map(({ runs }) => runs.get(late?.id ?? 0)?.['run_attempt'])
    expect(attempts).toEqual([1, 2])
    const first = aWorld(company, { now })
    await runImport(first, ['acme/shop'], {})
    const second = aWorld(company, { now: later, like: first })
    expect(await runImport(second, ['acme/shop'], {})).toBe(EXIT.done)
    expect(savedOf(second, SHOP)).toEqual(truth)
  })

  test('--from and --to are days in the time zone of this computer', async () => {
    const world = aWorld(company, { now: NOW })
    await runImport(world, ['acme/shop'], { from: '2026-12-01', to: '2026-12-07' })
    const [from, to] = [Date.parse('2026-12-01T00:00:00+01:00'), Date.parse('2026-12-08T00:00:00+01:00')]
    const expected = company.runs.filter((r) => r.repository === SHOP && r.created >= from && r.created < to)
    expect(new Set(savedOf(world, SHOP).runs.keys())).toEqual(new Set(expected.map(({ id }) => id)))
    const reads = contentOf(world.archive)
      .get(SHOP)
      ?.reads.map((read) => [read.from, read.to])
    expect(reads).toEqual([
      ['2026-11-30T23:00:00Z', '2026-12-01T00:00:00Z'],
      ['2026-12-01T00:00:00Z', '2026-12-07T23:00:00Z'],
    ])
  })
  test('or in that of runnerlab.yml', async () => {
    const world = aWorld(company, { now: NOW })
    writeFileSync(path.join(world.folder, 'runnerlab.yml'), 'version: 1\ntimeZone: America/New_York\n')
    await runImport(world, ['acme/shop'], { from: '2026-12-02', to: '2026-12-02' })
    // `hidden` is only there if runs are missing
    const repository = { id: SHOP, name: 'acme/shop', private: true }
    expect(contentOf(world.archive).get(SHOP)?.reads).toEqual([
      { at: '2026-12-30T14:00:00Z', from: '2026-12-02T05:00:00Z', to: '2026-12-03T05:00:00Z', repository },
    ])
  })

  test('two imports at once', async () => {
    const [one, two] = [aWorld(company, { now: NOW }), aWorld(company, { now: NOW })]
    const other = { ...two, archive: one.archive, env: { ...two.env, RUNNERLAB_ARCHIVE: one.archive } }
    const codes = await Promise.all([runImport(one, ['acme/api'], {}), runImport(other, ['acme/api'], {})])
    expect(codes).toEqual([EXIT.done, EXIT.done])
    expect(savedOf(one, API)).toEqual(truthOf(API, NOW))
  })

  test('nothing about people', async () => {
    const world = aWorld(company, { now: NOW })
    await runImport(world, ['acme/shop', 'acme/api'], {})
    const all = textsIn(world.archive).map(({ text }) => text)
    expect(all.length).toBeGreaterThan(3)
    for (const text of all) for (const secret of company.personal) if (text.includes(secret)) throw new Error(secret)
  })

  test('what is in a damaged file is read again', async () => {
    const world = aWorld(company, { now: NOW })
    await runImport(world, ['acme/api'], {})
    const month = path.join(world.archive, 'v1/github/github.com/43/2026-10')
    const [file = ''] = readdirSync(month)
    writeFileSync(path.join(month, file), 'broken')
    const again = aWorld(company, { now: NOW, like: world })
    await runImport(again, ['acme/api'], {})
    expect(savedOf(again, API)).toEqual(truthOf(API, NOW))
    expect(again.printed.err).toContain(file)
  })
})
