import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { onTestFinished } from 'vitest'

// Faults of a disk. Tests cannot make a real disk fail, so they put something in front of the functions of `node:fs`.

type Watched = 'closeSync' | 'fsyncSync' | 'linkSync' | 'openSync' | 'readFileSync' | 'renameSync' | 'statSync'

/** Runs `before` with the arguments of every call of a function until the test ends. If it throws, the call fails. */
export function onEvery<Name extends Watched>(
  name: Name,
  before: (...args: Parameters<(typeof fs)[Name]>) => void,
): void {
  const real = fs[name] as (...args: Parameters<(typeof fs)[Name]>) => unknown
  const replace = (value: unknown) => {
    Object.assign(fs, { [name]: value })
    syncBuiltinESMExports()
  }
  replace((...args: Parameters<(typeof fs)[Name]>) => {
    before(...args)
    return real(...args)
  })
  onTestFinished(() => replace(real))
}

/** An error like those of Node. For some numbers it knows no name. */
export const diskError = (code: string, errno = -1): Error =>
  Object.assign(new Error(`${code}: an invented fault`), { code, errno })
