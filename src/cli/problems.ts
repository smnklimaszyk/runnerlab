/** What the program ends with. */
export const EXIT = {
  done: 0,
  failed: 1,
  /** Wrong command or wrong `runnerlab.yml`. */
  usage: 2,
  /** Runs were deleted on GitHub before this import could save them. */
  lost: 3,
  /** Ctrl+C. */
  stopped: 130,
} as const

/** A message for the user, printed without a stack. */
export class Problem extends Error {
  readonly exit: number
  constructor(message: string, exit: number = EXIT.failed) {
    super(message)
    this.exit = exit
  }
}
