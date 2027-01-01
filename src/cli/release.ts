import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { World } from './world.ts'

/** scripts/build.ts puts the version and its date in the place of this name. */
declare const RUNNERLAB_RELEASE: World['release'] | undefined

/** Version and date. When the program runs from its source, they come from the files. */
export const release = (): World['release'] =>
  typeof RUNNERLAB_RELEASE === 'undefined' ? readRelease(path.join(import.meta.dirname, '../..')) : RUNNERLAB_RELEASE

/** The version in package.json with the date that CHANGELOG.md gives it. Both files must agree. */
export function readRelease(root: string): World['release'] {
  const read = (name: string) => readFileSync(path.join(root, name), 'utf8')
  const version = /^ {2}"version": "(.+)",$/m.exec(read('package.json'))?.[1]
  const [, newest, date] = /^## (\S+) \((\d{4}-\d\d-\d\d)\)$/m.exec(read('CHANGELOG.md')) ?? []
  if (version === undefined || newest !== version || date === undefined) {
    throw new Error(`The first heading of CHANGELOG.md must be "## ${version} (<date>)".`)
  }
  return { version, date }
}
