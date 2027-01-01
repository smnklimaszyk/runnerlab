import { parseArgs } from 'node:util'
import { ArchiveProblem } from '../archive/files.ts'
import { dayInWords } from '../core/answer/words.ts'
import { GitHubProblem } from '../github/client.ts'
import { runImport } from './import.ts'
import { EXIT, Problem } from './problems.ts'
import { readable } from './progress.ts'
import { runReport } from './report.ts'
import type { World } from './world.ts'

const HELP = `Runner Lab saves the history of GitHub Actions before GitHub deletes it, and
shows what was recorded: how long pull requests take, how many jobs run at once
and how long they wait before they start.

  runnerlab import owner/name owner/other   saves the history of repositories
  runnerlab import owner                    lists the repositories and asks
  runnerlab report                          shows the last 20 working days

Options
  --from 2026-12-01    begins with this day (import, report)
  --to 2026-12-31      ends with this day (import, report)
  --all                shows every table (report)
  --json               prints the result for scripts (report)
  -h, --help
  -v, --version

Environment
  GH_TOKEN             a token that can read your Actions (import)
  GITHUB_TOKEN         is used if there is no GH_TOKEN
  RUNNERLAB_ARCHIVE    the folder for the history, if not the usual one

Exit codes
  0 done, 1 failed, 130 stopped
  2 wrong command, no token, or wrong or missing runnerlab.yml
  3 saved, but some runs were deleted on GitHub before that

https://github.com/smnklimaszyk/runnerlab
`
const ISSUES = 'https://github.com/smnklimaszyk/runnerlab/issues'

const OPTIONS = {
  from: { type: 'string' },
  to: { type: 'string' },
  all: { type: 'boolean' },
  json: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
} as const
/** The options of every command, beside the last two. */
const COMMANDS = new Map([
  ['import', ['from', 'to']],
  ['report', ['from', 'to', 'all', 'json']],
])

/** The whole program. Returns its exit code. */
export async function main(outside: World): Promise<number> {
  const world = withoutTokens(outside)
  const end = (message: string, exit: number) => {
    world.err(`${readable(world, message)}\n`)
    return exit
  }
  try {
    return await run(world)
  } catch (error) {
    if (world.signal.aborted) return end('Stopped.', EXIT.stopped)
    if (error instanceof Problem) return end(error.message, error.exit)
    if (error instanceof GitHubProblem || error instanceof ArchiveProblem) return end(error.message, EXIT.failed)
    const what = error instanceof Error ? (error.stack ?? error.message) : String(error)
    const next = `This is a mistake in Runner Lab ${world.release.version}. Please report it with the lines above, but look first whether they contain a name that is not public:\n  ${ISSUES}`
    return end(`${what}\n\n${next}`, EXIT.failed)
  }
}

async function run(world: World): Promise<number> {
  const { values, positionals } = parse(world.args)
  if (values.help) {
    world.out(HELP)
    return EXIT.done
  }
  if (values.version) {
    world.out(`runnerlab ${world.release.version} (${dayInWords(world.release.date)})\n`)
    return EXIT.done
  }
  const [command, ...names] = positionals
  if (command === undefined) {
    world.err(HELP)
    return EXIT.usage
  }
  const options = COMMANDS.get(command)
  if (!options) throw new Problem(`There is no command "${command}". runnerlab --help shows them.`, EXIT.usage)
  const wrong = Object.keys(values).find((name) => !options.includes(name))
  if (wrong !== undefined) throw new Problem(`${command} has no option --${wrong}.`, EXIT.usage)
  if (command === 'import') return runImport(world, names, values)
  if (names.length > 0) {
    throw new Problem('report takes no names. It shows the repositories that are in runnerlab.yml.', EXIT.usage)
  }
  return runReport(world, values)
}

function parse(args: readonly string[]) {
  try {
    return parseArgs({ args: [...args], options: OPTIONS, allowPositionals: true })
  } catch (error) {
    if (!(error instanceof TypeError && 'code' in error && String(error.code).startsWith('ERR_PARSE_ARGS'))) throw error
    // the rest of the message explains how to write names that begin with a hyphen
    throw new Problem(`${error.message.split(/\. |\n/)[0]}. runnerlab --help shows all options.`, EXIT.usage)
  }
}

/** Nothing prints a token on purpose. Should an error message ever contain one, it is taken out here. */
function withoutTokens(world: World): World {
  const secrets = new Map<string, RegExp>()
  const add = (token: string | null | undefined) => {
    // a token with a line break in it is wrong, but its parts are secret too
    for (const part of token?.split(/\s+/) ?? []) if (part.length >= 8) secrets.set(part, broken(part))
  }
  add(world.env['GH_TOKEN'])
  add(world.env['GITHUB_TOKEN'])
  const clean = (text: string) => [...secrets.values()].reduce((rest, secret) => rest.replaceAll(secret, '***'), text)
  return {
    ...world,
    out: (text) => world.out(clean(text)),
    err: (text) => world.err(clean(text)),
    ghToken: async () => {
      const token = await world.ghToken()
      add(token)
      return token
    },
  }
}

/** Finds a text also if it was broken into lines. */
const broken = (text: string) =>
  new RegExp(
    Array.from(text)
      .map((letter) => `\\u{${letter.codePointAt(0)?.toString(16)}}`)
      .join('\\s*'),
    'gu',
  )
