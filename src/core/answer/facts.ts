import type {
  Block,
  Count,
  DataTest,
  PoolFacts,
  PoolName,
  PushCounts,
  RepositoryFacts,
  Result,
  Times,
  Value,
  WhyLeftOut,
} from '../contract.ts'
import { DAY_PUSHES, LATE_START, LONGEST_WAIT } from '../thresholds.ts'
import { counted, dayInWords, grouped, listed, minutesInWords, nthWorst, periodInWords, waitInWords } from './words.ts'

// The recorded facts as sentences and tables.

const SHORT_JOBS = 5
/** So many repositories, or sets of labels, stand in a sentence, the others are counted. */
const NAMES = 3
/** So many jobs are proposed for a name in `doneWhen` that is wrong. */
const PROPOSED = 10
/** So many pools stand beside each other in a table of days. */
const POOLS = 4
/** If 9 of 10 jobs waited less than these seconds, their waiting is not worth a table. */
const LONG_WAIT = 60
const MINUTE = 60_000
const HOUR = 60 * MINUTE

export function factsInWords(recorded: Result, { all }: { all: boolean }): Block[] {
  const { days } = recorded.period
  if (days.length === 0) return nothingYet(recorded)
  // an entry of runnerlab.yml is shown without jobs too, because its labels are perhaps wrong
  const pools = recorded.pools.filter(({ kind, jobs: count }) => kind === 'entered' || count > 0)
  const result = { ...recorded, pools }
  return [
    { kind: 'title', text: `What was recorded on ${counted(days.length, 'working day')}, ${periodInWords(days)}` },
    ...weekends(result),
    ...pullRequests(result),
    ...queue(result),
    ...runners(result),
    ...waiting(result, all),
    ...jobs(result, all),
    ...(all ? details(result) : []),
    { kind: 'checks', heading: 'What was checked', rows: checks(result) },
    ...(all ? [] : [text('runnerlab report --all shows every day, every hour and every job.')]),
    text(
      "All values are counted from GitHub's record, nothing is predicted. Minutes are rounded to full minutes. " +
        `Runner Lab ${result.runnerlab.version} of ${dayInWords(result.runnerlab.date)} saves the history and shows what ` +
        'happened. It gives no advice yet: later versions read what this one saves, and calculate from it how many ' +
        'servers you need. So import regularly, best every day.',
    ),
  ]
}

const text = (words: string): Block => ({ kind: 'text', text: words })
const inWords = (value: Value, words: (number: number) => string) => ('low' in value ? words(value.low) : '-')
const countInWords = (count: Count) => (typeof count === 'number' ? grouped(count) : '-')
/** 0 if nobody knows the number. The table has a dash then. */
const numberOf = (count: Count) => (typeof count === 'number' ? count : 0)
const capital = (words: string) => `${words.charAt(0).toUpperCase()}${words.slice(1)}`
const oneOf = (names: readonly string[]) =>
  listed(
    names.map((name) => `"${name}"`),
    ' or ',
  )
const someOf = (names: readonly string[], most = NAMES, others = 'more repositories') =>
  names.length <= most + 1
    ? listed(names)
    : listed([...names.slice(0, most), `${grouped(names.length - most)} ${others}`])

function nothingYet(result: Result): Block[] {
  const { period, repositories, withoutRuns } = result
  const { from, to, saved } = period
  const asked = from !== undefined || to !== undefined
  // the usual last sentence sounds as if another import would help
  const isEmpty = withoutRuns.length > 0 && withoutRuns.length === repositories.length
  const why = isEmpty
    ? [`There are no runs of ${someOf(withoutRuns)} in the saved history.`]
    : [
        ...reasons(result, period.left),
        ...beginning(result),
        ...(saved ? [`The saved history goes from ${periodInWords([saved.from, saved.to])}.`] : []),
        'A report needs at least one working day, Monday to Friday, that an import has read to its end.',
      ]
  return [
    { kind: 'title', text: asked ? 'No complete working day in this time' : 'No complete working day yet' },
    text(why.join(' ')),
  ]
}

