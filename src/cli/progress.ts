import { cleanName } from '../core/names.ts'
import { wrap } from '../core/view/terminal.ts'
import type { World } from './world.ts'

/** Without a terminal, for example in the log of a daily import, a line is printed at most this often. */
const SELDOM = 10 * 60_000

const WIDEST = 80

/**
 * A message without invisible characters, which could move or colour other text. If somebody reads it in a terminal,
 * long lines are broken between words. Lines that begin with a space stay, because they are there to be copied.
 */
export function readable(world: Pick<World, 'terminal'>, text: string): string {
  const lines = text.split('\n').map(cleanName)
  if (!world.terminal) return lines.join('\n')
  const columns = Math.min(WIDEST, world.terminal.columns())
  return lines.map((line) => (line.startsWith(' ') ? line : wrap(line, columns).join('\n'))).join('\n')
}

export interface Progress {
  /** What the program does now. In a terminal every text takes the place of the one before. */
  show(text: string): void
  /** A line about a problem. */
  note(text: string): void
  /** A line of the result. */
  say(text: string): void
  /** Takes the last text away. */
  clear(): void
}

export function createProgress(world: Pick<World, 'now' | 'out' | 'err' | 'terminal'>): Progress {
  let last = world.now()
  let open = false
  const clear = () => {
    if (open) world.err('\r\u001B[K')
    open = false
  }
  return {
    show(text) {
      if (world.terminal) {
        world.err(`\r\u001B[K${text.slice(0, world.terminal.columns() - 1)}`)
        open = true
      } else if (world.now() - last >= SELDOM) {
        // not on the error output, because cron sends a mail about it
        world.out(`${text}\n`)
        last = world.now()
      }
    },
    note(text) {
      clear()
      world.err(`${readable(world, text)}\n`)
    },
    say(text) {
      clear()
      world.out(`${readable(world, text)}\n`)
    },
    clear,
  }
}
