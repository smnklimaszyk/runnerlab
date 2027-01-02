import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import * as fc from 'fast-check'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { diskError, onEvery } from '../../test/disk.ts'
import { aJob, aRead, aRun } from '../../test/rows.ts'
import type { StoredJob, StoredRead, StoredRow, StoredRun } from '../core/contract.ts'
import {
  betterJob,
  betterRun,
  merge,
  openArchive,
  type Place,
  putAside,
  readMonths,
  readReads,
  repositoriesIn,
  type RunWithJobs,
  save as saveWith,
} from './archive.ts'
import { type Content, writeFile } from './files.ts'

let root: string
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'runnerlab-archive-'))
})
afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

const shop: Place = { provider: 'github', host: 'github.com', repository: 42 }
const now = Date.parse('2026-12-08T03:00:00Z')
const save = (folder: string, place: Place, runs: RunWithJobs[], reads: StoredRead[]) =>
  saveWith(folder, place, runs, reads, '0.1.0')

function readAll(folder: string) {
  const months = [...readMonths(folder, shop)]
  const [runs, jobs] = [months.flatMap((month) => month.runs), months.flatMap((month) => month.jobs)]
  return { runs, jobs, ...readReads(folder, shop) }
}

describe('folders', () => {
  test('a run, its jobs and the line that it was read lie in the month of the run', () => {
    const run = aRun({ id: 1, created_at: '2026-11-30T23:59:00Z' })
    const job = aJob({ id: 2, run_id: 1, created_at: '2026-12-01T00:05:00Z' })
    const read = aRead({ from: '2026-11-30T00:00:00Z', to: '2026-12-01T00:00:00Z' })
    save(root, shop, [{ run, jobs: [job] }], [read])
    expect(readdirSync(path.join(root, 'v1/github/github.com/42'))).toEqual(['2026-11'])
    expect(readAll(root)).toEqual({ runs: [run], jobs: [job], reads: [read], damaged: [], unknown: 0 })
  })

  test('a period over several months is divided, so that deleting a month also deletes that it was read', () => {
    save(root, shop, [], [aRead({ from: '2026-10-20T00:00:00Z', to: '2026-12-08T03:00:00Z' })])
    expect(readAll(root).reads.map(({ from, to }) => [from, to])).toEqual([
      ['2026-10-20T00:00:00Z', '2026-11-01T00:00:00Z'],
      ['2026-11-01T00:00:00Z', '2026-12-01T00:00:00Z'],
      ['2026-12-01T00:00:00Z', '2026-12-08T03:00:00Z'],
    ])
    rmSync(path.join(root, 'v1/github/github.com/42/2026-11'), { recursive: true })
    expect(readAll(root).reads.map(({ from }) => from)).toEqual(['2026-10-20T00:00:00Z', '2026-12-01T00:00:00Z'])
  })
  test('a period over the end of a year too', () => {
    save(root, shop, [], [aRead({ from: '2026-12-30T00:00:00Z', to: '2027-02-03T00:00:00Z' })])
    expect(readdirSync(path.join(root, 'v1/github/github.com/42'))).toEqual(['2026-12', '2027-01', '2027-02'])
    expect(readAll(root).reads.map(({ to }) => to)).toEqual([
      '2027-01-01T00:00:00Z',
      '2027-02-01T00:00:00Z',
      '2027-02-03T00:00:00Z',
    ])
  })

  test('days that follow each other become one line, but not if a day between them was not read', () => {
    const days = [5, 7, 8, 3, 4].map((d) =>
      aRead({ from: `2026-12-0${d}T00:00:00Z`, to: `2026-12-0${d + 1}T00:00:00Z` }),
    )
    save(root, shop, [], days)
    expect(readAll(root).reads).toEqual([
      aRead({ from: '2026-12-03T00:00:00Z', to: '2026-12-06T00:00:00Z' }),
      aRead({ from: '2026-12-07T00:00:00Z', to: '2026-12-09T00:00:00Z' }),
    ])
  })

  test('1.7: a line keeps how many runs GitHub hid, and is only joined with one that says the same', () => {
    const day = (number: number, hidden?: number) => {
      const [from, to] = [number, number + 1].map((d) => `2026-11-${String(d).padStart(2, '0')}T00:00:00Z`)
      return aRead({ from: from ?? '', to: to ?? '', ...(hidden !== undefined && { hidden }) })
    }
    save(root, shop, [], [day(5), day(6, 3), day(7, 3), day(8, 4), day(9)])
    const lines = readAll(root).reads.map(({ from, to, hidden }) => [from.slice(8, 10), to.slice(8, 10), hidden])
    expect(lines).toEqual([
      ['05', '06', undefined],
      ['06', '08', 3],
      ['08', '09', 4],
      ['09', '10', undefined],
    ])
    // of two months both halves say it
    save(root, { ...shop, repository: 7 }, [], [{ ...day(1, 5), from: '2026-10-20T00:00:00Z' }])
    expect(readReads(root, { ...shop, repository: 7 }).reads.map(({ hidden }) => hidden)).toEqual([5, 5])
  })

  test('rows are read month by month, and a run comes together with all its jobs', () => {
    const old = aRun({ id: 1, created_at: '2026-11-30T23:59:00Z' })
    const late = aJob({ id: 2, run_id: 1, created_at: '2026-12-01T00:05:00Z' })
    const young = aRun({ id: 3 })
    save(root, shop, [{ run: young, jobs: [] }], [])
    save(root, shop, [{ run: old, jobs: [late] }], [])
    save(root, shop, [{ run: { ...young, run_attempt: 2 }, jobs: [aJob({ id: 4, run_id: 3 })] }], [])
    const months = [
      { runs: [old], jobs: [late], refused: new Map() },
      { runs: [young, { ...young, run_attempt: 2 }], jobs: [aJob({ id: 4, run_id: 3 })], refused: new Map() },
    ]
    expect([...readMonths(root, shop)]).toEqual(months)
  })

  test('1.6: a month says of which runs GitHub refused the jobs, also if another import had an answer', () => {
    const saveRow = (fields: Partial<StoredRun>) => save(root, shop, [{ run: aRun(fields), jobs: [] }], [])
    for (const jobs of [null, 0]) saveRow({ id: 1, jobs })
    for (const run_attempt of [2, 1]) saveRow({ id: 2, run_attempt, jobs: null })
    saveRow({ id: 3, jobs: 0 })
    const [month] = readMonths(root, shop)
    expect(month?.runs.find(({ id }) => id === 1)?.jobs).toBe(0)
    // the last attempt of each
    expect(month?.refused).toEqual(
      new Map([
        [1, 1],
        [2, 2],
      ]),
    )
  })

  test('nothing to save makes no file', () => {
    save(root, shop, [], [])
    expect(existsSync(path.join(root, 'v1'))).toBe(false)
  })

  test('the repositories of an archive', () => {
    save(root, { ...shop, repository: 7 }, [], [aRead({})])
    save(root, shop, [], [aRead({})])
    mkdirSync(path.join(root, 'v1/servers/2026-12'), { recursive: true })
    expect(repositoriesIn(root)).toEqual([{ ...shop, repository: 7 }, shop])
    expect(repositoriesIn(path.join(root, 'not-there'))).toEqual([])
  })

  test('two archives are merged by copying one over the other', () => {
    const other = path.join(root, 'other')
    const own = path.join(root, 'own')
    save(own, shop, [{ run: aRun({ id: 1 }), jobs: [] }], [])
    save(other, shop, [{ run: aRun({ id: 1 }), jobs: [] }], [])
    save(other, shop, [{ run: aRun({ id: 2 }), jobs: [aJob({ id: 3, run_id: 2 })] }], [])
    cpSync(other, own, { recursive: true })
    const { runs, jobs } = readAll(own)
    expect([runs.map(({ id }) => id), jobs.map(({ id }) => id)]).toEqual([[1, 2], [3]])
  })

  test('damaged files are named, the others are read', () => {
    save(root, shop, [{ run: aRun({ id: 1 }), jobs: [] }], [])
    const folder = path.join(root, 'v1/github/github.com/42/2026-12')
    const broken = path.join(folder, '0123456789abcdef.jsonl.gz')
    writeFileSync(broken, 'x')
    writeFileSync(path.join(folder, '.abc.tmp'), 'left by a killed import')
    writeFileSync(path.join(folder, '.DS_Store'), 'x')
    const stored = readAll(root)
    expect(stored.runs).toHaveLength(1)
    expect(stored.damaged).toEqual([broken])
  })

  test('files with names that the program never gives are passed over', () => {
    save(root, shop, [{ run: aRun({ id: 1 }), jobs: [] }], [])
    const folder = path.join(root, 'v1/github/github.com/42/2026-12')
    const [name = ''] = readdirSync(folder)
    // a companion file of macOS, a copy of a synchronised folder, and one that an import has put aside
    const others = [`._${name}`, name.replace('.jsonl', ' (1).jsonl'), `${name}.damaged`, 'desktop.ini']
    for (const other of others) writeFileSync(path.join(folder, other), 'x')
    const { runs, damaged, unknown } = readAll(root)
    expect([runs.length, damaged, unknown]).toEqual([1, [], 0])
  })

  test('what an operating system or a person puts into any of the folders is passed over', () => {
    save(root, shop, [{ run: aRun({ id: 1 }), jobs: [] }], [])
    let folder = root
    for (const next of ['', 'v1', 'github', 'github.com', '42', '2026-12']) {
      folder = path.join(folder, next)
      writeFileSync(path.join(folder, '.DS_Store'), 'x')
      for (const other of ['@eaDir', 'v1 (1)', '42 (1)', '2026-12 (1)']) {
        mkdirSync(path.join(folder, other))
        writeFileSync(path.join(folder, other, 'a.jsonl.gz'), 'x')
      }
    }
    openArchive(root, now)
    expect(repositoriesIn(root)).toEqual([shop])
    const { runs, damaged, unknown } = readAll(root)
    expect([runs.length, damaged, unknown]).toEqual([1, [], 0])
  })

  test('a damaged file gets another name and is not named any more', () => {
    save(root, shop, [{ run: aRun({ id: 1 }), jobs: [] }], [])
    const file = path.join(root, 'v1/github/github.com/42/2026-12/0123456789abcdef.jsonl.gz')
    writeFileSync(file, 'broken')
    putAside(file)
    expect(readAll(root).damaged).toEqual([])
    expect(readFileSync(`${file}.damaged`, 'utf8')).toBe('broken')
    // another import can do the same at the same time
    expect(() => putAside(file)).not.toThrow()
    onEvery('renameSync', () => {
      throw diskError('EACCES')
    })
    expect(() => putAside(file)).toThrow(`Cannot write ${file}: EACCES`)
  })
  test('rows that a newer version wrote are counted', () => {
    save(root, shop, [], [aRead({})])
    const newer = [{ weather: { id: 1 } }, { weather: { id: 2 } }] as unknown as StoredRow[]
    writeFile(path.join(root, 'v1/github/github.com/42/2026-11'), newer, '9.0.0')
    expect(readReads(root, shop)).toEqual({ reads: [aRead({})], damaged: [], unknown: 2 })
  })

  test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'a folder that may not be opened is not taken as empty',
    () => {
      save(path.join(root, 'archive'), shop, [], [aRead({})])
      chmodSync(root, 0o000)
      try {
        expect(() => repositoriesIn(path.join(root, 'archive'))).toThrow(`Cannot read ${path.join(root, 'archive')}`)
      } finally {
        chmodSync(root, 0o700)
      }
    },
  )
  test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'an import that may not open one of the folders names this one',
    () => {
      save(root, shop, [], [aRead({})])
      const folder = path.join(root, 'v1/github/github.com/42')
      chmodSync(folder, 0o000)
      try {
        expect(() => openArchive(root, now)).toThrow(`Cannot read ${folder}: EACCES`)
        expect(() => openArchive(root, now)).not.toThrow('Cannot write')
      } finally {
        chmodSync(folder, 0o700)
      }
    },
  )
})

