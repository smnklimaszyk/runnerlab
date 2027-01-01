import type { Ms } from '../core/contract.ts'

/** Everything that the program gets from outside, so that a test can run all of it. */
export interface World {
  release: { version: string; date: string }
  args: readonly string[]
  env: Readonly<Record<string, string | undefined>>
  platform: string
  home: string
  /** The current folder, in which `runnerlab.yml` is. */
  folder: string
  /** The time zone of this computer. */
  timeZone: string
  now(): Ms
  sleep(time: Ms, signal: AbortSignal): Promise<void>
  fetch: typeof fetch
  /** Results. */
  out(text: string): void
  /** Progress, questions and problems. */
  err(text: string): void
  /** null: nobody is there who could answer. */
  terminal: { ask(question: string): Promise<string>; columns(): number } | null
  /** The login of GitHub's own command line tool, or null. */
  ghToken(): Promise<string | null>
  /** Ctrl+C. */
  signal: AbortSignal
}
