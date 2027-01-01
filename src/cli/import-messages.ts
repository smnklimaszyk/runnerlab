import { hasRuns, readReads, repositoriesIn } from '../archive/archive.ts'
import { counted, dayInWords, grouped, listed } from '../core/answer/words.ts'
import type { Ms, Stretch } from '../core/contract.ts'
import { isQuiet } from '../core/workload/gaps.ts'
import { isMuch } from '../github/answers.ts'
import { type Client, GitHubProblem } from '../github/client.ts'
import { isIncomplete, type Oldest, oldestRun, type Repository } from '../github/lists.ts'
import { dayOf } from './calendar.ts'
import type { Loaded } from './load.ts'
import type { Progress } from './progress.ts'
import { FILE, loadSettings } from './settings.ts'
import { IMPORT_AGAIN } from './stretches.ts'
import { hasJobs, type Work } from './work.ts'
import type { World } from './world.ts'

// What an import says, apart from its progress. What somebody has to do something about goes to the error output.

const DAY = 86_400_000
/** So old runs mean that GitHub already keeps them as long as it can. */
const KEPT_LONGEST = 390 * DAY
/** Of runs whose jobs GitHub did not show, so many are named. */
const NAMED = 5
/** What reports do because of them. */
const LEAVE_OUT =
  'leave out the days on which they can have run, unless an earlier import had read them after their run had ended.'

/**
 * After a rewrite a repository often has the name that another one had before. The same command is then about the new
 * one, and nobody would notice that the history of the old one ends. Returns whether it is so, because that is a failure:
 * it is said only once, and many people only hear of failures.
 */
export function tellReplaced(root: string, repositories: readonly Repository[], progress: Progress): boolean {
  const reads = repositoriesIn(root).flatMap((place) => readReads(root, place).reads)
  const inOrder = reads.toSorted((a, b) => Date.parse(a.at) - Date.parse(b.at))
  // whose name it was in the newest import that knows this name
  const before = new Map(inOrder.map(({ repository: { id, name } }) => [name.toLowerCase(), id]))
  let isReplaced = false
  for (const { name } of repositories) {
    const last = before.get(name.toLowerCase())
    if (last === undefined || repositories.some(({ id }) => id === last)) continue
    isReplaced = true
    progress.note(
      `${name} is another repository than before. The one that had this name (id ${last}) is not imported by this ` +
        'command any more. If it still exists, add its new name to the command.',
    )
  }
  return isReplaced
}

/** Somebody can have deleted them too, but the usual reason is that GitHub deletes old runs. */
export function tellLost({ repository, lost }: Work, progress: Progress): void {
  if (lost === 0) return
  const [were, them] = lost === 1 ? ['was', 'it'] : ['were', 'them']
  progress.note(
    `At least ${counted(lost, 'run')} of ${repository.name} ${were} deleted on GitHub before this import could save ` +
      `${them}. GitHub deletes old runs, so import often, best every day. If one of your workflows deletes runs, let it ` +
      'keep them for at least a week.',
  )
}

/** The first lines: how much there is to do. */
export function planOf(
  works: readonly Work[],
  timeZone: string,
  today: string,
  timeLeft: (runs: number) => string,
): string {
  const lines = works.map(({ repository: { name }, listed: { runs, oldest }, counts, slices }) => {
    if (oldest === null) return `${name}: ${counts.counted > counts.shown ? 'GitHub shows ' : ''}no runs in this time`
    const open = slices.reduce((sum, slice) => sum + slice.runs.length, 0)
    const state = open === 0 ? 'all saved already' : `${open === runs ? 'all' : grouped(open)} of them to be read`
    return `${name}: ${counted(runs, 'run')} since ${dayInWords(dayOf(oldest, timeZone), today)}, ${state}`
  })
  const requests = works.flatMap(({ slices }) => slices.flatMap(({ runs }) => runs.filter(hasJobs))).length
  if (requests > 0) {
    const what = `${counted(requests, 'request')}, one for every run that GitHub did not skip: ${timeLeft(requests)}.`
    lines.push(`${what} Ctrl+C stops at any time, and the same command then goes on from there.`)
  }
  return lines.join('\n')
}

