import { dayInWords } from '../core/answer/words.ts'
import { isRepositoryName } from '../core/names.ts'
import type { Client } from '../github/client.ts'
import { repositoriesOf } from '../github/lists.ts'
import { EXIT, Problem } from './problems.ts'
import type { World } from './world.ts'

type Screen = Pick<World, 'err' | 'terminal'>

const isOwner = (name: string) => /^[\w.-]+$/.test(name)

/** The names of the command line, checked before anything is asked or loaded. */
export function checkNames(world: Pick<World, 'terminal'>, names: readonly string[]): void {
  if (names.length === 0) {
    const forms = [
      'runnerlab import owner/name owner/other-name',
      'runnerlab import owner      lists the repositories and asks',
    ]
    throw new Problem(`Which repositories?\n  ${forms.join('\n  ')}`, EXIT.usage)
  }
  for (const name of names) {
    if (isRepositoryName(name)) continue
    if (!isOwner(name))
      throw new Problem(`"${name}" is not the name of a repository. Write it as owner/name.`, EXIT.usage)
    if (!world.terminal) {
      const alone = `"${name}" alone is an owner, and without a terminal nobody can choose from its repositories.`
      throw new Problem(`Write a repository as owner/name. ${alone}`, EXIT.usage)
    }
  }
}

/** The names of repositories. For an owner it lists the repositories and asks. */
export async function chooseRepositories(world: Screen, client: Client, names: readonly string[]): Promise<string[]> {
  const chosen: string[] = []
  for (const name of names) chosen.push(...(isRepositoryName(name) ? [name] : await askFor(world, client, name)))
  return chosen
}

async function askFor(world: Screen, client: Client, owner: string): Promise<string[]> {
  const all = (await repositoriesOf(client, owner))
    .filter((repository) => !repository.archived)
    .toSorted((a, b) => (b.pushed ?? '').localeCompare(a.pushed ?? ''))
  if (all.length === 0) throw new Problem(`The token sees no repository of ${owner} that is not archived.`)
  const width = Math.max(...all.map(({ name }) => name.length))
  const rows = all.map(({ name, pushed }, i) => {
    const changed = pushed ? `last push ${dayInWords(pushed.slice(0, 10))}` : 'empty'
    return `${String(i + 1).padStart(String(all.length).length)}  ${name.padEnd(width)}  ${changed}\n`
  })
  const hints = [
    'Not in this list: archived ones, and those that the token may not see.',
    'If you have runners of your own, a report needs all repositories that use them.',
  ]
  world.err(`Repositories of ${owner}:\n${rows.join('')}${hints.join('\n')}\n`)
  for (;;) {
    const question = 'Which ones do you want to import? Numbers or names, Enter for all: '
    const answer = (await world.terminal?.ask(question)) ?? ''
    const words = answer.split(/[\s,]+/).filter(Boolean)
    if (words.length === 0) return all.map(({ name }) => name)
    const isNumber = (word: string) => /^\d+$/.test(word)
    const nameOf = (word: string) => (word.includes('/') ? word : `${owner}/${word}`)
    const found = words.map((word) => {
      const row = isNumber(word) ? all[Number(word) - 1] : undefined
      return row ?? all.find((repository) => repository.name.toLowerCase() === nameOf(word).toLowerCase())
    })
    const wrong = words.find((_, i) => !found[i])
    if (wrong === undefined) return found.flatMap((repository) => repository?.name ?? [])
    const name = nameOf(wrong)
    if (isNumber(wrong)) world.err(`There is no number ${wrong}.\n`)
    else if (!isRepositoryName(name)) world.err(`"${wrong}" is not the name of a repository.\n`)
    else world.err(`${name} is not in this list. To import it all the same: runnerlab import ${name}\n`)
  }
}