/** Rule 6.2: without this a team that works on Sundays would not notice that they are missing. */
function weekends({ period: { weekends: some } }: Result): Block[] {
  if (!some) return []
  const days = [
    ...(some.saturdays > 0 ? [counted(some.saturdays, 'Saturday')] : []),
    ...(some.sundays > 0 ? [counted(some.sundays, 'Sunday')] : []),
  ]
  const pushes = counted(some.pushes, 'pull request')
  return [text(`Only Monday to Friday count. ${listed(days)} of this time had ${pushes} too.`)]
}

function pullRequests({ repositories, period }: Result): Block[] {
  const rows = repositories.map(({ name, badDayMinutes, usualMinutes, pushes }) => [
    name,
    inWords(badDayMinutes, minutesInWords),
    inWords(usualMinutes, minutesInWords),
    countInWords(pushes.counted),
  ])
  const counts = repositories.map(({ pushes }) => pushes)
  return [
    { kind: 'table', head: ['Pull requests', 'A bad day', 'Usual', 'Counted'], rows },
    ...[...badDay(repositories, period.days.length), ...aboutCounts(counts, OF_REQUESTS)].map(text),
  ]
}

function queue({ repositories }: Result): Block[] {
  const tested = repositories.filter(({ mergeQueue: { states } }) => states.all > 0)
  const rows = tested.map(({ name, mergeQueue: { states, ...times } }) => ({ name, counted: states.counted, ...times }))
  const counts = tested.map(({ mergeQueue: { states } }) => states)
  const sentences = aboutCounts(counts, OF_QUEUE)
  return [
    ...timesTable('Merge queue', rows),
    ...(sentences.length > 0 ? [text(['Each tested state of the queue counts as one.', ...sentences].join(' '))] : []),
  ]
}

/** What differs between the sentences about pull requests and those about the states of a merge queue. */
const OF_REQUESTS = {
  cancelled: 'by a newer push',
  nothingRan: 'because another job had failed, or because closing a pull request started only other workflows',
  ones: 'pull requests',
  since: 'the push',
  waited: 'an approval or for another run',
}
const OF_QUEUE: typeof OF_REQUESTS = {
  cancelled: 'because the queue changed',
  nothingRan: 'because another job had failed',
  ones: 'states',
  since: 'the queue had asked for it',
  waited: 'another run',
}

type CountName = Exclude<keyof PushCounts, 'missingNames'>

/** Rule 2.6: how many do not count and why, and in how many a run began late or was repeated. */
function aboutCounts(all: readonly PushCounts[], words: typeof OF_REQUESTS): string[] {
  const sum = (name: CountName) => all.reduce((total, counts) => total + numberOf(counts[name]), 0)
  const those = (name: CountName, what: string) => (sum(name) > 0 ? [`${grouped(sum(name))} in which ${what}`] : [])
  const missing = [...new Set(all.flatMap(({ missingNames }) => missingNames))]
  const why = [
    ...those('cancelled', `a run or a job was cancelled (for example ${words.cancelled})`),
    ...those('notEnded', 'a required job had not ended'),
    ...those(
      'noJobs',
      "a workflow has no job in GitHub's record (for example because nobody approved the run, or because of a mistake " +
        'in the workflow file)',
    ),
    ...those('jobMissing', `the job ${oneOf(missing)} was missing`),
    ...those('onlySome', 'only some of the required jobs started (for example because somebody edited the title)'),
    ...those('nothingRan', `none of the required jobs ran (for example ${words.nothingRan})`),
  ]
  const [late, repeated] = [sum('startedLate'), sum('repeated')]
  return [
    ...(why.length > 0 ? [`Not counted: ${listed(why, ', and ')}.`] : []),
    ...(late > 0
      ? [
          `In ${grouped(late)} of the counted ${words.ones} a run began more than ${LATE_START / MINUTE} minutes after ` +
            `${words.since}, for example because it waited for ${words.waited}. This time is included.`,
        ]
      : []),
    ...(repeated > 0
      ? [
          `In ${grouped(repeated)} of the counted ${words.ones} a run with a required job was repeated. Only its first ` +
            'attempt is in these times.',
        ]
      : []),
  ]
}

const PUSH_TO_END =
  'from the push to the end of the last required job. Waiting is included, and so are pull requests in which a job failed.'
