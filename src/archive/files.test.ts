import { createHash } from 'node:crypto'
import {
  chmodSync,
  fstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { constants, tmpdir } from 'node:os'
import path from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { diskError, onEvery } from '../../test/disk.ts'
import { aJob, aRead, aRun } from '../../test/rows.ts'
import { ArchiveProblem, readFile, writeFile } from './files.ts'

let root: string
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'runnerlab-files-'))
})
afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

const rows = [{ run: aRun({ id: 1 }) }, { job: aJob({ id: 2, run_id: 1, name: 'test "ü"\\' }) }, { read: aRead({}) }]
const VERSION = '0.1.0'
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

test('a file is named after its bytes and ends with its number of lines and the version that wrote it', () => {
  const file = writeFile(root, rows, VERSION)
  const bytes = readFileSync(file)
  expect(path.basename(file)).toBe(`${sha(bytes).slice(0, 16)}.jsonl.gz`)
  const lines = gunzipSync(bytes).toString().trimEnd().split('\n')
  expect(lines).toHaveLength(4)
  expect(lines.at(-1)).toBe('{"lines":3,"runnerlab":"0.1.0"}')
  expect(readFile(file)).toEqual({ rows, unknown: 0 })
})

test('the same rows give the same file, and nothing else stays behind', () => {
  expect(writeFile(root, rows, VERSION)).toBe(writeFile(root, rows, VERSION))
  expect(readdirSync(root)).toHaveLength(1)
})

test('a file with one changed byte is damaged', () => {
  const file = writeFile(root, rows, VERSION)
  const bytes = readFileSync(file)
  bytes[30] = (bytes[30] ?? 0) ^ 1
  chmodSync(file, 0o600)
  writeFileSync(file, bytes)
  expect(readFile(file)).toEqual({ damaged: file })
})

test('a file that was cut off is damaged, also under a name that fits', () => {
  const lines = gunzipSync(readFileSync(writeFile(root, rows, VERSION)))
    .toString()
    .split('\n')
    .slice(0, 2)
    .join('\n')
  const bytes = gzipSync(lines)
  const file = path.join(root, `${sha(bytes).slice(0, 16)}.jsonl.gz`)
  writeFileSync(file, bytes)
  expect(readFile(file)).toEqual({ damaged: file })
})

test('text that is no JSON is damaged, also under a name that fits', () => {
  const bytes = gzipSync('{"run":\n{"lines":1}\n')
  const file = path.join(root, `${sha(bytes).slice(0, 16)}.jsonl.gz`)
  writeFileSync(file, bytes)
  expect(readFile(file)).toEqual({ damaged: file })
})

test('a file under a wrong name is damaged', () => {
  const file = writeFile(root, rows, VERSION)
  const other = path.join(root, '0123456789abcdef.jsonl.gz')
  renameSync(file, other)
  expect(readFile(other)).toEqual({ damaged: other })
})

test('rows of a kind that this version does not know are counted', () => {
  const bytes = gzipSync('{"run":{"id":1}}\n{"weather":{}}\n{"lines":2}\n')
  const file = path.join(root, `${sha(bytes).slice(0, 16)}.jsonl.gz`)
  writeFileSync(file, bytes)
  expect(readFile(file)).toEqual({ rows: [{ run: { id: 1 } }], unknown: 1 })
})

test('rows of other kinds are passed over, and everything else is checked as always', () => {
  expect(readFile(writeFile(root, rows, VERSION), ['read'])).toEqual({ rows: [{ read: aRead({}) }], unknown: 0 })
  const bytes = gzipSync('{"run":{"id":1}}\n{"weather":{}}\n{"lines":2}\n')
  const file = path.join(root, `${sha(bytes).slice(0, 16)}.jsonl.gz`)
  writeFileSync(file, bytes)
  expect(readFile(file, ['read'])).toEqual({ rows: [], unknown: 1 })
})