export function tellLoaded({ runs, jobs, deleted }: Loaded, root: string, progress: Progress): void {
  if (runs > 0) progress.say(`Saved ${counted(runs, 'run')} with ${counted(jobs, 'job')} in\n  ${root}`)
  if (deleted > 0) {
    const whose = deleted === 1 ? 'its' : 'their'
    progress.say(`GitHub deleted ${counted(deleted, 'run')} before ${whose} jobs could be read.`)
  }
}

/**
 * Says what GitHub has and did not show. Returns whether the import has failed because of it. If GitHub never shows the
 * jobs of a run, that is only the first time a failure: whoever hears of the same one every day does not listen any more.
 */
export function tellMissing({ unread }: Loaded, works: readonly Work[], progress: Progress): boolean {
  const [first, again] = [unread.filter(({ isFirst }) => isFirst), unread.filter(({ isFirst }) => !isFirst)]
  if (again.length > 0) {
    const what = `GitHub still does not show the jobs of ${counted(again.length, 'run')}.`
    progress.say(`${what} Reports ${LEAVE_OUT}\n${namesOf(again)}`)
  }
  if (first.length > 0) {
    const what = `GitHub did not show the jobs of ${counted(first.length, 'run')}. The next import asks again.`
    progress.note(`${what} Until it gets them, reports ${LEAVE_OUT}\n${namesOf(first)}`)
  }
  let isMissing = first.length > 0
  for (const { repository, counts } of works) {
    if (!counts.hidden.some((list) => isMuch(list.counted - list.shown, list.counted))) continue
    const shown = counts.shown === 0 ? 'none' : `only ${grouped(counts.shown)} of them`
    const what = `GitHub counts ${counted(counts.counted, 'run')} of ${repository.name}, but showed ${shown}.`
    if (counts.hidden.some(isIncomplete)) {
      isMissing = true
      progress.note(`${what} The next import reads the list again.`)
    } else progress.say(`${what} Reports leave out the days on which too many are missing.`)
  }
  return isMissing
}

/** The addresses of runs whose jobs GitHub did not show, and why. */
function namesOf(runs: Loaded['unread']): string {
  const lines = runs
    .slice(0, NAMED)
    .map(({ repository, run, why }) => `  https://github.com/${repository}/actions/runs/${run}\n    ${why}`)
  if (runs.length > NAMED) lines.push(`  and ${grouped(runs.length - NAMED)} more`)
  return lines.join('\n')
}

interface InCommand {
  /** The names in the command, also of repositories that are left out. Of these there is a message already. */
  named: readonly string[]
  /** Those that are old, in lower case, with the names of today. */
  renamed: ReadonlyMap<string, string>
}

/**
 * What `runnerlab.yml` still needs, so that a report shows these repositories, and which of the others in it nobody
 * imports.
 */
export function tellSettings(
  world: World,
  root: string,
  works: readonly Work[],
  { named, renamed }: InCommand,
  progress: Progress,
): void {
  const file = loadSettings(world)
  if (file === null) return
  if ('wrong' in file) {
    progress.note(`The history is saved, but a report needs a correct ${FILE}:\n${file.wrong}`)
    return
  }
  const entries = file.settings.repositories.map(({ name }) => name)
  const known = new Set(entries.map((name) => name.toLowerCase()))
  const imported = works.map(({ place, repository: { name } }) => {
    const before = readReads(root, place).reads.map((read) => read.repository.name)
    return { place, name, names: [name, ...before].map((one) => one.toLowerCase()) }
  })
  const missing = imported.filter(({ place, names }) => !names.some((name) => known.has(name)) && hasRuns(root, place))
  const toAdd = new Set(missing.map(({ name }) => name))
  for (const old of entries) {
    const name = renamed.get(old.toLowerCase())
    if (name === undefined) continue
    const what = `${old} in ${FILE} is called ${name} today`
    if (known.has(name.toLowerCase())) progress.say(`${what}, and that is there too. Take ${old} out.`)
    else if (toAdd.delete(name)) {
      const why = 'because a report does not find this repository under the old one.'
      progress.say(`${what}. Change the name there, ${why}`)
    }
  }
  if (toAdd.size > 0) {
    const lines = Array.from(toAdd, (name) => `  - name: ${name}`)
    progress.say(`${FILE} does not have ${listed([...toAdd])} yet. Add under repositories:\n${lines.join('\n')}`)
  }
  const here = new Set([...imported.flatMap(({ names }) => names), ...named.map((name) => name.toLowerCase())])
  const others = entries.filter((name) => !here.has(name.toLowerCase()))
  if (others.length > 0) tellForgotten(root, others, world.now(), progress)
}