const EACH_PUSH =
  'Each push counts as one pull request. "Usual" is the middle value: half of all pull requests were done within this time.'

/** Rules 6.1 and 6.3 in words: what the value of a bad day is. */
function badDay(repositories: readonly RepositoryFacts[], days: number): string[] {
  const known = repositories.filter(({ groups }) => numberOf(groups) > 0)
  const single = known.find(({ groups }) => groups === days)
  const together = known.filter(({ groups }) => groups !== days)
  const withSingle = single
    ? [
        `A bad day is the ${nthWorst(numberOf(single.daysLeftOut) + 1)} of ${counted(days, 'working day')}: 9 of 10 ` +
          `pull requests of that day were done within this time, ${PUSH_TO_END} ${EACH_PUSH}`,
      ]
    : []
  if (together.length === 0) return withSingle

  const allDays = together.every(({ groups }) => groups === 1)
  const how = allDays
    ? 'there are few pull requests, so all days are taken together instead of a bad day'
    : `days are put together until they have ${DAY_PUSHES} pull requests, and a bad day is the ${placesOf(together)}`
  const worse = worseDays(together)
  if (single) {
    const names = someOf(together.map(({ name }) => name))
    return [...withSingle, [`In ${names} ${how}.`, ...worse].join(' ')]
  }
  const ofGroup = allDays ? '' : ' of the group'
  const definition = `9 of 10 pull requests${ofGroup} were done within this time, ${PUSH_TO_END}`
  return [[`${capital(how)}: ${definition}`, ...worse, EACH_PUSH].join(' ')]
}

/** Rule 6.3: which of the groups has the value, the same for most repositories. */
function placesOf(together: readonly RepositoryFacts[]): string {
  const [first] = together
  if (first && together.length === 1) {
    return `${nthWorst(numberOf(first.daysLeftOut) + 1)} of ${numberOf(first.groups)} such groups`
  }
  const names = new Map<number, string[]>()
  for (const { name, daysLeftOut } of together) {
    const place = numberOf(daysLeftOut)
    names.set(place, [...(names.get(place) ?? []), name])
  }
  const [least = 0, ...others] = [...names.keys()].toSorted((a, b) => a - b)
  const more = others.map((place) => `, in ${someOf(names.get(place) ?? [])} the ${nthWorst(place + 1)}`)
  return `${nthWorst(least + 1)} of these groups${more.join('')}`
}

/** A value of several days together can be better than that of one of them. */
function worseDays(together: readonly RepositoryFacts[]): string[] {
  const all = together
    .map(({ name, badDayMinutes: bad, days }) => ({
      name,
      count: days.filter(({ minutes }) => 'low' in minutes && 'low' in bad && minutes.low > bad.low).length,
    }))
    .filter(({ count }) => count > 0)
    .toSorted((a, b) => b.count - a.count)
  const [first] = all
  if (!first) return []
  if (together.length === 1) {
    return [`${counted(first.count, 'single day')} ${first.count === 1 ? 'was' : 'were'} worse.`]
  }
  const where = all.map(({ name, count }) => `${grouped(count)} in ${name}`)
  const others = where.length - NAMES
  const some = others > 1 ? [...where.slice(0, NAMES), `some in ${grouped(others)} more repositories`] : where
  return [`Single days were worse: ${listed(some)}.`]
}

function timesTable(heading: string, all: readonly ({ name: string; counted: Count } & Times)[]): Block[] {
  if (all.length === 0) return []
  const rows = all.map(({ name, counted: count, usualMinutes, nineOfTenMinutes }) => [
    name,
    countInWords(count),
    inWords(usualMinutes, minutesInWords),
    inWords(nineOfTenMinutes, minutesInWords),
  ])
  return [{ kind: 'table', head: [heading, 'Counted', 'Usual', '9 of 10 within'], rows }]
}

/** Short enough for a column. */
const nameOfPool = ({ names, kind }: PoolName) =>
  kind === 'github' ? 'GitHub standard' : kind === 'no pool' ? 'other runners' : names.join(' + ')
const hasSeveral = (pools: readonly PoolFacts[]) => pools.filter((pool) => pool.jobs > 0).length > 1

