import { createHash } from 'node:crypto'
import { expect, test } from 'vitest'
import { aHistory, aPool, DAY, HOUR, type JobFields, type RunFields, SECOND } from '../../../test/history.ts'
import { calendar } from '../../cli/calendar.ts'
import type { Ms } from '../contract.ts'
import { recordedFacts } from './facts.ts'

const WHAT_TO_DO = `the same history now gives another result.
If a number has changed, raise \`calculation\` (AGENTS.md says where) and say why in CHANGELOG.md.
If only fields were added or renamed, \`calculation\` stays.
Then put the new hash into this test.
`

test('the same history gives the same result, as long as `calculation` is the same', () => {
  const all = { from: FIRST, to: FIRST + DAYS * DAY, at: FIRST + DAYS * DAY }
  const result = recordedFacts({
    history: { ...aHistory(aLongHistory(), ['acme/shop', 'acme/api', 'acme/site']), copies: [FIRST + 46 * DAY] },
    doneWhen: [['test', 'gate', 'e2e (1)', 'docs'], ['lint', 'docs'], null],
    // half a day of the second repository was not read
    read: [
      [all],
      [
        { ...all, to: FIRST + 39.5 * DAY },
        { ...all, from: FIRST + 40 * DAY },
      ],
      [all],
    ],
    pools: [
      aPool({ runnerNames: new Map([['ci', ['ci-*']]]) }),
      aPool({ name: 'big', labels: BIG, runnerNames: new Map([['xl', ['xl-*']]]) }),
    ],
    days: calendar(all.from, all.to, 'UTC'),
    timeZone: 'UTC',
    runnerlab: { version: '0.1.0', date: '2026-12-31' },
    withoutHistory: [],
  })
  const text = JSON.stringify({ ...result, runnerlab: null })
  const hash = createHash('sha256').update(text).digest('hex').slice(0, 16)
  expect({ calculation: result.calculation, hash }, WHAT_TO_DO).toEqual({ calculation: 1, hash: '323b022889683d4a' })
})

// ---------------------------------------------------------------------------------------------------------------------
// Eight weeks with a bit of everything, so that a changed rule changes some number. Nobody has to understand them, but
// they must stay the same for years. So the dice are made here.

/** A Monday. */
const FIRST = Date.parse('2026-10-05T00:00:00Z')
const DAYS = 56
const BIG = ['linux', 'self-hosted', 'xl']

let state = 1
/** A whole number from 0 to `sides - 1`. */
function dice(sides: number): number {
  state = (state * 48_271) % 2_147_483_647
  return state % sides
}
const oneIn = (sides: number) => dice(sides) === 0

const JOBS = new Map<number, JobFields[]>([
  [10, [{ name: 'lint' }, { name: 'test (1)' }, { name: 'test (2)' }, { name: 'gate' }]],
  [20, [{ name: 'e2e (1)', labels: BIG, runner: 'xl-1' }]],
  [30, [{ name: 'docs', labels: ['ubuntu-latest'], where: 'github' }]],
  [40, [{ name: 'release', labels: ['macos'] }]],
])

/** The file of 20 is new, and 40 runs seldom. One pull request can start 10 twice. */
const startedOn = (day: number, endOf30: number) => [
  ...(oneIn(15) ? [] : [10]),
  ...(oneIn(12) ? [10] : []),
  ...(day > 33 && !oneIn(4) ? [20] : []),
  ...(day < endOf30 && !oneIn(4) ? [30] : []),
  ...(oneIn(6) ? [40] : []),
]

function aLongHistory(): RunFields[] {
  const runs: RunFields[] = []
  const numbers = new Map<string, number>()
  let id = 0
  for (let day = 0; day < DAYS; day++) {
    // on a holiday nearly nobody works
    const pushes = day === 38 ? 2 : day % 7 < 5 ? 60 + dice(40) : dice(50)
    const times = Array.from({ length: pushes }, () => FIRST + day * DAY + dice(DAY / SECOND) * SECOND)
    for (const pushed of times.toSorted((a, b) => a - b)) {
      const repository = [0, 0, 0, 0, 1, 2][dice(6)] ?? 0
      const isQueue = oneIn(4)
      const kind = isQueue
        ? { event: 'merge_group', branchKind: 'merge queue' as const }
        : { event: 'pull_request', branchKind: 'other' as const }
      const push = { repository, push: id + 1, branch: `branch ${dice(400)}`, ...kind }
      // since day 40 one repository has no file of 30 any more, and in the others it only runs for the merge queue
      const endOf30 = isQueue && repository !== 1 ? DAYS : 40
      for (const [i, workflowId] of startedOn(day, endOf30).entries()) {
        const key = `${repository} ${workflowId}`
        // GitHub has deleted the first run, a few later ones, and many of one day
        const number = (numbers.get(key) ?? 1) + 1 + (oneIn(900) || day === 44 ? dice(4) : 0)
        numbers.set(key, number)
        id++
        const [created, again] = [pushed + i * 20 * SECOND, pushed + 30 * HOUR]
        const run = { ...push, id, number, workflowId, workflow: `.github/workflows/${workflowId}.yml`, created }
        runs.push({ ...run, ...whatBecameOf(workflowId, created) })
        if (oneIn(25)) runs.push({ ...run, attempt: 2, arrives: again, ...whatBecameOf(workflowId, again) })
      }
    }
  }
  return runs
}

function whatBecameOf(workflowId: number, created: Ms): RunFields {
  const withoutJobs: RunFields[] = [{ done: false }, { cancelled: true }, { skipped: true }, {}]
  const story = dice(60)
  if (story < withoutJobs.length) return { jobs: [], ...withoutJobs[story] }
  if (oneIn(900)) return { jobs: [], lost: true }
  const jobs: JobFields[] = []
  const skips: RunFields['skips'] = []
  let ready = created + dice(oneIn(10) ? 1200 : 30) * SECOND
  for (const fields of JOBS.get(workflowId) ?? []) {
    // a job that failed often stops the next one
    const risk = jobs.at(-1)?.result === 'failure' ? 2 : 20
    if (oneIn(6)) skips.push({ name: fields.name ?? '', at: ready })
    else jobs.push(aJob(fields, ready, risk))
    // the next job needs this one, or it began at the same time
    if (oneIn(2)) ready = jobs.at(-1)?.ended ?? ready
  }
  const isStopped = jobs.some(({ result }) => result === 'cancelled')
  return { jobs, skips, cancelled: isStopped ? !oneIn(5) : oneIn(20) }
}

/** `risk`: one in so many is cancelled while it runs. */
function aJob(fields: JobFields, ready: Ms, risk: number): JobFields {
  const started = ready + (oneIn(200) ? 24 * HOUR + dice(7200) * SECOND : dice(oneIn(6) ? 7200 : 60) * SECOND)
  const never = { ...fields, ready, runner: null, where: 'none', started: null } as const
  if (oneIn(60)) return { ...never, ended: started, result: 'cancelled' }
  if (oneIn(300)) return { ...never, ready: null, ended: started, result: 'cancelled' }
  if (oneIn(3000)) return { ...never, ended: null, result: 'other', open: 'queued' }
  const result = oneIn(risk) ? 'cancelled' : oneIn(10) ? 'failure' : 'success'
  const ended = started + (result === 'cancelled' ? dice(300) : 30 + dice(1500)) * SECOND
  return { ...fields, ready, started, ended, result, ...(oneIn(200) && { where: 'unclear' as const }) }
}