describe('opening', () => {
  test.skipIf(process.platform === 'win32')(
    'only the owner can open the folder, also after somebody changed that',
    () => {
      const folder = path.join(root, 'new', 'archive')
      openArchive(folder, now)
      expect(statSync(folder).mode & 0o777).toBe(0o700)
      chmodSync(folder, 0o755)
      openArchive(folder, now)
      expect(statSync(folder).mode & 0o777).toBe(0o700)
    },
  )

  test('a folder with other things in it is refused and not changed', () => {
    const before = statSync(root).mode
    writeFileSync(path.join(root, 'thesis.txt'), 'x')
    expect(() => openArchive(root, now)).toThrow('contains other files')
    expect(statSync(root).mode).toBe(before)
  })

  test('an archive that is there is used, whatever else lies beside it', () => {
    save(root, shop, [{ run: aRun({ id: 1 }), jobs: [] }], [])
    for (const name of ['desktop.ini', 'Thumbs.db', 'README.txt']) writeFileSync(path.join(root, name), 'x')
    for (const name of ['@eaDir', 'lost+found']) mkdirSync(path.join(root, name))
    openArchive(root, now)
    expect(readAll(root).runs).toHaveLength(1)
  })

  test('the temporary file of another import that gets its name just now is no problem', () => {
    save(root, shop, [{ run: aRun({ id: 1 }), jobs: [] }], [])
    const folder = path.join(root, 'v1/github/github.com/42/2026-12')
    writeFileSync(path.join(folder, '.00aa.tmp'), 'x')
    onEvery('statSync', (file) => {
      if (String(file).endsWith('.tmp')) rmSync(file, { force: true })
    })
    openArchive(root, now)
    expect(readdirSync(folder)).toHaveLength(1)
  })

  test('an archive of a newer version is refused', () => {
    mkdirSync(path.join(root, 'v2'))
    expect(() => openArchive(root, now)).toThrow('update')
    expect(() => repositoriesIn(root)).toThrow('update')
    expect(() => readReads(root, shop)).toThrow('update')
    expect(() => [...readMonths(root, shop)]).toThrow('update')
  })

  test('files left by a killed import are removed after a day', () => {
    save(root, shop, [{ run: aRun({ id: 1 }), jobs: [] }], [])
    const folder = path.join(root, 'v1/github/github.com/42/2026-12')
    for (const [name, age] of [
      ['.00aa.tmp', 25],
      ['.00bb.tmp', 23],
    ] as const) {
      writeFileSync(path.join(folder, name), 'x')
      const time = new Date(now - age * 3_600_000)
      utimesSync(path.join(folder, name), time, time)
    }
    openArchive(root, now)
    expect(readdirSync(folder).filter((name) => name.endsWith('.tmp'))).toEqual(['.00bb.tmp'])
    expect(readAll(root).runs).toHaveLength(1)
  })
})

