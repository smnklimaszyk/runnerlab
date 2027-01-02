import type { History } from '../contract.ts'
import { partsOf } from './parts.ts'
import { byRepository, type NamedRows, runsOfQueue, runsOfRequests, withNames } from './rows.ts'

/** The runs of a repository, and which of them belong together (rules 2.6 and 2.7). */
export interface Found {
  /** The names in `doneWhen`. */
  names: readonly string[]
  runs: readonly NamedRows[]
  /** Of every pull request, and of every state of the merge queue. */
  requests: NamedRows[][]
  merges: NamedRows[][]
  /** The ids of the pushes that started only some of the workflows. */
  parts: ReadonlySet<number>
}

/** `doneWhen`: for every repository its names, or null if there is no entry. */
export const findPushes = (history: History, doneWhen: readonly (readonly string[] | null)[]): Found[] =>
  byRepository(history).map((rows, repository) => {
    const names = doneWhen[repository] ?? []
    const runs = withNames(rows, names)
    const parts = partsOf(runs, ({ required }) => required)
    return { names, runs, requests: runsOfRequests(runs), merges: runsOfQueue(runs), parts }
  })