/** Names repositories that no import has read for a long time. */
function tellForgotten(root: string, names: readonly string[], now: Ms, progress: Progress): void {
  const last = new Map<string, Ms>()
  for (const { reads } of repositoriesIn(root).map((place) => readReads(root, place))) {
    // the older names of a repository still work in a command, so its last import counts for all of them
    const at = reads.reduce((newest, read) => Math.max(newest, Date.parse(read.at)), 0)
    for (const name of new Set(reads.map(({ repository }) => repository.name.toLowerCase())))
      last.set(name, Math.max(at, last.get(name) ?? 0))
  }
  const old = names.filter((name) => now - (last.get(name.toLowerCase()) ?? 0) > IMPORT_AGAIN)
  if (old.length === 0) return
  const [are, were, them, exist] =
    old.length === 1 ? ['is', 'was', 'it', 'it no longer exists'] : ['are', 'were', 'them', 'they no longer exist']
  progress.note(
    `${listed(old)} ${are} in ${FILE}, but ${were} not imported in the last ${IMPORT_AGAIN / DAY} days. Add ${them} to ` +
      `this command, because GitHub deletes old runs. If ${exist}, take ${them} out of ${FILE}.`,
  )
}

/**
 * The last line of every import: GitHub deletes the history, and somebody can do something about it. It is only a hint,
 * so it is left out if GitHub does not answer or somebody presses Ctrl+C.
 */
export async function tellOldest(
  world: World,
  client: Client,
  works: readonly Work[],
  all: Stretch,
  isOnly: boolean,
  timeZone: string,
  progress: Progress,
): Promise<void> {
  const oldest: (Oldest & { repository: Repository })[] = []
  try {
    for (const { repository } of works) {
      const run = await oldestRun(client, repository, all)
      if (run) oldest.push({ repository, ...run })
    }
  } catch (error) {
    if (error instanceof GitHubProblem || world.signal.aborted) return
    throw error
  }
  const advice =
    'In private repositories the runs can be kept longer: raise the retention now (Settings, Actions, General). It ' +
    'counts only for new runs, and artifacts are then kept and billed longer too.'
  const helps = ({ repository, created }: (typeof oldest)[0]) =>
    repository.private && client.now() - created < KEPT_LONGEST
  // one may be missing
  const begun = oldest.filter(({ deleted }) => deleted > 1).toSorted((a, b) => b.created - a.created)
  // with few runs a repository says little: perhaps nobody worked there before
  const since = { from: Math.min(...oldest.map(({ created }) => created)), to: client.now() }
  const shortest = begun.find(({ runs, created }) => !isQuiet(runs, created, since)) ?? begun[0]
  if (!shortest) {
    if (oldest.some(helps)) progress.say(advice)
    return
  }
  const whose = isOnly ? 'your runs' : `the runs of ${shortest.repository.name}`
  const day = dayInWords(dayOf(shortest.created, timeZone), dayOf(client.now(), timeZone))
  progress.say(`GitHub still has ${whose} since ${day}.${helps(shortest) ? ` ${advice}` : ''}`)
}
