import { wrap } from '../core/view/terminal.ts'
import type { Guess } from '../core/contract.ts'
import { cleanName, familyOf } from '../core/names.ts'
import { othersInWords } from '../settings/first.ts'
import type { World } from './world.ts'

export interface Unanswered {
  name: string
  guess: Guess
  /** The names of all jobs. */
  jobs: ReadonlySet<string>
}

/** Asks which jobs must be green before merging. Whoever has no answer leaves the repository out of the result. */
export async function askDoneWhen(
  world: Pick<World, 'err' | 'terminal'>,
  repositories: readonly Unanswered[],
): Promise<Map<string, string[]>> {
  const answers = new Map<string, string[]>()
  const { terminal } = world
  if (!terminal || repositories.length === 0) return answers
  const say = (text: string, indent = '') => {
    for (const line of wrap(text, Math.min(80, terminal.columns()) - indent.length)) world.err(`${indent}${line}\n`)
  }
  say('Jobs that must be green before merging')
  say(
    '(Enter takes the guess in brackets: the jobs that ran in nearly every green pull request. Put commas between ' +
      'names. ? lists all names, - leaves it open)',
  )
  const width = Math.max(...repositories.map(({ name }) => name.length))
  for (const { name, guess, jobs } of repositories) {
    const families = [...new Set(Array.from(jobs, familyOf))].toSorted()
    const question = `${name.padEnd(width)}   [${guess.jobs.length > 0 ? guess.jobs.join(', ') : 'unknown'}]`
    const others = othersInWords(guess, (names) => names.join(', '))
    if (others !== '') {
      world.err(`  ${question}\n`)
      say(`${others}.`, '    ')
    }
    const all = [...families, ...jobs]
    for (;;) {
      const answer = cleanName(await terminal.ask(others === '' ? `  ${question} ` : '    Answer: ')).trim()
      if (answer === '?') {
        say(families.join(', '), '  ')
        continue
      }
      if (answer === '-') break
      if (answer === '') {
        if (guess.jobs.length > 0) answers.set(name, guess.jobs)
        break
      }
      const words = wordsOf(answer, all)
      const names = words.map((word) => spelled(word, all))
      const wrong = words[names.indexOf(null)]
      if (wrong === undefined) {
        answers.set(
          name,
          names.filter((job) => job !== null),
        )
        break
      }
      const hint = wrong.includes(' ') ? ' Put commas between names.' : ''
      say(`No job of ${name} is called "${wrong}".${hint} ? lists all names.`)
    }
  }
  return answers
}

/** The names that were typed, at least one. The guess is shown in brackets, so some people type them too. */
function wordsOf(answer: string, names: readonly string[]): string[] {
  const typed = split(answer, names)
  const isKnown = typed.length > 0 && typed.every((word) => spelled(word, names) !== null)
  const words = isKnown ? typed : split(answer.replace(/^\[(.*)\]$/, '$1'), names)
  return words.length > 0 ? words : [answer]
}

/** At commas, but not inside brackets or a name that is known: `test (1, 2)` and `Build, lint` can be one name each. */
function split(answer: string, names: readonly string[]): string[] {
  const parts = answer.split(/,(?![^()]*\))/)
  const words: string[] = []
  while (parts.length > 0) {
    const first = (count: number) => parts.slice(0, count).join(',').trim()
    let count = parts.length
    while (count > 1 && spelled(first(count), names) === null) count--
    words.push(first(count))
    parts.splice(0, count)
  }
  return words.filter((word) => word !== '')
}

/** The name as GitHub writes it, or null if there is no such job. */
const spelled = (word: string, names: readonly string[]): string | null =>
  names.find((name) => name === word) ?? names.find((name) => name.toLowerCase() === word.toLowerCase()) ?? null
