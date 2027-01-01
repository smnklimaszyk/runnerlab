import { randomBytes } from 'node:crypto'
import { linkSync, lstatSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { Settings } from '../core/contract.ts'
import { readSettings } from '../settings/read.ts'
import { Problem } from './problems.ts'
import type { World } from './world.ts'

export const FILE = 'runnerlab.yml'
const settingsPath = (world: Pick<World, 'folder'>) => path.join(world.folder, FILE)

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** `runnerlab.yml` of the current folder, or what is wrong with it, or null if there is none or nothing is in it. */
export function loadSettings(
  world: Pick<World, 'folder'>,
): { text: string; settings: Settings } | { wrong: string } | null {
  let text: string
  try {
    text = readFileSync(settingsPath(world), 'utf8')
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null
    throw new Problem(`Cannot read ${settingsPath(world)}: ${messageOf(error)}`)
  }
  if (text.trim() === '') return null
  const result = readSettings(text)
  if ('settings' in result) return { text, settings: result.settings }
  return { wrong: result.problems.map(({ line, message }) => `${FILE}, line ${line}: ${message}`).join('\n') }
}

/** Writes the first `runnerlab.yml`. Returns false if there is one now, because another import was faster. */
export function createSettings(world: Pick<World, 'folder'>, text: string): boolean {
  const file = settingsPath(world)
  // it has the names of private repositories
  const onlyOwner = 0o600
  try {
    try {
      // unlike a new name, a link never replaces a file
      writeInOneStep(file, text, onlyOwner, linkSync)
    } catch {
      // there is a file, or this file system has no hard links
      if (lstatSync(file, { throwIfNoEntry: false }) === undefined) writeInOneStep(file, text, onlyOwner, renameSync)
      else if (loadSettings(world) !== null) return false
      else writeInOneStep(realpathSync(file), text, onlyOwner, renameSync)
    }
    return true
  } catch (error) {
    if (error instanceof Problem) throw error
    throw new Problem(`Cannot write ${file}: ${messageOf(error)}`)
  }
}

/** Puts a new text in the place of `runnerlab.yml`. A link to it stays a link. */
export function replaceSettings(world: Pick<World, 'folder'>, text: string): void {
  const file = realpathSync(settingsPath(world))
  writeInOneStep(file, text, statSync(file).mode, renameSync)
}

/** Writes a file under a temporary name and then gives it its own, so that it is never half written. */
function writeInOneStep(
  file: string,
  text: string,
  mode: number,
  giveName: (temporary: string, file: string) => void,
): void {
  // nobody can guess the name and put a link there that leads to another file
  const temporary = `${file}.${randomBytes(8).toString('hex')}.tmp`
  try {
    writeFileSync(temporary, text, { flag: 'wx', mode })
    giveName(temporary, file)
  } finally {
    rmSync(temporary, { force: true })
  }
}
