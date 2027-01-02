import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { EXIT } from '../src/cli/problems.ts'
import { isTimeZone } from '../src/settings/schema.ts'

// The time zone of the computer is only asked for when the whole program starts, so it runs in a process of its own.

const PROGRAM = path.join(import.meta.dirname, '../src/cli/runnerlab.ts')
const PRELOAD = path.join(import.meta.dirname, 'github/preload.ts')

/** The time zone in the `runnerlab.yml` that an import writes on a computer with this `TZ`. */
function zoneWritten(TZ: string): string | undefined {
  const root = mkdtempSync(path.join(tmpdir(), 'runnerlab-zone-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  const folder = path.join(root, 'work')
  mkdirSync(folder)
  const child = spawnSync(process.execPath, ['--import', PRELOAD, PROGRAM, 'import', 'acme/shop'], {
    cwd: folder,
    env: { PATH: process.env['PATH'], HOME: root, RUNNERLAB_ARCHIVE: path.join(root, 'archive'), GH_TOKEN: 'x', TZ },
    encoding: 'utf8',
  })
  expect([child.status, child.stderr]).toEqual([EXIT.done, ''])
  return /^timeZone: (\S+)/m.exec(readFileSync(path.join(folder, 'runnerlab.yml'), 'utf8'))?.[1]
}

test('it is that of the computer', () => {
  expect(zoneWritten('Asia/Tokyo')).toBe('Asia/Tokyo')
})
test.each(['', ':/etc/localtime', 'UTC0', 'Nowhere/Else'])(
  'Node does not know it if TZ is "%s", so the file has UTC',
  (TZ) => {
    const zone = zoneWritten(TZ) ?? ''
    // on Windows nobody has tried which one it says then
    expect(process.platform === 'win32' ? isTimeZone(zone) : zone === 'UTC').toBe(true)
  },
)
