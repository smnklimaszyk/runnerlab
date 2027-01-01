#!/usr/bin/env node
// oxlint-disable-next-line import/no-unassigned-import -- it checks the version of Node before anything else runs
import './node.ts'
import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { setTimeout as pause } from 'node:timers/promises'
import { isTimeZone } from '../settings/schema.ts'
import { createAsk } from './ask.ts'
import { main } from './main.ts'
import { EXIT } from './problems.ts'
import { release } from './release.ts'

// The real world for the program: this computer, its terminal, its clock and GitHub.

const { env, platform, stderr, stdin, stdout } = process
/** The longest time that a timer of Node can wait. */
const LONGEST = 2 ** 31 - 1
/** Some terminals say that they have 0 columns. */
const UNKNOWN_WIDTH = 80

// The first Ctrl+C lets the program save what it has read, the second one ends it at once.
const controller = new AbortController()
const stop = () => {
  if (controller.signal.aborted) process.exit(EXIT.stopped)
  controller.abort(new Error('stopped'))
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)

// Whoever reads only the first lines, for example `head`, closes the other end. A report then has nothing left to do. But
// an import goes on, because it is there to save the history.
const isImport = process.argv.includes('import')
for (const output of [stdout, stderr]) {
  output.on('error', (error: Error & { code?: string }) => {
    if (error.code !== 'EPIPE') throw error
    if (output === stdout && !isImport) process.exit(EXIT.done)
  })
}

/**
 * The login of gh. This can renew a login that has expired, and gh warns that the login is lost if that is interrupted:
 * so it has no time limit, and Ctrl+C does not reach it.
 */
function ghToken(): Promise<string | null> {
  // Without this variable Windows starts a gh.exe of the current folder rather than the real one. It must be set in this
  // process, because libuv, which looks for the program, reads it here.
  if (platform === 'win32') env['NoDefaultCurrentDirectoryInExePath'] = '1'
  return new Promise((resolve) => {
    const gh = spawn('gh', ['auth', 'token', '--hostname', 'github.com'], {
      detached: true,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    })
    let text = ''
    gh.stdout.on('data', (data: Buffer) => (text += data.toString()))
    gh.once('error', () => resolve(null))
    gh.once('close', (code) => resolve(code === 0 ? text.trim() || null : null))
  })
}

/** Node says no time zone, or one that it does not accept itself, if `TZ` is empty or has a form that it cannot read. */
const timeZoneOf = (name: string | undefined) => (name !== undefined && isTimeZone(name) ? name : 'UTC')

process.exitCode = await main({
  release: release(),
  args: process.argv.slice(2),
  env,
  platform,
  home: homedir(),
  folder: process.cwd(),
  timeZone: timeZoneOf(Intl.DateTimeFormat().resolvedOptions().timeZone),
  now: () => Date.now(),
  sleep: (time, signal) => pause(Math.min(LONGEST, Math.max(0, time)), undefined, { signal }),
  fetch,
  out: (text) => stdout.write(text),
  err: (text) => stderr.write(text),
  terminal:
    stdin.isTTY && stderr.isTTY
      ? { ask: createAsk(stdin, stderr, controller.signal, stop), columns: () => stderr.columns || UNKNOWN_WIDTH }
      : null,
  ghToken,
  signal: controller.signal,
})
