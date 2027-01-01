import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { diskError, onEvery } from '../../test/disk.ts'
import { Problem } from './problems.ts'
import { createSettings, loadSettings, replaceSettings } from './settings.ts'

let folder: string
let file: string
beforeEach(() => {
  folder = mkdtempSync(path.join(tmpdir(), 'runnerlab-settings-'))
  file = path.join(folder, 'runnerlab.yml')
})
afterEach(() => {
  rmSync(folder, { recursive: true, force: true })
})

const FIRST = 'version: 1\ntimeZone: Europe/Berlin\n'
const OTHER = 'version: 1\ntimeZone: America/New_York\n'
const text = (name = file) => readFileSync(name, 'utf8')
const mode = (name = file) => statSync(name).mode & 0o777
/** A file system without hard links, for example exFAT. */
const noLinks = () =>
  onEvery('linkSync', () => {
    throw diskError('ENOTSUP')
  })

describe('the first runnerlab.yml', () => {
  test.each([
    ['', () => {}],
    [' on a file system without hard links', noLinks],
  ])('is written, and only its owner can read it%s', (_, prepare) => {
    prepare()
    expect(createSettings({ folder }, FIRST)).toBe(true)
    expect(text()).toBe(FIRST)
    expect(mode()).toBe(0o600)
    expect(readdirSync(folder)).toEqual(['runnerlab.yml'])
  })
  test('gets its name when it is complete', () => {
    let before: unknown = null
    onEvery('linkSync', (from) => {
      before = { complete: text(String(from)), there: existsSync(file) }
    })
    createSettings({ folder }, FIRST)
    expect(before).toEqual({ complete: FIRST, there: false })
  })
  test.each([
    ['', () => {}],
    [' on a file system without hard links', noLinks],
  ])('does not replace one that another import has written meanwhile%s', (_, prepare) => {
    prepare()
    writeFileSync(file, OTHER)
    expect(createSettings({ folder }, FIRST)).toBe(false)
    expect(text()).toBe(OTHER)
    expect(readdirSync(folder)).toEqual(['runnerlab.yml'])
  })
  test.each(['', '\n  \n'])('takes the place of an empty one: %j', (empty) => {
    writeFileSync(file, empty)
    expect(loadSettings({ folder })).toBe(null)
    expect(createSettings({ folder }, FIRST)).toBe(true)
    expect(text()).toBe(FIRST)
    expect(readdirSync(folder)).toEqual(['runnerlab.yml'])
  })
  test('one that may not be read is named, and is not replaced', () => {
    writeFileSync(file, OTHER)
    let mayRead = false
    onEvery('readFileSync', () => {
      if (!mayRead) throw diskError('EACCES')
    })
    expect(() => loadSettings({ folder })).toThrow(`Cannot read ${file}: EACCES`)
    expect(() => createSettings({ folder }, FIRST)).toThrow(`Cannot read ${file}: EACCES`)
    mayRead = true
    expect(text()).toBe(OTHER)
    expect(readdirSync(folder)).toEqual(['runnerlab.yml'])
  })
  test('a link to nothing is not replaced', () => {
    symlinkSync(path.join(folder, 'nowhere/settings.yml'), file)
    expect(() => createSettings({ folder }, FIRST)).toThrow(Problem)
    expect(() => createSettings({ folder }, FIRST)).toThrow(`Cannot write ${file}: ENOENT`)
    expect(lstatSync(file).isSymbolicLink()).toBe(true)
    expect(readdirSync(folder)).toEqual(['runnerlab.yml'])
  })
  test('if it cannot be written, nothing stays behind', () => {
    noLinks()
    onEvery('renameSync', () => {
      throw diskError('EACCES')
    })
    expect(() => createSettings({ folder }, FIRST)).toThrow(`Cannot write ${file}: EACCES`)
    expect(readdirSync(folder)).toEqual([])
  })
})

describe('a changed runnerlab.yml', () => {
  test('keeps its rights', () => {
    writeFileSync(file, FIRST)
    chmodSync(file, 0o640)
    replaceSettings({ folder }, OTHER)
    expect([text(), mode()]).toEqual([OTHER, 0o640])
    expect(readdirSync(folder)).toEqual(['runnerlab.yml'])
  })
  test('that is a link stays a link', () => {
    const target = path.join(folder, 'team.yml')
    writeFileSync(target, FIRST)
    symlinkSync(target, file)
    replaceSettings({ folder }, OTHER)
    expect([text(target), readlinkSync(file)]).toEqual([OTHER, target])
  })
  test('other files and links in the folder are not touched', () => {
    writeFileSync(file, FIRST)
    const notes = path.join(folder, 'notes')
    writeFileSync(notes, 'my own notes')
    // whoever can write into the folder can guess a fixed name, and a link there would lead to any file
    symlinkSync(notes, `${file}.tmp`)
    replaceSettings({ folder }, OTHER)
    expect([text(), text(notes), readlinkSync(`${file}.tmp`)]).toEqual([OTHER, 'my own notes', notes])
    expect(readdirSync(folder).toSorted()).toEqual(['notes', 'runnerlab.yml', 'runnerlab.yml.tmp'])
  })
  test('that cannot be written stays as it was', () => {
    writeFileSync(file, FIRST)
    onEvery('renameSync', () => {
      throw diskError('EACCES')
    })
    expect(() => replaceSettings({ folder }, OTHER)).toThrow('EACCES')
    expect(text()).toBe(FIRST)
    expect(readdirSync(folder)).toEqual(['runnerlab.yml'])
  })
})
