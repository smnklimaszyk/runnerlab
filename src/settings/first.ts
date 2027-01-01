import { Document, Scalar, stringify, type YAMLMap } from 'yaml'
import type { Guess, LabelSet, OwnPool } from '../core/contract.ts'

export interface FirstSettings {
  timeZone: string
  /**
   * `doneWhen` and `noJobs` are the checks that the rules of the repository demand: jobs, and others. `guess` comes from
   * its record.
   */
  repositories: { name: string; doneWhen: string[]; noJobs: string[]; guess: Guess }[]
  own: OwnPool[]
  others: LabelSet[]
}

/** How every value looks that Runner Lab writes: on one line, without spaces inside the brackets. */
const style = { lineWidth: 0, flowCollectionPadding: false } as const
export const onOneLine = (value: unknown): string => stringify(value, { ...style, collectionStyle: 'flow' }).trim()

/** Many servers have the time zone UTC, wherever their team works. */
const isPlace = (timeZone: string) => timeZone.includes('/') && !timeZone.startsWith('Etc/')

/** Rule 1.5: a job that names only a runner group has it as its label. */
const GROUP = 'group:'

/** So many jobs that are not in the guess are named, the rest is counted. */
const OTHERS = 10

const number = (value: number, word: string) => `${value.toLocaleString('en-US')} ${word}${value === 1 ? '' : 's'}`

/** Rule 5.6: jobs that run only for some files are not in the guess, and often they are the slow ones. */
export function othersInWords({ jobs, others }: Guess, write: (names: readonly string[]) => string): string {
  if (others.length === 0) return ''
  const isOne = others.length === 1
  const more = others.length > OTHERS ? ` and ${others.length - OTHERS} more` : ''
  const names = `${write(others.slice(0, OTHERS))}${more}`
  return jobs.length > 0
    ? `Not in the guess, because ${isOne ? 'it' : 'they'} ran less often: ${names}`
    : `There is no guess, because no job ran every time. ${isOne ? 'This one' : 'These'} ran: ${names}`
}

/** Rule 5.6: the first runnerlab.yml. What is only guessed is a comment and counts once its first `#` is deleted. */
export function firstSettings(facts: FirstSettings): string {
  const document = new Document({ version: 1, timeZone: facts.timeZone, repositories: [] })
  document.commentBefore = ' Names your repositories and runners. Do not commit it to a public repository.'
  if (!isPlace(facts.timeZone)) {
    const zone = new Scalar(facts.timeZone)
    zone.comment =
      ' Reports count days and hours in this time zone, so write that of your team, for example Europe/Berlin'
    document.set('timeZone', zone)
  }

  for (const { name, doneWhen, noJobs, guess } of facts.repositories) {
    const entry = document.createNode({ name }) as YAMLMap
    const known = document.createNode(doneWhen, { flow: true })
    const also = noJobs.length > 0 ? `. Also required, but no jobs: ${onOneLine(noJobs)}` : ''
    known.comment = ` required by the rules of this repository${also}`
    const guessed =
      `${onOneLine(guess.jobs)} # guessed: the jobs that ran in nearly every green pull request. If these jobs must be ` +
      'green before merging, delete the first #'
    const asked =
      guess.jobs.length > 0 ? guessed : 'the jobs that must be green before merging, for example [test, lint]'
    const others = othersInWords(guess, onOneLine)
    const only = noJobs.length > 0 ? `Required by the rules of this repository, but no jobs: ${onOneLine(noJobs)}` : ''
    const sentences = [asked, others, only].filter((words) => words !== '')
    entry.set('doneWhen', doneWhen.length > 0 ? known : empty(` ${sentences.join('. ')}`))
    document.addIn(['repositories'], entry)
  }

  const pools = facts.own.map((pool) => {
    const all = [...new Set(pool.sets.flatMap(({ labels }) => labels))].toSorted()
    const entry = document.createNode({ name: pool.name }) as YAMLMap
    const labels = new Scalar('labels')
    if (pool.sets.length > 1) {
      const sets = pool.sets.map(
        (set) => ` ${onOneLine(set.labels)}: ${number(set.jobs, 'job')} on ${number(set.names, 'runner name')}`,
      )
      const beginning = [
        ' Jobs with these labels ran on your runners. If the same runners took all of them, leave them in one pool.',
        ' Only runners that cannot replace each other need a pool each:',
      ]
      labels.commentBefore = [...beginning, ...sets].join('\n')
    }
    entry.add({ key: labels, value: document.createNode(all, { flow: true }) })
    if (pool.runnerNames) {
      const names = onOneLine(Object.fromEntries(pool.runnerNames))
      entry.set(
        'runnerNames',
        empty(` ${names} # guessed. If these are your servers and the names of their runners, delete the first #`),
      )
    }
    if (pool.selfHostedOnly.length > 0) {
      const names = onOneLine(pool.selfHostedOnly)
      entry.set(
        'selfHostedOnly',
        empty(` ${names} # guessed. If these jobs must stay on your own servers, delete the first #`),
      )
    }
    return entry
  })
  const others = commentOfOthers(facts.others)
  if (pools.length === 0) document.set('pools', empty(others ?? " GitHub's standard runners need no entry"))
  else {
    const list = document.createNode(pools)
    if (others !== null) list.comment = others
    document.set('pools', list)
  }
  return document.toString(style)
}

/** Every other set of labels as an entry that counts once the first `#` of its line is deleted. */
function commentOfOthers(others: readonly LabelSet[]): string | null {
  // jobs without labels and without a runner group fit no entry
  const sets = others.filter(({ labels }) => labels.length > 0)
  if (sets.length === 0) return null
  const entries = sets.map(({ labels, jobs, atOnce, names }) => {
    const group = labels.length === 1 && labels[0]?.startsWith(GROUP) ? labels[0].slice(GROUP.length) : null
    const pool = group === null ? { name: labels.join(' '), labels } : { name: group, group }
    return `- ${onOneLine(pool)} # ${number(jobs, 'job')}, ${names > 0 ? `at most ${atOnce} at once` : 'which never got a runner'}`
  })
  return [
    " Jobs also asked for these labels, for example for GitHub's larger runners. Each kind of runner needs an entry of",
    ' its own, or the report calls all of them "other runners". To add one, delete the first # of its line:',
    ...entries,
  ].join('\n')
}

/** A key without a value, which counts as missing, with a comment behind it. */
function empty(comment: string): Scalar {
  const nothing = new Scalar(null)
  nothing.source = ''
  nothing.comment = comment
  return nothing
}
