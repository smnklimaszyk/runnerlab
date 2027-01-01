import path from 'node:path'
import { expect, test } from 'vitest'
import { archiveFolder } from './place.ts'

test.each([
  ['darwin', {}, '/Users/ann', '/Users/ann/Library/Application Support/runnerlab'],
  ['linux', {}, '/home/ann', '/home/ann/.local/share/runnerlab'],
  ['linux', { XDG_DATA_HOME: '/data' }, '/home/ann', '/data/runnerlab'],
  // the specification says that a relative path must be ignored
  ['linux', { XDG_DATA_HOME: 'data' }, '/home/ann', '/home/ann/.local/share/runnerlab'],
  [
    'win32',
    { LOCALAPPDATA: 'C:\\Users\\ann\\AppData\\Local' },
    'C:\\Users\\ann',
    'C:\\Users\\ann\\AppData\\Local\\runnerlab',
  ],
  ['win32', {}, 'C:\\Users\\ann', 'C:\\Users\\ann\\AppData\\Local\\runnerlab'],
  ['linux', { RUNNERLAB_ARCHIVE: '/backup/ci' }, '/home/ann', '/backup/ci'],
  ['linux', { RUNNERLAB_ARCHIVE: '' }, '/home/ann', '/home/ann/.local/share/runnerlab'],
] as const)('on %s with %o', (platform, env, home, folder) => {
  expect(archiveFolder(env, platform, home)).toBe(folder)
})

test('a relative folder in RUNNERLAB_ARCHIVE is meant from the current folder', () => {
  expect(archiveFolder({ RUNNERLAB_ARCHIVE: 'backup/ci' }, 'linux', '/home/ann')).toBe(path.posix.resolve('backup/ci'))
  expect(path.posix.isAbsolute(archiveFolder({ RUNNERLAB_ARCHIVE: 'x' }, 'linux', '/home/ann'))).toBe(true)
})
