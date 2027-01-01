import { createHash, randomBytes } from 'node:crypto'
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { constants } from 'node:os'
import path from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import type { StoredRow } from '../core/contract.ts'

// One file of the archive: gzip, one JSON row per line. The last line has the number of rows and the version of the
// program, so that a later version can recognise rows that this one wrote wrongly. The name of a file is the beginning of
// the SHA-256 of its bytes, and it gets this name only when it is complete. So a file is whole or not there, it never
// changes, and two files with the same name are the same file.

/** A message for the user: the archive cannot be read or written. */
export class ArchiveProblem extends Error {}

export type Content = { rows: StoredRow[]; unknown: number } | { damaged: string }

const KINDS = ['run', 'job', 'read'] as const
type Kind = (typeof KINDS)[number]

/** Runs an action on the file system and turns its error into a message that names the place. */
export function onDisk<T>(what: 'read' | 'write', place: string, action: () => T): T {
  try {
    return action()
  } catch (error) {
    if (error instanceof ArchiveProblem || !(error instanceof Error && 'code' in error)) throw error
    throw new ArchiveProblem(`Cannot ${what} ${place}: ${error.message}`, { cause: error })
  }
}

export const codeOf = (error: unknown): unknown => (error instanceof Error && 'code' in error ? error.code : null)

const nameOf = (bytes: Buffer) => `${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}.jsonl.gz`

/** Writes the rows as one new file into the folder and returns its path. `version`: of this program. */
export function writeFile(folder: string, rows: readonly StoredRow[], version: string): string {
  const lines = [...rows, { lines: rows.length, runnerlab: version }].map((row) => `${JSON.stringify(row)}\n`)
  const bytes = gzipSync(lines.join(''))
  const file = path.join(folder, nameOf(bytes))
  const temporary = path.join(folder, `.${randomBytes(8).toString('hex')}.tmp`)
  onDisk('write', folder, () => {
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    try {
      const target = openSync(temporary, 'wx', 0o600)
      try {
        writeFileSync(target, bytes)
        fsyncSync(target)
      } finally {
        closeSync(target)
      }
      renameSync(temporary, file)
    } catch (error) {
      rmSync(temporary, { force: true })
      throw error
    }
    // The new name must survive a power failure too. Windows cannot open a folder for this.
    if (process.platform !== 'win32') flushFolder(folder)
  })
  return file
}

/** What file systems answer that cannot flush a folder, for example some in a network. The file is written then too. */
const CANNOT_FLUSH = new Set<unknown>(['EINVAL', 'ENOTSUP', 'EBADF', 'EISDIR', 'EPERM'])

function flushFolder(folder: string): void {
  try {
    const directory = openSync(folder, 'r')
    try {
      fsyncSync(directory)
    } finally {
      closeSync(directory)
    }
  } catch (error) {
    if (!CANNOT_FLUSH.has(codeOf(error))) throw error
  }
}

/** Reads the rows of some kinds. A file that is not exactly as it was written is reported and not used. */
export function readFile(file: string, kinds: readonly Kind[] = KINDS): Content {
  let bytes: Buffer
  try {
    bytes = onDisk('read', file, () => readFileSync(file))
  } catch (error) {
    const cause = error instanceof ArchiveProblem ? error.cause : null
    // another import has put it aside just now
    if (codeOf(cause) === 'ENOENT') return { rows: [], unknown: 0 }
    if (isDefect(cause)) return { damaged: file }
    throw error
  }
  if (nameOf(bytes) !== path.basename(file)) return { damaged: file }
  try {
    const lines = gunzipSync(bytes).toString().trimEnd().split('\n')
    const last: unknown = JSON.parse(lines.pop() ?? '')
    if (!isObject(last) || last['lines'] !== lines.length) return { damaged: file }
    // reading a row takes much longer than passing over it
    const others = KINDS.filter((kind) => !kinds.includes(kind)).map((kind) => `{"${kind}":`)
    const wanted = lines.filter((line) => !others.some((beginning) => line.startsWith(beginning)))
    const all = wanted.map((line): unknown => JSON.parse(line))
    const rows = all.filter(isRow)
    return { rows, unknown: all.length - rows.length }
  } catch {
    return { damaged: file }
  }
}

/** EBADMSG and EUCLEAN, with which file systems report a wrong checksum. Node has no names for them. */
const WRONG_CONTENT = new Set<unknown>([-constants.errno.EBADMSG, -117])
/** Whether a disk cannot give back what was written. */
const isDefect = (error: unknown): boolean =>
  codeOf(error) === 'EIO' || (error instanceof Error && 'errno' in error && WRONG_CONTENT.has(error.errno))

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const isRow = (value: unknown): value is StoredRow => isObject(value) && KINDS.some((kind) => isObject(value[kind]))
