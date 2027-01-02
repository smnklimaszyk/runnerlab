import type * as z from 'zod'
import type { Ms, Stretch } from '../core/contract.ts'
import { cleanName, isRepositoryName } from '../core/names.ts'
import { HIDDEN_RUNS, LIST_END } from '../core/thresholds.ts'
import {
  branchRules,
  type GitHubJob,
  gitHubRepository,
  type GitHubRun,
  gitHubUser,
  isMuch,
  listOfJobs,
  listOfRepositories,
  listOfRuns,
} from './answers.ts'
import { type Client, GitHubProblem } from './client.ts'

const SECOND = 1000
const DAY = 86_400_000
/** The rows of a page. */
const PAGE = 100
/** GitHub ends a request that takes it more than 10 seconds, and advises to ask for fewer rows then. */
const SMALL_PAGE = 10

export interface Repository {
  id: number
  name: string
  private: boolean
  defaultBranch: string
}
export interface ListedRepository extends Repository {
  archived: boolean
  /** The time of the last push to it. */
  pushed: string | null
}

/** Asks and checks that the answer has the form that the program expects. */
async function ask<T extends z.ZodType>(
  client: Client,
  form: T,
  path: string,
  query?: Record<string, string | number>,
  retries?: number,
): Promise<z.output<T>> {
  const result = form.safeParse(await client.get(path, query, retries))
  if (result.success) return result.data
  const issue = result.error.issues[0]
  throw new GitHubProblem(
    'unexpected',
    `GitHub's answer has a form that this version does not know (${issue?.path.join('.')}: ${issue?.message}). ` +
      'Please look for a newer version of Runner Lab.',
  )
}

const pathOf = (repository: { name: string }) =>
  `/repos/${repository.name.split('/').map(encodeURIComponent).join('/')}`

const toRepository = (row: z.output<typeof gitHubRepository>): ListedRepository => ({
  id: row.id,
  name: row.full_name,
  private: row.private,
  defaultBranch: row.default_branch,
  archived: row.archived,
  pushed: row.pushed_at,
})

/** Finds a repository, also by a name that it had before. The answer carries the name of today. */
export async function getRepository(client: Client, name: string): Promise<Repository> {
  if (!isRepositoryName(name)) throw new GitHubProblem('not found', `"${name}" is not the name of a repository.`)
  const row = await ask(client, gitHubRepository, pathOf({ name }))
  return { id: row.id, name: row.full_name, private: row.private, defaultBranch: row.default_branch }
}

/** The repositories of an organisation or a person that the token can see. */
export async function repositoriesOf(client: Client, owner: string): Promise<ListedRepository[]> {
  const name = encodeURIComponent(owner)
  try {
    return await allPages(client, `/orgs/${name}/repos`)
  } catch (error) {
    if (!isKind(error, 'not found')) throw error
  }
  const me = await ask(client, gitHubUser, '/user').catch((error: unknown) => {
    // the token of a workflow belongs to nobody
    if (isKind(error, 'forbidden')) return null
    throw error
  })
  if (me?.login.toLowerCase() === owner.toLowerCase()) return allPages(client, '/user/repos', { affiliation: 'owner' })
  return allPages(client, `/users/${name}/repos`).catch((error: unknown) => {
    if (!isKind(error, 'not found')) throw error
    const message = `GitHub finds no owner with the name ${owner}. Write a repository as owner/name.`
    throw new GitHubProblem('not found', message)
  })
}

async function allPages(client: Client, path: string, query: Record<string, string> = {}): Promise<ListedRepository[]> {
  const rows: ListedRepository[] = []
  for (let page = 1; ; page++) {
    const answer = await ask(client, listOfRepositories, path, { ...query, per_page: PAGE, page })
    if (answer.length === 0) return rows
    rows.push(...answer.map(toRepository))
  }
}

const isKind = (error: unknown, ...kinds: GitHubProblem['kind'][]) =>
  error instanceof GitHubProblem && kinds.includes(error.kind)

/** A time as GitHub writes it. */
export const textOf = (time: Ms): string => `${new Date(time).toISOString().slice(0, 19)}Z`

interface Page<T> {
  counted: number
  rows: T[]
}
/** One reading of a list: how many rows GitHub counts, and those that it showed, by their ids. */
interface Reading<T> {
  counted: number
  rows: Map<number, T>
}

/**
 * Reads a list in full pages, or in small ones if GitHub gives no answer. `retries`: how often it then asks again. Without
 * it, it waits for a minute.
 */