describe('merging', () => {
  const open = { status: 'in_progress', conclusion: null }
  test.each([
    ['an end beats none, also with a later time', {}, { ...open, updated_at: '2026-12-09T00:00:00Z' }],
    // by its text the row with the earlier time would win: "success" comes after "failure"
    ['the later time of GitHub', { updated_at: '2026-12-09T00:00:00Z', conclusion: 'failure' }, {}],
    ['at the same time the row with more in it', {}, { conclusion: null }],
    ['1.6: at the same time the row of which all jobs were saved', {}, { jobs: null }],
    ['1.6: also before one with a number of jobs', {}, { jobs: 300 }],
    ['1.6: but not if something happened after it', { updated_at: '2026-12-09T00:00:00Z', jobs: null }, {}],
    // it waited for an approval, got it and runs: GitHub lists the first as completed
    [
      'an end beats none, and waiting for an approval is none',
      { ...open, updated_at: '2026-12-09T00:00:00Z' },
      { conclusion: 'action_required' },
    ],
    ['the end of a run that had waited for an approval', {}, { conclusion: 'action_required' }],
  ] as const)('runs: %s', (_, winner, loser) => {
    expect(betterRun(aRun(winner), aRun(loser))).toEqual(aRun(winner))
    expect(betterRun(aRun(loser), aRun(winner))).toEqual(aRun(winner))
  })

  test.each<[string, Partial<StoredJob>, Partial<StoredJob>]>([
    ['an end beats none', { run_attempt: 1 }, { ...open, run_attempt: 2, completed_at: null }],
    ['the higher attempt', { run_attempt: 2 }, { run_attempt: 1, completed_at: '2026-12-08T00:00:00Z' }],
    ['the later end', { completed_at: '2026-12-08T00:00:00Z', conclusion: 'failure' }, {}],
    [
      'without an end the later start',
      { ...open, completed_at: null, started_at: '2026-12-07T09:02:00Z', name: 'a' },
      { ...open, completed_at: null, started_at: '2026-12-07T09:01:00Z', name: 'b' },
    ],
    [
      'without a start the later creation',
      { ...open, completed_at: null, started_at: null, created_at: '2026-12-07T09:02:00Z', name: 'a' },
      { ...open, completed_at: null, started_at: null, created_at: '2026-12-07T09:01:00Z', name: 'b' },
    ],
    ['at the same time the row with more in it', {}, { runner_name: null, labels: [] }],
    ['an empty list is not more than nothing', {}, { labels: [] }],
    ['an empty name of a runner is not more than none', { runner_name: null }, { runner_name: '', runner_id: null }],
  ])('jobs: %s', (_, winner, loser) => {
    const [w, l] = [aJob({ ...winner }), aJob({ ...loser })]
    expect(betterJob(w, l)).toEqual(w)
    expect(betterJob(l, w)).toEqual(w)
  })

  test('1.10: of all rows of a run the smallest push counts, because GitHub can hide the first run of one', () => {
    const pushes = (...rows: Partial<StoredRun>[]) =>
      merge([{ rows: rows.map((row) => ({ run: aRun({ id: 7, ...row }) })), unknown: 0 }]).runs.map((run) => run.push)
    const later = { updated_at: '2026-12-09T00:00:00Z' }
    // an import saved it again after somebody had deleted the first run of its push
    expect(pushes({ push: 5 }, { push: 7, ...later })).toEqual([5])
    expect(pushes({ push: 7 }, { push: 5, ...later })).toEqual([5])
    expect(pushes({ push: 5, jobs: null }, { push: 7 })).toEqual([5])
    // also of its other attempts
    expect(pushes({ push: 5 }, { push: 7, run_attempt: 2 })).toEqual([5, 5])
    expect(pushes({ push: 7 }, { push: 5, run_attempt: 2 }, { push: 6, run_attempt: 3 })).toEqual([5, 5, 5])
  })
  test('a repeated attempt is a run of its own', () => {
    save(root, shop, [{ run: aRun({ id: 1 }), jobs: [] }], [])
    save(root, shop, [{ run: aRun({ id: 1, run_attempt: 2 }), jobs: [] }], [])
    expect(readAll(root).runs.map(({ run_attempt }) => run_attempt)).toEqual([1, 2])
  })

  test('the result does not depend on how rows were divided among files, on their order or on repeats', async () => {
    const states = [
      open,
      { status: 'completed', conclusion: 'success' },
      { status: 'completed', conclusion: 'failure' },
    ]
    const row = fc.record({
      id: fc.integer({ min: 1, max: 4 }),
      attempt: fc.integer({ min: 1, max: 2 }),
      state: fc.constantFrom(...states),
      minute: fc.integer({ min: 0, max: 3 }),
      name: fc.constantFrom('a', 'b'),
      mark: fc.constantFrom({}, { jobs: null }, { jobs: 0 }, { jobs: 3 }),
      push: fc.integer({ min: 1, max: 2 }),
    })
    const place = fc.integer({ min: 0, max: 99 })
    const files = (rows: StoredRow[], size: number): Content[] =>
      rows.length ? [{ rows: rows.slice(0, size), unknown: 0 }, ...files(rows.slice(size), size)] : []
    await fc.assert(
      fc.property(
        fc.array(fc.tuple(row, place, place), { maxLength: 20 }),
        fc.integer({ min: 1, max: 7 }),
        fc.integer({ min: 0, max: 20 }),
        (rows, size, repeated) => {
          const stored = rows.flatMap(([{ id, attempt, state, minute, name, mark, push }, first, second]) => {
            const time = `2026-12-07T10:0${minute}:00Z`
            const job = aJob({ id, run_id: id, run_attempt: attempt, name, ...state, completed_at: time })
            return [
              {
                at: first,
                row: { run: aRun({ id, run_attempt: attempt, ...state, updated_at: time, push, ...mark }) },
              },
              { at: second, row: { job } },
            ]
          })
          const all = stored.map((entry) => entry.row)
          const mixed = stored.toSorted((a, b) => a.at - b.at).map((entry) => entry.row)
          expect(merge(files([...mixed, ...all.slice(0, repeated)], size))).toEqual(merge(files(all, 100)))
        },
      ),
      { numRuns: 1000 },
    )
  })
})