test.skipIf(process.platform === 'win32')('only the owner can open a folder and read its files', () => {
  const folder = path.join(root, '2026-12')
  expect(statSync(writeFile(folder, rows, VERSION)).mode & 0o777).toBe(0o600)
  expect(statSync(folder).mode & 0o777).toBe(0o700)
})

test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'a folder that cannot be written is named',
  () => {
    chmodSync(root, 0o500)
    expect(() => writeFile(root, rows, VERSION)).toThrow(ArchiveProblem)
    expect(() => writeFile(root, rows, VERSION)).toThrow(root)
    expect(readdirSync(root)).toEqual([])
  },
)

test('a file that another import has put aside just now has no rows', () => {
  expect(readFile(path.join(root, '0123456789abcdef.jsonl.gz'))).toEqual({ rows: [], unknown: 0 })
})

describe('faults of the disk', () => {
  // libuv has a name only for the first of them
  test.each([
    ['EIO', -constants.errno.EIO],
    ['EBADMSG', -constants.errno.EBADMSG],
    ['EUCLEAN', -117],
  ])('%s while a file is read: this file is damaged', (name, errno) => {
    const file = writeFile(root, rows, VERSION)
    const code = name === 'EIO' ? name : `Unknown system error ${errno}`
    onEvery('readFileSync', (place) => {
      if (place === file) throw diskError(code, errno)
    })
    expect(readFile(file)).toEqual({ damaged: file })
  })
  test('without the right to read a file nothing is said about its content', () => {
    const file = writeFile(root, rows, VERSION)
    onEvery('readFileSync', () => {
      throw diskError('EACCES', -constants.errno.EACCES)
    })
    expect(() => readFile(file)).toThrow(ArchiveProblem)
    expect(() => readFile(file)).toThrow(`Cannot read ${file}: EACCES`)
  })
  test('a full disk leaves no part of a file', () => {
    onEvery('fsyncSync', () => {
      throw diskError('ENOSPC')
    })
    expect(() => writeFile(root, rows, VERSION)).toThrow(`Cannot write ${root}: ENOSPC`)
    expect(readdirSync(root)).toEqual([])
  })
  test('a disk that takes no new file: the message has the reason, although there is nothing to remove', () => {
    onEvery('openSync', () => {
      throw diskError('EROFS')
    })
    expect(() => writeFile(root, rows, VERSION)).toThrow(`Cannot write ${root}: EROFS`)
  })

  describe.skipIf(process.platform === 'win32')('after the file has its name, the folder is flushed', () => {
    const isFolder = (descriptor: number) => fstatSync(descriptor).isDirectory()

    test('so a power failure cannot leave a name without its file', () => {
      const steps: string[] = []
      onEvery('fsyncSync', (descriptor) => steps.push(isFolder(descriptor) ? 'folder' : 'file'))
      onEvery('renameSync', () => steps.push('name'))
      writeFile(root, rows, VERSION)
      expect(steps).toEqual(['file', 'name', 'folder'])
    })
    test.each(['EINVAL', 'ENOTSUP', 'EBADF', 'EISDIR', 'EPERM'])(
      'a file system that cannot do this and says %s is no problem',
      (code) => {
        let open = 0
        onEvery('openSync', () => open++)
        onEvery('closeSync', () => open--)
        onEvery('fsyncSync', (descriptor) => {
          if (isFolder(descriptor)) throw diskError(code)
        })
        expect(readFile(writeFile(root, rows, VERSION))).toEqual({ rows, unknown: 0 })
        expect(open).toBe(0)
      },
    )
    test('a file system that does not even open the folder is none either', () => {
      onEvery('openSync', (place) => {
        if (place === root) throw diskError('EISDIR')
      })
      expect(readFile(writeFile(root, rows, VERSION))).toEqual({ rows, unknown: 0 })
    })
    test('another error is told', () => {
      onEvery('fsyncSync', (descriptor) => {
        if (isFolder(descriptor)) throw diskError('EIO')
      })
      expect(() => writeFile(root, rows, VERSION)).toThrow(`Cannot write ${root}: EIO`)
    })
  })
})
