import { hasRuns, type Place, readMonths, readReads, type Reads, repositoriesIn } from '../archive/archive.ts'
import { archiveFolder } from '../archive/place.ts'
import { factsInWords } from '../core/answer/facts.ts'
import { dayInWords, grouped, listed } from '../core/answer/words.ts'
import type { Ms, Settings } from '../core/contract.ts'
import { recordedFacts } from '../core/evidence/facts.ts'
import { toTerminal } from '../core/view/terminal.ts'
import { guessDoneWhen } from '../core/workload/guess.ts'
import { hasRequests } from '../core/workload/pushes.ts'
import { mapHistory } from '../github/map.ts'
import { writeDoneWhen } from '../settings/answers.ts'
import { onOneLine } from '../settings/first.ts'
import { calendar, dayOf } from './calendar.ts'
import { usableReads } from './damage.ts'
import { checkPeriod, type PeriodOptions } from './period.ts'
import { EXIT, Problem } from './problems.ts'
import { createProgress, type Progress } from './progress.ts'
import { askDoneWhen } from './questions.ts'
import { FILE, loadSettings, replaceSettings } from './settings.ts'
import { endOf, IMPORT_AGAIN, timesOf } from './stretches.ts'
import type { World } from './world.ts'

const OLD_VERSION = 90 * 86_400_000
const RELEASES = 'https://github.com/smnklimaszyk/runnerlab/releases'

export interface ReportOptions extends PeriodOptions {
  all?: boolean | undefined
  json?: boolean | undefined
}

/** A repository of the archive. */
interface Saved extends Reads {
  place: Place
  /** Every name that it had at an import, the newest first, and when it was last read under this name. */
  names: { name: string; at: Ms }[]
}

/** Prints the recorded facts. What else the user should know follows on the error output. */
export async function runReport(world: World, options: ReportOptions): Promise<number> {
  checkPeriod(options)
  const file = loadSettings(world)
  if (file && 'wrong' in file) throw new Problem(file.wrong, EXIT.usage)
  const root = archiveFolder(world.env, world.platform, world.home)
  const archive = repositoriesIn(root).map((place) => readSaved(root, place))
  if (!file) throw new Problem(withoutSettings(root, archive), EXIT.usage)
  const { timeZone, pools, repositories } = file.settings
  if (repositories.length === 0) throw new Problem(withoutRepositories(archive), EXIT.usage)

  const { entries, withoutHistory, twice } = findAll(file.settings, archive)
  if (entries.length === 0) {
    const names = withoutHistory.join(' ')
    throw new Problem(`No import has read a whole day of these repositories yet. Next:\n  runnerlab import ${names}`)
  }
  const history = mapHistory(entries.map(({ name, saved }) => ({ name, months: readMonths(root, saved.place) })))

  const progress = createProgress(world)
  const doneWhen = entries.map((entry) => entry.doneWhen)
  if (!options.json) {
    const open = entries.flatMap(({ name }, i) => {
      if (doneWhen[i] !== null || !hasRequests(history, i)) return []
      const jobs = history.jobs.filter((job) => history.runs[job.run]?.repository === i)
      return [{ name, guess: guessDoneWhen(history, i), jobs: new Set(jobs.map((job) => job.name)) }]
    })
    const answers = await askDoneWhen(world, open)
    if (answers.size > 0) progress.note(keep(world, file.text, answers))
    for (const [i, { name }] of entries.entries()) doneWhen[i] = answers.get(name) ?? doneWhen[i] ?? null
  }

  const now = world.now()
  const read = entries.map(({ saved }) => usableReads(saved))
  const result = recordedFacts({
    history,
    doneWhen,
    read,
    pools,
    // from the oldest saved run to yesterday
    days: calendar(history.runs[0]?.created ?? now, now, timeZone).filter((day) => day.end <= now),
    timeZone,
    from: options.from,
    to: options.to,
    runnerlab: world.release,
    withoutHistory,
  })
  if (options.json) world.out(`${JSON.stringify(result, null, 2)}\n`)
  else world.out(toTerminal(factsInWords(result, { all: options.all ?? false }), world.terminal?.columns() ?? 80))

  if (withoutHistory.length > 0) {
    const names = withoutHistory
    progress.note(
      `No import has read a whole day of ${listed(names)} yet, so the report is without ` +
        `${names.length === 1 ? 'it' : 'them'}. Next:\n  runnerlab import ${names.join(' ')}`,
    )
  }
  for (const [name, other] of twice) progress.note(`${name} in ${FILE} is the same repository as ${other}.`)
  const unused: string[] = []
  const newest = Math.max(...archive.map(({ names }) => names[0]?.at ?? 0))
  for (const { place, names } of archive.filter((saved) => !entries.some((entry) => entry.saved === saved))) {
    const [last] = names
    if (!last) continue
    if (!entries.some(({ name }) => isSame(name, last.name))) {
      // with one that nobody imports any more, no new day would count
      const isImported = newest - last.at <= IMPORT_AGAIN && hasRuns(root, place)
      if (isImported) unused.push(last.name)
    } else {
      const day = dayInWords(dayOf(last.at, timeZone))
      progress.note(
        `Another repository that was called ${last.name} is saved too (id ${place.repository}, last read on ${day}). ` +
          'This report is about the one that was read last.',
      )
    }
  }
  const toAdd = eachOnce(unused)
  if (toAdd.length > 0) {
    const [are, itIs] = toAdd.length === 1 ? ['is', 'it is'] : ['are', 'they are']
    const lines = toAdd.map((name) => `  - name: ${name}`)
    progress.note(
      `${listed(toAdd)} ${are} saved, but not in ${FILE}. To see more, add under repositories if ${itIs} still imported:\n` +
        lines.join('\n'),
    )
  }
  tellDamage(archive, progress)
  tellOldHistory(
    entries.map(({ name, saved }) => ({ name, end: endOf(timesOf(saved.reads)) })),
    now,
    timeZone,
    progress,
  )
  if (now - Date.parse(world.release.date) > OLD_VERSION) {
    const date = dayInWords(world.release.date)
    progress.note(`This version of Runner Lab is from ${date}. Look for a newer one:\n  ${RELEASES}`)
  }
  return EXIT.done
}