function runners({ pools, withoutPool }: Result): Block[] {
  if (pools.length === 0) return [text('No jobs were recorded on these days.')]
  const isHere = (kind: PoolName['kind']) => pools.some((pool) => pool.kind === kind)
  const idle = pools.flatMap(({ kind, jobs: count, names }) => (kind === 'entered' && count === 0 ? names : []))
  const never = pools.reduce((total, pool) => total + pool.neverRan, 0)
  const sentences = [
    '"Minutes" is the run time of all jobs of these working days together, "At once" the highest number of jobs that ran ' +
      'at the same time. Only jobs of the repositories in runnerlab.yml are in these numbers.',
    ...(isHere('github') ? ['A bill from GitHub has more minutes, because it rounds each job up to a full one.'] : []),
    'A wait begins when a job could start and ends when it gets a runner. 9 of 10 jobs that ran waited no longer than ' +
      `the last column says. Waits of more than ${LONGEST_WAIT / HOUR} hours are left out.`,
    ...(never > 0
      ? [
          `${grouped(never)} of these jobs never got a runner: ` +
            (never === 1
              ? 'it was cancelled or failed while it waited. It is not in the last two columns.'
              : 'they were cancelled or failed while they waited. They are not in the last two columns.'),
        ]
      : []),
    ...(pools.some(({ names }) => names.length > 1)
      ? ['Pools with a + between their names are one row, because some jobs could run in each of them.']
      : []),
    ...(idle.length > 0 ? [`No job of these days belongs to ${oneOf(idle)}.`] : []),
    ...(isHere('no pool') ? [`Other runners: ${whyOther(withoutPool)}`] : []),
  ]
  return [
    {
      kind: 'table',
      head: ['Runners', 'Jobs', 'Minutes', 'At once', 'Usual wait', '9 of 10 within'],
      rows: pools.map((pool) => [
        nameOfPool(pool),
        grouped(pool.jobs),
        grouped(pool.runMinutes),
        grouped(Math.max(0, ...pool.days.map(({ mostAtOnce }) => mostAtOnce))),
        inWords(pool.usualWaitSeconds, waitInWords),
        inWords(pool.nineOfTenWaitSeconds, waitInWords),
      ]),
    },
    text(sentences.join(' ')),
  ]
}

/** Rule 2.8: why jobs belong to no pool, and what to do about it. */
function whyOther({ labels, unclear }: Result['withoutPool']): string {
  const sets = labels.flatMap((set) => (set.labels.length > 0 ? [`[${set.labels.join(', ')}]`] : []))
  const why = [
    ...(sets.length > 0 ? [`the labels ${someOf(sets, NAMES, 'more')} fit no pool in runnerlab.yml`] : []),
    ...(unclear > 0 ? [`GitHub does not say where ${counted(unclear, 'job')} ran`] : []),
  ]
  const todo =
    sets.length > 0
      ? ' A job belongs to a pool only if the pool has all of its labels: add the missing ones to a pool, or add another pool.'
      : ''
  return `${why.length > 0 ? listed(why, ', and ') : 'these jobs fit no pool in runnerlab.yml'}.${todo}`
}

const WHY =
  'GitHub does not say why a job waited: for a runner, an approval, a timer, or another run that had to end first.'