async function inPages<T>(read: (size: number, retries?: number) => Promise<T>, retries?: number): Promise<T> {
  try {
    return await read(PAGE, 1)
  } catch (error) {
    if (!isKind(error, 'unavailable')) throw error
    return read(SMALL_PAGE, retries)
  }
}

/** Reads all pages that the count promises, also those behind a page that is not full. */
async function readPages<T extends { id: number }>(
  page: (number: number) => Promise<Page<T>>,
  first: Page<T>,
  size: number,
  most = Infinity,
): Promise<Reading<T>> {
  let { counted } = first
  const rows = new Map(first.rows.map((row) => [row.id, row]))
  for (let number = 2; (number - 1) * size < Math.min(counted, most); number++) {
    const next = await page(number)
    counted = Math.max(counted, next.counted)
    for (const row of next.rows) rows.set(row.id, row)
  }
  return { counted, rows }
}

const missingIn = ({ counted, rows }: Reading<unknown>) => counted - rows.size
/**
 * A list can move while it is read, because GitHub deletes runs. So it is read once more if rows are missing. A deleted
 * run must not hide another one that is missing, so every reading is compared only with its own rows.
 */
const mustRead = (readings: readonly Reading<unknown>[]) =>
  readings.length < 2 && readings.every((reading) => missingIn(reading) > 0)

/** The rows of all readings, and the numbers of the best one. */
function together<T>(readings: readonly Reading<T>[]): { all: T[]; counted: number; shown: number } {
  const best = readings.reduce((a, b) => (missingIn(b) < missingIn(a) ? b : a))
  const all = new Map(readings.flatMap(({ rows }) => [...rows]))
  return { all: [...all.values()], counted: best.counted, shown: best.rows.size }
}

/** How many runs GitHub counts, and how many of them it showed. */
interface Counts {
  counted: number
  shown: number
}
export interface RunList extends Counts {
  runs: GitHubRun[]
  /** The parts of the time of which it counts more than it showed. */
  hidden: (Stretch & Counts)[]
}

/** Rule 1.7: whether so many runs are missing that somebody has to hear of it. */
export const isIncomplete = ({ counted, shown }: Counts): boolean =>
  counted - shown > HIDDEN_RUNS && isMuch(counted - shown, counted)

/**
 * Every run that was created from `from` until just before `to`, both whole seconds. GitHub ends a filtered list after
 * 1,000 rows without an error (rule 1.7), so the time is halved until every part has fewer.
 */
export async function listRuns(
  client: Client,
  repository: Repository,
  from: Ms,
  to: Ms,
  onPage?: (runs: readonly GitHubRun[]) => void,
): Promise<RunList> {
  const created = between({ from, to })
  // null: the list ends too early
  const list = await inPages(async (size, retries) => {
    const page = async (number: number) => {
      const query = { created, exclude_pull_requests: 'true', per_page: size, page: number }
      const answer = await ask(client, listOfRuns, `${pathOf(repository)}/actions/runs`, query, retries)
      onPage?.(answer.workflow_runs)
      return { counted: answer.total_count, rows: answer.workflow_runs }
    }
    const readings: Reading<GitHubRun>[] = []
    while (mustRead(readings)) {
      const first = await page(1)
      if (first.counted >= LIST_END && to - from > SECOND) return null
      readings.push(await readPages(page, first, size, LIST_END))
    }
    return together(readings)
  })
  if (list === null) {
    const middle = middleOf({ from, to })
    const older = await listRuns(client, repository, from, middle, onPage)
    const newer = await listRuns(client, repository, middle, to, onPage)
    return {
      runs: [...older.runs, ...newer.runs],
      counted: older.counted + newer.counted,
      shown: older.shown + newer.shown,
      hidden: [...older.hidden, ...newer.hidden],
    }
  }
  const { all, counted, shown } = list
  return { runs: all, counted, shown, hidden: counted > shown ? [{ from, to, counted, shown }] : [] }
}

/** A time in whole seconds as the lists of GitHub want it. There the end belongs to it. */
const between = ({ from, to }: Stretch) => `${textOf(from)}..${textOf(to - SECOND)}`
const middleOf = ({ from, to }: Stretch): Ms => from + Math.floor((to - from) / 2 / SECOND) * SECOND

export interface JobList {
  /** The jobs of all attempts of a run. */
  jobs: GitHubJob[]
  /** How many GitHub counts. */
  counted: number
}

