import { chmodSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import path from 'node:path'
import type { Ms, StoredJob, StoredRead, StoredRow, StoredRun } from '../core/contract.ts'
import { ArchiveProblem, codeOf, type Content, onDisk, readFile, writeFile } from './files.ts'

// The whole archive: v1/<provider>/<host>/<repository id>/<month in UTC>/<files>. It only grows. The same run or job can
// be in several files, because it was read more than once; reading chooses the best row by its content alone, so neither
// the order nor the time of the files matters.

const VERSION = 1
const PROVIDER = 'github'
const HOST = 'github.com'
const DAY = 86_400_000

export interface Place {
  provider: typeof PROVIDER
  host: typeof HOST
  repository: number
}

/** Runs and all their jobs, each one once. */
export interface Month {
  runs: StoredRun[]
  jobs: StoredJob[]
  /**
   * Of runs whose jobs GitHub refused to an import (rule 1.6), also if another import had an answer: the last attempt of
   * which it did so.
   */
  refused: Map<number, number>
}

export interface Reads {
  /** What earlier imports have read. */
  reads: StoredRead[]
  /** Paths of files that are not as they were written. */
  damaged: string[]
  /** Rows of a kind that this version does not know. */
  unknown: number
}

export interface RunWithJobs {
  run: StoredRun
  jobs: StoredJob[]
}

const folderOf = (root: string, place: Place) =>
  path.join(root, `v${VERSION}`, place.provider, place.host, String(place.repository))

/** The names in a folder, none if there is no such folder. */
const list = (folder: string): string[] =>
  onDisk('read', folder, () => {
    try {
      return readdirSync(folder).toSorted()
    } catch (error) {
      if (codeOf(error) === 'ENOENT') return []
      throw error
    }
  })

function checkVersion(root: string): void {
  const newer = list(root).find((name) => /^v\d+$/.test(name) && Number(name.slice(1)) > VERSION)
  if (newer) {
    throw new ArchiveProblem(`${path.join(root, newer)} was written by a newer version of Runner Lab, please update.`)
  }
}

/** Prepares the folder for an import: only its owner can open it, and what killed imports left is removed. */
export function openArchive(root: string, now: Ms): void {
  checkVersion(root)
  // operating systems put files of their own beside an archive, so that is no reason to refuse one that is there
  const names = list(root)
  if (!names.includes(`v${VERSION}`) && names.some((name) => !name.startsWith('.'))) {
    throw new ArchiveProblem(`${root} contains other files. Choose an empty folder for RUNNERLAB_ARCHIVE.`)
  }
  onDisk('write', root, () => {
    mkdirSync(root, { recursive: true, mode: 0o700 })
    chmodSync(root, 0o700)
    for (const place of repositoriesIn(root)) {
      for (const file of filesOf(root, place, /^\.[0-9a-f]+\.tmp$/).flat()) {
        // another import can have given it its name just now
        const found = statSync(file, { throwIfNoEntry: false })
        if (found && now - found.mtimeMs > DAY) rmSync(file, { force: true })
      }
    }
  })
}

/** Every repository of which something is stored, by id. */
export function repositoriesIn(root: string): Place[] {
  checkVersion(root)
  return list(path.join(root, `v${VERSION}`, PROVIDER, HOST))
    .filter((name) => /^\d+$/.test(name))
    .map((name) => ({ provider: PROVIDER, host: HOST, repository: Number(name) }) as const)
    .toSorted((a, b) => a.repository - b.repository)
}

/** Rows, not what a killed import, the operating system or a synchronised folder left there. */
const ROWS = /^[0-9a-f]{16}\.jsonl\.gz$/

/** The paths of the files of every month, the oldest month first. */
function filesOf(root: string, place: Place, wanted: RegExp): string[][] {
  const folder = folderOf(root, place)
  const months = list(folder).filter((name) => /^\d{4}-\d{2}$/.test(name))
  return months.map((month) => {
    const names = list(path.join(folder, month)).filter((name) => wanted.test(name))
    return names.map((name) => path.join(folder, month, name))
  })
}

/**
 * Saves runs with all their jobs, and lines in which one import says what it has read. Everything goes to the month of
 * the run, so deleting the folder of a month deletes all of it. `version`: of this program.
 */
export function save(
  root: string,
  place: Place,
  runs: readonly RunWithJobs[],
  reads: readonly StoredRead[],
  version: string,
): void {
  const months = new Map<string, StoredRow[]>()
  const add = (time: string, ...rows: StoredRow[]) => {
    const month = time.slice(0, 7)
    const ofMonth = months.get(month) ?? []
    months.set(month, ofMonth)
    ofMonth.push(...rows)
  }
  for (const { run, jobs } of runs) add(run.created_at, { run }, ...jobs.map((job) => ({ job })))
  for (const read of joined(reads).flatMap(byMonth)) add(read.from, { read })
  for (const [month, rows] of months) writeFile(path.join(folderOf(root, place), month), rows, version)
}

/** Lines whose times follow each other become one, if GitHub hid as many runs of both. */
function joined(reads: readonly StoredRead[]): StoredRead[] {
  const result: StoredRead[] = []
  for (const read of reads.toSorted((a, b) => compare(a.from, b.from))) {
    const last = result.at(-1)
    if (last && last.to === read.from && last.hidden === read.hidden)
      result[result.length - 1] = { ...last, to: read.to }
    else result.push(read)
  }
  return result
}

function byMonth(read: StoredRead): StoredRead[] {
  const next = nextMonth(read.from)
  return next < read.to ? [{ ...read, to: next }, ...byMonth({ ...read, from: next })] : [read]
}

function nextMonth(time: string): string {
  const [year = 0, month = 0] = time.split('-').map(Number)
  const next = month === 12 ? [year + 1, 1] : [year, month + 1]
  return `${next[0]}-${String(next[1]).padStart(2, '0')}-01T00:00:00Z`
}

/**
 * The runs and jobs of a repository, one month after another, so that the rows of a long history are never in memory
 * all at once.
 */
export function* readMonths(root: string, place: Place): Generator<Month> {
  checkVersion(root)
  for (const files of filesOf(root, place, ROWS)) yield merge(files.map((file) => readFile(file, ['run', 'job'])))
}

/** Whether any run of a repository is saved. */
export function hasRuns(root: string, place: Place): boolean {
  for (const { runs } of readMonths(root, place)) if (runs.length > 0) return true
  return false
}

export function readReads(root: string, place: Place): Reads {
  checkVersion(root)
  const reads = new Map<string, StoredRead>()
  const damaged: string[] = []
  let unknown = 0
  for (const file of filesOf(root, place, ROWS).flat()) {
    const content = readFile(file, ['read'])
    if ('damaged' in content) {
      damaged.push(content.damaged)
      continue
    }
    unknown += content.unknown
    for (const row of content.rows) if ('read' in row) reads.set(JSON.stringify(row.read), row.read)
  }
  const sorted = [...reads.values()].toSorted(
    (a, b) => compare(a.from, b.from) || compare(a.at, b.at) || compare(a.to, b.to),
  )
  return { reads: sorted, damaged, unknown }
}

/** Gives a damaged file another name, so that it is not read and not reported any more. */
export function putAside(file: string): void {
  onDisk('write', file, () => {
    try {
      renameSync(file, `${file}.damaged`)
    } catch (error) {
      // another import was faster
      if (codeOf(error) !== 'ENOENT') throw error
    }
  })
}

/** The best row of each run and job. The order of the files does not matter. */
export function merge(files: readonly Content[]): Month {
  const runs = new Map<string, StoredRun>()
  const jobs = new Map<number, StoredJob>()
  const refused = new Map<number, number>()
  // rule 1.10: GitHub can have hidden the first run of a push before, and somebody can have deleted it since
  const pushes = new Map<number, number>()
  for (const row of files.flatMap((content) => ('rows' in content ? content.rows : []))) {
    if ('run' in row) {
      const { id, run_attempt: attempt, jobs: shown, push } = row.run
      pushes.set(id, Math.min(push, pushes.get(id) ?? push))
      if (shown === null) refused.set(id, Math.max(attempt, refused.get(id) ?? 0))
      const key = `${id}:${attempt}`
      const other = runs.get(key)
      runs.set(key, other ? betterRun(row.run, other) : row.run)
    } else if ('job' in row) {
      const other = jobs.get(row.job.id)
      jobs.set(row.job.id, other ? betterJob(row.job, other) : row.job)
    }
  }
  const best = Array.from(runs.values(), (run) => ({ ...run, push: pushes.get(run.id) ?? run.push }))
  return {
    runs: best.toSorted((a, b) => a.id - b.id || a.run_attempt - b.run_attempt),
    jobs: [...jobs.values()].toSorted((a, b) => a.id - b.id),
    refused,
  }
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
const isEmpty = (value: unknown) => value === null || value === '' || (Array.isArray(value) && value.length === 0)
const filled = (row: object) => Object.values(row).filter((value) => !isEmpty(value)).length
const ended = (row: StoredRun | StoredJob) => Number(row.status === 'completed')
const latest = (job: StoredJob) => job.completed_at ?? job.started_at ?? job.created_at
/** The fuller of two rows that are equally late. Of equally full ones the text decides, so that the order never does. */
const byContent = (a: object, b: object) => filled(a) - filled(b) || compare(JSON.stringify(a), JSON.stringify(b))

/** GitHub also says 'completed' of a run that waits until somebody approves it. */
const hasEnded = (run: StoredRun) => Number(run.conclusion !== 'action_required' && ended(run))

/** Whether all jobs of the run came with this row (rule 1.6). */
const isWhole = (run: StoredRun) => Number(run.jobs === undefined)

/**
 * Of two rows of one attempt of a run: the one with an end, then the later time of GitHub, then the one that came with all
 * jobs, then the fuller one.
 */
export function betterRun(a: StoredRun, b: StoredRun): StoredRun {
  const order =
    hasEnded(a) - hasEnded(b) || compare(a.updated_at, b.updated_at) || isWhole(a) - isWhole(b) || byContent(a, b)
  return order >= 0 ? a : b
}

/** Of two rows of a job: the one with an end, the higher attempt, the later time of GitHub, then the fuller one. */
export function betterJob(a: StoredJob, b: StoredJob): StoredJob {
  const order = ended(a) - ended(b) || a.run_attempt - b.run_attempt || compare(latest(a), latest(b)) || byContent(a, b)
  return order >= 0 ? a : b
}