function waiting({ pools, jobs: all, timeZone, repositories }: Result, withAll: boolean): Block[] {
  const hasWaited = ({ hours }: PoolFacts) => hours.some((hour) => hour.waiting > 0)
  // if no job got a runner there is no value, but the jobs waited all the same
  const isLong = (pool: PoolFacts) =>
    'low' in pool.nineOfTenWaitSeconds ? pool.nineOfTenWaitSeconds.low >= LONG_WAIT : hasWaited(pool)
  const shown = pools.filter((pool) => (withAll || isLong(pool)) && hasWaited(pool))
  const byWait = all.toSorted((a, b) => b.waitMinutes - a.waitMinutes)
  const runnersOf = (pool: PoolName) => (pool.kind === 'github' ? "GitHub's standard runners" : nameOfPool(pool))
  const named = (job: Result['jobs'][0]) =>
    `${nameOfJob(job, repositories)}${hasSeveral(pools) ? ` on ${runnersOf(job.pool)}` : ''}`
  const waited = (job: Result['jobs'][0]) => `${counted(job.waitMinutes, 'minute')} in ${counted(job.jobs, 'job')}`

  if (shown.length === 0 && !pools.some(isLong)) {
    if (!pools.some(({ nineOfTenWaitSeconds }) => 'low' in nineOfTenWaitSeconds)) return []
    const so = withAll ? '' : ', so there is no list of jobs waiting at once'
    const slow = byWait.find((job) => 60 * job.waitMinutes >= LONG_WAIT * job.jobs)
    const but = slow ? ` But ${named(slow)} waited ${waited(slow)}. ${WHY}` : ''
    return [text(`9 of 10 jobs that ran waited less than a minute${so}.${but}`)]
  }
  const [most] = byWait
  const which = most && most.waitMinutes > 0 ? ` ${named(most)} waited most, ${waited(most)}.` : ''
  const names = hasSeveral(pools)
  return [
    text(`${WHY}${which}`),
    ...shown.map((pool) => hoursOf(pool, names ? ` (${nameOfPool(pool)})` : '', timeZone, withAll)),
  ]
}

function hoursOf({ hours }: PoolFacts, name: string, timeZone: string, withAll: boolean): Block {
  const most = Math.max(...hours.map((hour) => hour.waiting))
  const first = hours.findIndex((hour) => hour.waiting > 0)
  const last = hours.findLastIndex((hour) => hour.waiting > 0)
  return {
    kind: 'bars',
    heading: `Jobs waiting at once${name}, average of all working days, hours in ${timeZone}`,
    rows: (withAll ? hours : hours.slice(first, last + 1)).map(({ hour, waiting: number }) => ({
      label: `${hour}:00`,
      number: String(number),
      part: number / most,
    })),
  }
}

/** `.github/workflows/ci.yml` is written `ci.yml`. */
const nameOfWorkflow = (path: string) => path.slice(path.lastIndexOf('/') + 1)
const nameOfJob = ({ repository, workflow, name }: Result['jobs'][0], repositories: readonly RepositoryFacts[]) =>
  `${repositories.length > 1 ? `${repository} ` : ''}${nameOfWorkflow(workflow)}: ${name}`

function jobs({ jobs: all, pools, repositories }: Result, withAll: boolean): Block[] {
  if (all.length === 0) return []
  const several = hasSeveral(pools)
  const rows = all
    .slice(0, withAll ? all.length : SHORT_JOBS)
    .map((job) => [
      nameOfJob(job, repositories),
      grouped(job.jobs),
      grouped(job.runMinutes),
      grouped(job.waitMinutes),
      ...(several ? [nameOfPool(job.pool)] : []),
    ])
  const head = ['Jobs with most minutes', 'Jobs', 'Minutes', 'Minutes waited', ...(several ? ['Runners'] : [])]
  return [{ kind: 'table', head, rows }]
}

/** What `--all` adds. */
function details({ repositories, pools, period, leftOut }: Result): Block[] {
  const last = period.days.at(-1)
  const day = (date: string) => dayInWords(date, last)
  const columns = Array.from({ length: Math.ceil(pools.length / POOLS) }, (_, i) =>
    pools.slice(i * POOLS, (i + 1) * POOLS),
  )
  return [
    ...repositories
      .filter(({ groups }) => numberOf(groups) > 0)
      .map((repository): Block => ({
        kind: 'table',
        head: [`${repository.name}, day by day`, '9 of 10 within', 'Counted'],
        rows: repository.days.map(({ day: date, minutes, counted: count }) => [
          day(date),
          inWords(minutes, minutesInWords),
          countInWords(count),
        ]),
      })),
    ...timesTable(
      'Weekends',
      repositories.flatMap(({ name, weekend }) => (numberOf(weekend.counted) > 0 ? [{ name, ...weekend }] : [])),
    ),
    ...columns.map((some): Block => ({
      kind: 'table',
      head: ['Most jobs at once', ...some.map(nameOfPool)],
      rows: period.days.map((date, i) => [day(date), ...some.map((pool) => grouped(pool.days[i]?.mostAtOnce ?? 0))]),
    })),
    text(
      `Not in these numbers: ${counted(leftOut.otherDays.jobs, 'job')} on weekends and other days that do not count ` +
        `(${counted(leftOut.otherDays.runMinutes, 'minute')}), ${counted(leftOut.skipped, 'skipped job')}, ` +
        `${counted(leftOut.copies, 'copy', 'copies')} of jobs that a partial re-run did not run again, and ` +
        `${counted(leftOut.neverReady, 'job')} that never could start, for example because the run was cancelled.`,
    ),
  ]
}