/** The newest name of every repository of the archive. */
const savedNames = (archive: readonly Saved[]) => eachOnce(archive.flatMap(({ names }) => names[0]?.name ?? []))

function withoutSettings(root: string, archive: readonly Saved[]): string {
  const saved = savedNames(archive)
  const none = `There is no ${FILE} in this folder`
  if (saved.length === 0) return `${none}. The first import writes it:\n  runnerlab import owner/name`
  if (!archive.some(({ place }) => hasRuns(root, place))) {
    return `${none}, because no run of ${listed(saved, ' or ')} is saved yet. The next import that finds one writes it.`
  }
  return (
    `${none}. The first import writes it into the folder in which it runs, when the newest 35 days are saved. ` +
    `Go to that folder, or write it here:\n  runnerlab import ${saved.join(' ')}`
  )
}

function withoutRepositories(archive: readonly Saved[]): string {
  const saved = savedNames(archive)
  const lines = (saved.length > 0 ? saved : ['owner/name']).map((name) => `  - name: ${name}`)
  return `${FILE} names no repositories. Add them under repositories:\n${lines.join('\n')}`
}

function readSaved(root: string, place: Place): Saved {
  const all = readReads(root, place)
  const last = new Map<string, Ms>()
  for (const { at, repository } of all.reads) {
    last.set(repository.name, Math.max(Date.parse(at), last.get(repository.name) ?? 0))
  }
  const names = Array.from(last, ([name, at]) => ({ name, at })).toSorted((a, b) => b.at - a.at)
  return { ...all, place, names }
}

const isSame = (name: string, other: string) => name.toLowerCase() === other.toLowerCase()

/** Two repositories can have had the same name, one after the other. `runnerlab.yml` refuses to have it twice. */
const eachOnce = (names: readonly string[]) =>
  names.filter((name, i) => !names.slice(0, i).some((other) => isSame(name, other)))

/**
 * Looks up every repository of the settings in the archive. It can have been renamed since, and another one can have got
 * its name. Only one has it at a time, so the one that was last read under this name counts.
 */
function findAll(settings: Settings, archive: readonly Saved[]) {
  const entries: { name: string; doneWhen: string[] | null; saved: Saved }[] = []
  const withoutHistory: string[] = []
  const twice: [string, string][] = []
  for (const { name, doneWhen } of settings.repositories) {
    const [found] = archive
      .flatMap((saved) => saved.names.filter((other) => isSame(name, other.name)).map(({ at }) => ({ saved, at })))
      .toSorted((a, b) => b.at - a.at)
    const other = entries.find(({ saved }) => saved === found?.saved)
    if (!found) withoutHistory.push(name)
    else if (other) twice.push([name, other.name])
    else entries.push({ name, doneWhen, saved: found.saved })
  }
  return { entries, withoutHistory, twice }
}

/** Writes the answers into `runnerlab.yml`, or says what to write there. */
function keep(world: World, text: string, answers: ReadonlyMap<string, readonly string[]>): string {
  let why = ''
  try {
    const written = writeDoneWhen(text, answers)
    if (written !== null) {
      replaceSettings(world, written)
      return `Saved in ${FILE}, where you can change it.\n`
    }
  } catch (error) {
    why = ` (${error instanceof Error ? error.message : String(error)})`
  }
  const lines = [...answers].map(([name, jobs]) => `  - name: ${name}\n    doneWhen: ${onOneLine(jobs)}`)
  return `${FILE} could not be changed${why}. Write there, so that you are not asked again:\n${lines.join('\n')}\n`
}

/** Names the repositories of which the last import is long ago. */
function tellOldHistory(
  repositories: readonly { name: string; end: number }[],
  now: number,
  timeZone: string,
  progress: Progress,
): void {
  const old = repositories.filter(({ end }) => now - end > IMPORT_AGAIN)
  if (old.length === 0) return
  const lastDays = Map.groupBy(old, ({ end }) => dayInWords(dayOf(end - 1, timeZone)))
  const namesOf = (some: typeof old) => some.map(({ name }) => name)
  const ends = [...lastDays].map(([day, some]) => {
    const which = some.length < repositories.length ? ` of ${listed(namesOf(some))}` : ''
    return `The saved history${which} ends on ${day}.`
  })
  const again = `Import again before GitHub deletes what is missing:\n  runnerlab import ${namesOf(old).join(' ')}`
  const gone = `If a repository no longer exists, take it out of ${FILE}: as long as it is there, no new day counts.`
  progress.note(`${ends.join(' ')} ${again}${old.length < repositories.length ? `\n${gone}` : ''}`)
}

function tellDamage(archive: readonly Saved[], progress: Progress): void {
  for (const file of archive.flatMap(({ damaged }) => damaged)) {
    progress.note(
      `Damaged, so it is not used. The next import reads its runs again as far as GitHub still has them:\n  ${file}`,
    )
  }
  const unknown = archive.reduce((sum, saved) => sum + saved.unknown, 0)
  if (unknown > 0) {
    progress.note(
      `Rows of the archive that a newer version of Runner Lab wrote are not used: ${grouped(unknown)}. Please update.`,
    )
  }
}
