import { openArchive } from '../archive/archive.ts'
import { archiveFolder } from '../archive/place.ts'
import { type Client, createClient, GitHubProblem } from '../github/client.ts'
import { getRepository } from '../github/lists.ts'
import { dayOf, timeOfDay } from './calendar.ts'
import { checkNames, chooseRepositories } from './choose.ts'
import { createDamage } from './damage.ts'
import { aboutTime, timeFor } from './estimate.ts'
import { askRequired, writeFirstSettings } from './first-settings.ts'
import { planOf, tellLoaded, tellLost, tellMissing, tellOldest, tellReplaced, tellSettings } from './import-messages.ts'
import { createLeftOut } from './left-out.ts'
import { load } from './load.ts'
import { checkPeriod, type PeriodOptions, timeOf } from './period.ts'
import { EXIT, Problem } from './problems.ts'
import { createProgress, type Progress } from './progress.ts'
import { FILE, loadSettings } from './settings.ts'
import { getToken } from './token.ts'
import { listWork } from './work.ts'
import type { World } from './world.ts'

const SECOND = 1000
const DAY = 86_400_000
/** GitHub keeps no run longer. */
const LONGEST = 400 * DAY

const SAVED = 'What was read is saved.'

export async function runImport(world: World, names: readonly string[], options: PeriodOptions): Promise<number> {
  checkNames(world, names)
  checkPeriod(options)
  const file = loadSettings(world)
  if (file && 'wrong' in file && (options.from ?? options.to) !== undefined) throw new Problem(file.wrong, EXIT.usage)
  const timeZone = file && 'settings' in file ? file.settings.timeZone : world.timeZone
  const root = archiveFolder(world.env, world.platform, world.home)
  // the only time that is compared with files, so it comes from this computer
  openArchive(root, world.now())

  const progress = createProgress(world)
  const leftOut = createLeftOut(progress)
  const client = await connect(world, progress, timeZone)
  const chosen = (await chooseRepositories(world, client, names)).map((name) => ({ name }))
  const renamed = new Map<string, string>()
  const found = await leftOut.each(chosen, async ({ name }) => {
    const repository = await getRepository(client, name)
    const isSame = repository.name.toLowerCase() === name.toLowerCase()
    if (!isSame) {
      renamed.set(name.toLowerCase(), repository.name)
      const why = 'because the old one only works until another repository gets it.'
      progress.say(`${name} is called ${repository.name} today. Use this name in the command and in ${FILE}, ${why}`)
    }
    return repository
  })
  const repositories = [...new Map(found.map((repository) => [repository.id, repository])).values()]
  const isReplaced = tellReplaced(root, repositories, progress)
  // since its first answer the time at GitHub is known
  const now = Math.floor(client.now() / SECOND) * SECOND
  const all = { from: Math.floor((now - LONGEST) / DAY) * DAY, to: now }
  const time = timeOf(options, timeZone, all)

  const damage = createDamage(root, time, all, progress)
  try {
    const works = await leftOut.each(repositories, async (repository) => {
      const work = await listWork(client, repository, root, time, now, damage, progress).catch(
        async (error: unknown) => {
          if (!(error instanceof GitHubProblem) || error.kind !== 'unavailable') throw error
          // if GitHub answers here, it only does not show this list, so the others can go on
          await getRepository(client, repository.name)
          throw new GitHubProblem('unexpected', error.message)
        },
      )
      tellLost(work, progress)
      return work
    })
    const notLeftOut = () => works.filter(({ repository }) => !leftOut.names.includes(repository.name))
    // now, because after Ctrl+C nothing can be asked any more
    const required = file === null ? await askRequired(client, works) : null
    /** Writes `runnerlab.yml` if there is none. Returns the problem if it cannot. `next`: what the user can do then. */
    const writeSettings = (next: string): Problem | null => {
      try {
        if (required === null || loadSettings(world) !== null) return null
        const isWritten = writeFirstSettings(world, root, notLeftOut(), required)
        if (isWritten) progress.say(`Wrote ${FILE} into this folder. ${next}`)
        return null
      } catch (error) {
        if (error instanceof Problem) return error
        throw error
      }
    }

    const timeLeft = (runs: number) => aboutTime(timeFor(runs, client.limit(), client.now(), client.perRequest()))
    progress.say(planOf(works, timeZone, dayOf(now, timeZone), timeLeft))
    const { version } = world.release
    let hasNewest = false
    const onNewest = () => {
      hasNewest = true
      // if it cannot be written, that is told at the end
      if (time.to === now)
        writeSettings('The newest 35 days are saved, so in a second terminal "runnerlab report" already works.')
    }
    const loaded = await load(works, { client, root, version, now, progress, leftOut, timeLeft, onNewest })
    tellLoaded(loaded, root, progress)
    const isMissing = tellMissing(loaded, notLeftOut(), progress)
    // a few days do not show all jobs and runners, and no later import would add them to the file
    const isEnough = loaded.error === null || hasNewest
    const problem = isEnough ? writeSettings('Next: runnerlab report') : null

    if (loaded.error !== null) {
      if (problem) progress.note(problem.message)
      const comes = required !== null && !isEnough ? `, and writes ${FILE} when the newest 35 days are saved` : ''
      const goesOn = `${SAVED} The same command goes on from there${comes}.`
      if (world.signal.aborted) {
        progress.note(`Stopped. ${goesOn}`)
        return EXIT.stopped
      }
      if (!(loaded.error instanceof GitHubProblem)) throw loaded.error
      // the same command would fail again, or go on with another repository
      const next = loaded.error.kind === 'not found' ? SAVED : goesOn
      progress.note(`${loaded.error.message}\n${next}`)
      return EXIT.failed
    }
    tellSettings(world, root, notLeftOut(), { named: [...names, ...leftOut.names], renamed }, progress)
    await tellOldest(world, client, notLeftOut(), all, chosen.length === 1, timeZone, progress)
    if (leftOut.names.length > 0) progress.note(`Not imported to the end: ${leftOut.names.join(', ')}.`)
    if (problem) throw problem
    if (leftOut.names.length > 0 || isMissing || isReplaced) return EXIT.failed
    return works.some(({ lost }) => lost > 0) ? EXIT.lost : EXIT.done
  } finally {
    damage.end()
  }
}

async function connect(world: World, progress: Progress, timeZone: string): Promise<Client> {
  const access = await getToken(world)
  const client = createClient({
    ...access,
    fetch: world.fetch,
    now: () => world.now(),
    sleep: (time) => world.sleep(time, world.signal),
    version: world.release.version,
    signal: world.signal,
    onWait: (until, why) => {
      if (why === 'no answer') {
        const seconds = Math.ceil((until - client.now()) / SECOND)
        progress.show(`GitHub does not answer. The next try is in ${seconds} s.`)
        return
      }
      // it leaves some of them for other tools
      const what = why === 'limit' ? "Runner Lab's requests for this hour are used up" : 'GitHub asks for a pause'
      progress.show(`${what}. It goes on at ${timeOfDay(until, timeZone)}.`)
    },
  })
  return client
}
