import { GitHubProblem } from '../github/client.ts'
import type { Progress } from './progress.ts'
import { FILE } from './settings.ts'

/** After so many repositories in a row without an answer GitHub answers nothing at all. */
const GIVE_UP = 3

/** The repositories that an import leaves out because of a problem, so that all others are saved. */
export interface LeftOut {
  names: readonly string[]
  /** Leaves out one repository and says why. Throws the problem if it must end the import. `others`: so many are left. */
  add(name: string, problem: unknown, others: number): void
  /** Does something for every repository, and leaves out those with a problem. */
  each<T extends { name: string }, U>(all: readonly T[], action: (one: T) => Promise<U>): Promise<U[]>
}

export function createLeftOut(progress: Progress): LeftOut {
  const names: string[] = []
  const add: LeftOut['add'] = (name, problem, others) => {
    // a token that is refused, or a version that is too old, is a problem of all of them
    if (!isOfOne(problem) || others === 0) throw problem
    names.push(name)
    const isGone = problem.kind === 'not found'
    const hint = isGone ? `\nIf it no longer exists, take it out of this command and of ${FILE}.` : ''
    progress.note(`${name} is left out. ${problem.message}${hint}`)
  }
  const each: LeftOut['each'] = async (all, action) => {
    const results = []
    let silent = 0
    for (const [i, one] of all.entries()) {
      try {
        results.push(await action(one))
        silent = 0
      } catch (error) {
        silent = error instanceof GitHubProblem && error.kind === 'unavailable' ? silent + 1 : 0
        if (silent === GIVE_UP) throw error
        add(one.name, error, results.length + all.length - i - 1)
      }
    }
    return results
  }
  return { names, add, each }
}

/** Whether a problem can be that of one repository or one run. */
export const isOfOne = (problem: unknown): problem is GitHubProblem =>
  problem instanceof GitHubProblem && problem.kind !== 'refused' && problem.kind !== 'outdated'