function checks(result: Result): { passed: boolean; text: string }[] {
  const { tests, repositories, period } = result
  const passed = tests.flatMap((test) => (test.name === 'required jobs known' && test.passed ? [test.repository] : []))
  const isQuiet = ({ pushes, mergeQueue }: RepositoryFacts) => pushes.all === 0 && mergeQueue.states.all === 0
  const quiet = new Set(repositories.filter(isQuiet).map(({ name }) => name))
  const known = passed.filter((name) => !quiet.has(name))
  const without = passed.filter((name) => quiet.has(name))
  return [
    ...tests.flatMap((test) => {
      if (test.name === 'history complete') return { passed: test.passed, text: completeness(result, test) }
      if (test.name === 'enough days') {
        const words = `${thoseThatCount(period.days.length, 'working day')}. Later versions need at least ${test.needed}`
        return { passed: test.passed, text: `${words} to give advice.` }
      }
      if (test.passed) return []
      return { passed: false, text: `Required jobs of ${test.repository}: ${whyUnknown(result, test)}.` }
    }),
    ...(known.length > 0 ? [{ passed: true, text: `The required jobs of ${someOf(known)} are known.` }] : []),
    ...(without.length > 0 ? [{ passed: true, text: withoutRequests(without) }] : []),
  ]
}

const thoseThatCount = (number: number, one: string) => `${counted(number, one)} ${number === 1 ? 'counts' : 'count'}`

const withoutRequests = (names: readonly string[]) =>
  `${someOf(names)} had no pull request in this time, so ${names.length === 1 ? 'it needs' : 'they need'} no required jobs.`

type TestOf<Name> = Extract<DataTest, { name: Name }>

function whyUnknown(result: Result, { repository: name, needed }: TestOf<'required jobs known'>): string {
  const repository = result.repositories.find((one) => one.name === name)
  if (!repository || repository.doneWhen.length === 0) {
    return 'runnerlab.yml does not say which jobs must be green before merging (doneWhen)'
  }
  const { unknown, pushes, mergeQueue } = repository
  if (unknown.length === 0)
    return `${thoseThatCount(numberOf(pushes.counted), 'pull request')}, and ${needed} are needed`
  const newest = `pull requests${mergeQueue.states.all > 0 ? ' and states of the merge queue' : ''}`
  const without = unknown.map((entry) => `no job "${entry}"`)
  const own = result.jobs.filter((job) => job.repository === name && !unknown.includes(job.name))
  const others = [...new Set(own.map((job) => job.name))]
  return (
    `most of the newest ${newest} had ${listed(without, ' or ')}, which doneWhen in runnerlab.yml names` +
    (others.length > 0 ? `. Jobs of this repository: ${someOf(others, PROPOSED, 'more')}` : '')
  )
}