/**
 * How long it waits for the jobs of a run if GitHub gives no answer: a minute; or only seconds, because it shows those of
 * other runs; or not at all, because an earlier import had no answer either.
 */
export type Patience = 'long' | 'short' | 'none'

/** The jobs of a run, or null if GitHub does not have it any more. */
export async function listJobs(
  client: Client,
  repository: Repository,
  run: number,
  patience: Patience = 'long',
): Promise<JobList | null> {
  const path = `${pathOf(repository)}/actions/runs/${run}`
  const read = async (size: number, retries?: number) => {
    const page = async (number: number) => {
      const query = { filter: 'all', per_page: size, page: number }
      const answer = await ask(client, listOfJobs, `${path}/jobs`, query, retries)
      return { counted: answer.total_count, rows: answer.jobs }
    }
    const readings: Reading<GitHubJob>[] = []
    while (mustRead(readings)) readings.push(await readPages(page, await page(1), size))
    return together(readings)
  }
  try {
    const { all, counted } =
      patience === 'none' ? await read(SMALL_PAGE, 0) : await inPages(read, patience === 'long' ? undefined : 1)
    return { jobs: all, counted }
  } catch (error) {
    if (!isKind(error, 'not found')) throw error
    if (await isGone(client, path)) return null
    throw new GitHubProblem('unavailable', 'GitHub does not find these jobs.')
  }
}

/** Whether GitHub does not find something. */
async function isGone(client: Client, path: string): Promise<boolean> {
  try {
    await client.get(path, { exclude_pull_requests: 'true' })
    return false
  } catch (error) {
    if (isKind(error, 'not found')) return true
    throw error
  }
}

/** Names of the checks that the rules of the default branch demand before merging, as far as the token may read them. */
export async function requiredChecks(client: Client, repository: Repository): Promise<string[]> {
  const path = `${pathOf(repository)}/rules/branches/${encodeURIComponent(repository.defaultBranch)}`
  try {
    const rules = await ask(client, branchRules, path, { per_page: PAGE })
    return rules.flatMap((rule) => rule.parameters.required_status_checks.map(({ context }) => cleanName(context)))
  } catch (error) {
    if (isKind(error, 'not found', 'forbidden')) return []
    throw error
  }
}

/** GitHub leaves over single old runs. So its history begins with the first one that is followed by another so soon. */
const NEXT_RUN = 30 * DAY
/** Without a filter GitHub counts and shows no more runs than this. */
const MOST = 40_000
/** So many runs are more than a few old ones that were left over. */
const SOME = 10

export interface Oldest {
  created: Ms
  /** So many runs of this workflow it had before and deleted. */
  deleted: number
  /** So many runs it has in all. */
  runs: number
}

/** Since when GitHub has the runs of a repository. null: there are none. `all`: the time in which it can have some. */
export async function oldestRun(client: Client, repository: Repository, all: Stretch): Promise<Oldest | null> {
  const read = (query: Record<string, string | number>) =>
    ask(client, listOfRuns, `${pathOf(repository)}/actions/runs`, { exclude_pull_requests: 'true', ...query })
  const { total_count: total } = await read({ per_page: 1 })
  let count = total
  let time: { created: string } | null = null
  if (count >= MOST) {
    // the oldest ones are behind the end of the list: look for a time that has only a few hundred of them
    let [low, high] = [all.from, all.to]
    while (count >= LIST_END && high - low > SECOND) {
      const middle = middleOf({ from: low, to: high })
      const { total_count: before } = await read({ created: between({ from: all.from, to: middle }), per_page: 1 })
      if (before < SOME) low = middle
      else [high, count] = [middle, before]
    }
    time = { created: between({ from: all.from, to: high }) }
  }
  // the newest runs are on the first page
  const rows: GitHubRun[] = []
  for (let page = Math.ceil(count / PAGE); page > 0 && rows.length < 2; page--) {
    rows.push(...(await read({ ...time, per_page: PAGE, page })).workflow_runs)
  }
  const last = rows
    .map((run) => ({ workflow: run.workflow_id, number: run.run_number, created: Date.parse(run.created_at) }))
    .toSorted((a, b) => a.created - b.created)
  const next = (i: number) => last[i + 1]?.created ?? Infinity
  const first = last.find(({ created }, i) => next(i) - created <= NEXT_RUN) ?? last[0]
  if (!first) return null
  // GitHub counts the runs of every workflow
  const older = last.filter(({ workflow, created }) => workflow === first.workflow && created < first.created)
  return { created: first.created, deleted: first.number - 1 - older.length, runs: total }
}