function completeness(result: Result, { passed, runs, deletedRuns, unsure }: TestOf<'history complete'>): string {
  const { period, withoutHistory: unsaved } = result
  const { days, left, earlier = [], from, to, saved } = period
  const last = days.at(-1)
  const isMissing = left.some(({ why }) => why !== 'few pull requests')
  const isDeleted = !passed && deletedRuns > 0
  const share = `${grouped(deletedRuns)} of ${grouped(runs)} runs`
  const deleted =
    `${share} of the days that count ${deletedRuns === 1 ? 'is' : 'are'} missing, because GitHub had deleted ` +
    `${deletedRuns === 1 ? 'it before it was' : 'them before they were'} saved.`
  const nothing =
    `no import has read a whole day of ${someOf(unsaved)} yet, so none of these numbers contains ` +
    `${unsaved.length === 1 ? 'its' : 'their'} jobs.`
  const complete =
    `The history of ${days.length === 1 ? 'this working day' : `these ${days.length} working days`} is complete` +
    (deletedRuns > 0 ? `, except for ${share} that GitHub had deleted` : '') +
    (unsaved.length > 0 ? `, but ${nothing}` : '.')
  const isOne = left.length === 1
  const isMore = saved && ((from !== undefined && from < saved.from) || (to !== undefined && to > saved.to))
  return [
    isMissing ? 'Some working days do not count.' : isDeleted ? deleted : complete,
    ...(!isMissing && left.length > 0
      ? [`${daysInWords(left, last)} ${isOne ? 'does' : 'do'} not count: ${FEW} ${isOne ? 'a holiday' : 'holidays'}.`]
      : reasons(result, left)),
    ...(isMissing && isDeleted ? [deleted] : []),
    ...((isMissing || isDeleted) && unsaved.length > 0 ? [capital(nothing)] : []),
    ...(earlier.length > 0
      ? [
          `The days before ${dayInWords(days[0] ?? '', last)} do not count${left.length > 0 ? ' either' : ''}.`,
          ...reasons(result, earlier),
        ]
      : []),
    ...(unsure.length > 0
      ? [
          `In ${someOf(unsure)} a workflow had run before, but its first saved run is from one of these days or later. ` +
            'Probably nobody worked there in between, but GitHub can also have deleted runs of these days.',
        ]
      : []),
    ...beginning(result),
    ...(isMore
      ? [`The saved history goes from ${dayInWords(saved.from, last)} to ${dayInWords(saved.to, last)}.`]
      : []),
  ].join(' ')
}

/** Rule 6.2: the servers of today are only known from this day on. */
function beginning({ period: { after, days } }: Result): string[] {
  if (after === undefined) return []
  return [
    `Only days after ${dayInWords(after, days.at(-1))} count, because the servers in runnerlab.yml begin on that day.`,
  ]
}

const FEW = 'fewer than a third of the usual number of pull requests, for example because of'
const REASONS = new Map<WhyLeftOut, [one: string, many: string]>([
  ['few pull requests', [`${FEW} a holiday`, `${FEW} holidays`]],
  [
    'runs missing',
    [
      'GitHub deleted runs of this day before they were saved',
      'GitHub deleted runs of these days before they were saved',
    ],
  ],
  ['jobs missing', ['GitHub did not show the jobs of at least one run', 'GitHub did not show the jobs of some runs']],
  [
    'history begins',
    [
      'GitHub had already deleted a part of this day, or the saved history begins with it',
      'GitHub had already deleted a part of these days before the first import, or nobody worked then',
    ],
  ],
  [
    'jobs not ended',
    ['jobs of this day had not ended when it was read', 'jobs of these days had not ended when they were read'],
  ],
  ['not read', ['not read to its end by an import', 'not read to their end by an import']],
])

type LeftDays = Result['period']['left']

/** Some days that do not count: each of them if they are few. */
function daysInWords(some: LeftDays, beside: string | undefined): string {
  const names = some.map(({ day }) => dayInWords(day, beside))
  return names.length > NAMES ? `${names.length} working days between ${names[0]} and ${names.at(-1)}` : listed(names)
}

/** For every reason the days that do not count because of it, and the repositories if it is not all of them. */
function reasons({ period, repositories: all }: Result, some: LeftDays): string[] {
  return [...REASONS].flatMap(([why, [one, many]]) => {
    const ofReason = some.filter((day) => day.why === why)
    if (ofReason.length === 0) return []
    // histories begin one after the other, and the last ones decide which days count
    const last = why === 'history begins' ? ofReason.slice(-1) : ofReason
    const missing = all.filter(({ name }) => last.some(({ repositories }) => repositories.includes(name)))
    const where =
      missing.length > 0 && missing.length < all.length ? ` (${someOf(missing.map(({ name }) => name))})` : ''
    return [`${daysInWords(ofReason, period.days.at(-1))}: ${ofReason.length === 1 ? one : many}${where}.`]
  })
}
