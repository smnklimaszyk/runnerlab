/** Milliseconds, always whole: a duration, or a moment since the start of 1970 in UTC. */
export type Ms = number

// ---------------------------------------------------------------------------------------------------------------------
// Rows of the archive (rule 1.10). They keep GitHub's own names and words, so that they can be compared with GitHub.

export type BranchKind = 'merge queue' | 'default' | 'other'

/** A run as GitHub listed it. A repeated run has the same id and a higher `run_attempt`. */
export interface StoredRun {
  id: number
  run_number: number
  run_attempt: number
  workflow_id: number
  path: string
  event: string
  status: string | null
  conclusion: string | null
  created_at: string
  run_started_at: string | null
  updated_at: string
  /** The id of the first run of the same push. */
  push: number
  /** The first 16 hex digits of SHA-256 over `<id of the branch's repository>:<branch name>`. */
  branch: string | null
  branchKind: BranchKind
  /**
   * Only there if GitHub perhaps did not show all jobs of the run, and then imports ask for them again (rule 1.6). So
   * many jobs it counted for all attempts together. 0: its list was empty, or had only jobs of earlier attempts. null:
   * the import got no list, because of an error, because GitHub had deleted the run, or because the import did not ask
   * any more after twelve errors in a row.
   */
  jobs?: number | null
}

export interface StoredJob {
  id: number
  run_id: number
  run_attempt: number
  name: string
  labels: string[]
  status: string
  conclusion: string | null
  created_at: string
  started_at: string | null
  completed_at: string | null
  runner_id: number | null
  runner_name: string | null
  runner_group_name: string | null
  /** The name of Runner Lab's own measuring step, if the job has one. */
  step?: string
}

/** One import read every run that was created from `from` until just before `to`. */
export interface StoredRead {
  at: string
  from: string
  to: string
  repository: { id: number; name: string; private: boolean }
  /**
   * Only there if GitHub counted so many more runs than it showed, in the lists from which this time was read. A list can
   * have several days, so the same runs can be counted in several rows.
   */
  hidden?: number
}

export type StoredRow = { run: StoredRun } | { job: StoredJob } | { read: StoredRead }

// ---------------------------------------------------------------------------------------------------------------------
// Records: the same runs and jobs with GitHub's habits taken out (rules 1), the input of the calculation.

/** One attempt of a run. */
export interface Run {
  /** Its place in `History.repositories`. */
  repository: number
  id: number
  attempt: number
  /** GitHub counts the runs of every workflow. A missing number is a run that GitHub deleted. */
  number: number
  /** The path of the workflow file. */
  workflow: string
  workflowId: number
  event: string
  branch: string | null
  branchKind: BranchKind
  push: number
  created: Ms
  /** `created`, or for a repeated attempt the moment at which it was started. */
  arrives: Ms
  /** GitHub says that it has ended. */
  done: boolean
  cancelled: boolean
  /** GitHub skipped it as a whole, so none of its jobs ran. */
  skipped: boolean
  /** It succeeded, but GitHub has none of its jobs any more (rule 1.6). */
  lost: boolean
  /**
   * GitHub did not show its jobs, or not enough of them, so nobody knows how many ran (rule 1.6): the time in which they
   * can have run. null: GitHub showed them.
   */
  unread: Stretch | null
}

/**
 * Where a job ran: on GitHub's standard or larger runners, on a runner of the team or a vendor, or nowhere. Unclear: its
 * runner looks like one of GitHub's but is not named like one, or it succeeded and GitHub does not name its runner.
 */
export type Where = 'github' | 'larger' | 'own' | 'unclear' | 'none'

export interface Job {
  /** The place of its run in `History.runs`. */
  run: number
  id: number
  name: string
  /** Lower case, sorted, without the id of the run. */
  labels: string[]
  /** The runner group in lower case. */
  group: string | null
  runner: string | null
  where: Where
  /** null: it was cancelled before the jobs that it needs had ended. */
  ready: Ms | null
  /** null: it never got a runner. */
  started: Ms | null
  /** null: it has not ended. */
  ended: Ms | null
  result: 'success' | 'failure' | 'cancelled' | 'other'
  /** GitHub's word for a job that has not ended, for example `queued`. */
  open: string | null
}

/** A job that GitHub did not run: because of its `if`, because of another job, or because its run was cancelled. */
export interface SkippedJob {
  /** The place of its run in `History.runs`. */
  run: number
  /** A skipped matrix is one row, under the name that stands in the workflow file: `test (${{ matrix.node }})`. */
  name: string
  at: Ms
}

export interface History {
  /** The names of the repositories. */
  repositories: string[]
  /** By creation, id and attempt. */
  runs: Run[]
  /** By run, then id. */
  jobs: Job[]
  /** By run, then id. */
  skipped: SkippedJob[]
  /** When the rows were created that a partial re-run copied (rule 1.1). */
  copies: Ms[]
}

// ---------------------------------------------------------------------------------------------------------------------
// Time. `cli/` turns the time zone into days before the calculation starts.

/** From `from` until just before `to`. */
export interface Stretch {
  from: Ms
  to: Ms
}

/** A time that an import has read, and when. */
export interface ReadStretch extends Stretch {
  at: Ms
}

/** A day in the time zone of the settings. It can have 23 or 25 hours. */
export interface Day {
  /** For example `2026-12-07`. */
  date: string
  /** 0 is Monday. */
  weekday: number
  start: Ms
  end: Ms
  /** In their order. When the clocks go back, the same hour comes twice. */
  hours: { hour: number; start: Ms; end: Ms }[]
}

// ---------------------------------------------------------------------------------------------------------------------
// Settings: what the calculation reads of runnerlab.yml.

/** Slots of one size in a pool. */
export interface SlotSize {
  /** Lower case, sorted. */
  labels: string[]
  perServer: number | null
}

export interface PoolSettings {
  name: string
  kind: 'fixed' | 'on-demand' | 'vendor' | 'github' | null
  sizes: SlotSize[]
  /** The runner group in lower case, if the pool is given by it. */
  group: string | null
  servers: { from: string | null; count: number }[]
  /** Patterns of runner names for every server, `*` stands for any characters. */
  runnerNames: Map<string, string[]>
}

export interface RepositorySettings {
  name: string
  target: Ms | null
  /** The jobs that must be green before merging. */
  doneWhen: string[] | null
}

/** What the record says about the jobs that must be green before merging, by the names of their families. */
export interface Guess {
  /** They ran in nearly every push without a failure. */
  jobs: string[]
  /** They ran less often, the one that ran in most of the pushes first. */
  others: string[]
}

/** One set of labels that jobs asked for, a comment in the first settings. */
export interface LabelSet {
  labels: string[]
  jobs: number
  /** The highest number of jobs that ran at once. */
  atOnce: number
  /** On how many runner names they ran. */
  names: number
}

/** A pool of the first settings: own runners that can replace each other. */
export interface OwnPool {
  name: string
  /** What its jobs asked for, the set with most jobs first. */
  sets: LabelSet[]
  /** Guessed: the patterns of the runner names of every server. */
  runnerNames: Map<string, string[]> | null
  /** Guessed: jobs that need something that only these runners have. */
  selfHostedOnly: string[]
}

export interface Settings {
  timeZone: string
  repositories: RepositorySettings[]
  pools: PoolSettings[]
}

// ---------------------------------------------------------------------------------------------------------------------
// The result: what `report --json` prints, and what the words of the report are made of. docs/report.md is generated
// from the comments here.

/** Why there is no number. */
export type WhyMissing =
  /** `runnerlab.yml` does not say which jobs must be green before merging. */
  | 'doneWhen is missing'
  /** `doneWhen` names a job that most of the newest pull requests do not have, for example because of a new name. */
  | 'doneWhen has an unknown name'
  /** Nothing of this kind happened in the period. */
  | 'none in this period'

/**
 * A number with its range, or the reason why there is none. A recorded number has two equal ends. It is never null,
 * because `null <= 30` is true in JavaScript.
 */
export type Value = { low: number; high: number; origin: 'recorded' | 'calculated' } | { missing: WhyMissing }

/** How many, or the reason why nobody knows it. Every count that depends on `doneWhen` is of this kind. */
export type Count = number | { missing: WhyMissing }

/** Why a working day does not count. */
export type WhyLeftOut =
  /** GitHub refused to show the jobs of a run of this day, or more than 2% of them are missing. */
  | 'jobs missing'
  /** No import has read this day to its end in every repository, for example because it is later than the last import. */
  | 'not read'
  /**
   * The saved history of a repository begins with this day or later, although there were earlier runs. Mostly GitHub had
   * deleted them before the first import, or this began with the day (`--from`).
   */
  | 'history begins'
  /** More than 2% of the run numbers of a workflow, and more than one, are missing: GitHub deleted these runs. */
  | 'runs missing'
  /** Jobs of this day were waiting or running when it was read. */
  | 'jobs not ended'
  /** Fewer than a third of the usual number of pull requests, for example because of a holiday. */
  | 'few pull requests'

/** The times of several pull requests, or of several states of the merge queue. */
export interface Times {
  /** The middle one. */
  usualMinutes: Value
  /** 9 of 10 took at most so long. */
  nineOfTenMinutes: Value
}

/**
 * All pushes to pull requests, or all states that the merge queue tested. Only the `counted` ones are in the minutes.
 * Each of the others is in one of the numbers from `onlySome` to `nothingRan`, that of the first reason that is true.
 * Without a correct `doneWhen` only `all` is known.
 */
export interface PushCounts {
  all: number
  counted: Count
  /** Of the counted ones: those with a run that began more than 10 minutes after the push, for example an approved one. */
  startedLate: Count
  /**
   * Of the counted ones: those of which somebody repeated a run with a job in `doneWhen`. Only its first attempt is in
   * the minutes.
   */
  repeated: Count
  /**
   * They started only some of the workflows that have a job in `doneWhen`, and not the slowest ones, for example because
   * somebody edited the title of the pull request.
   */
  onlySome: Count
  /** A job in `doneWhen` had not ended, or could still come. */
  notEnded: Count
  /** Jobs were cancelled before the result was known, for example by a newer push. */
  cancelled: Count
  /**
   * A workflow that has a job in `doneWhen` in other pushes ended without any job, or GitHub did not show all of its
   * jobs.
   */
  noJobs: Count
  /** They ran without a job in `doneWhen` that other pushes have. */
  jobMissing: Count
  /** The names of these jobs. Empty if there are none, or if they are not known. */
  missingNames: string[]
  /** None of the jobs in `doneWhen` ran. */
  nothingRan: Count
}

export interface RepositoryFacts {
  name: string
  /** The jobs that must be green before merging, as `runnerlab.yml` names them. Empty if it does not. */
  doneWhen: string[]
  /** Names in `doneWhen` that most of the newest pull requests do not have (rule 2.6). Then there are no minutes. */
  unknown: string[]
  /** The value of a bad day (rule 6.3): of all days the worst one after `daysLeftOut` even worse ones. */
  badDayMinutes: Value
  daysLeftOut: Count
  /** So many days, or groups of days that were put together, have a value (rule 6.1). */
  groups: Count
  /** The middle one of all pull requests that count. */
  usualMinutes: Value
  /** Each push to a pull request is one. */
  pushes: PushCounts
  /** Every working day of the period: 9 of 10 pull requests of this day were done within these minutes. */
  days: { day: string; counted: Count; minutes: Value }[]
  /** Pull requests of the weekends between the first and the last day of the period. */
  weekend: Times & { counted: Count }
  /** The same for the merge queue: all runs that tested one state of the queue are one. */
  mergeQueue: Times & { states: PushCounts }
}

/** The runners of one row of the report. */
export interface PoolName {
  /** The names in `runnerlab.yml`. Several, if nobody can tell in which of them a job ran. */
  names: string[]
  /** `github`: GitHub's standard runners. `no pool`: the job fits no pool of `runnerlab.yml`, or its runner is unknown. */
  kind: 'entered' | 'github' | 'no pool'
}

export interface PoolFacts extends PoolName {
  jobs: number
  runMinutes: number
  /** So many of these jobs could start, but were cancelled or failed before they got a runner. */
  neverRan: number
  /**
   * Of the jobs that ran: from the moment at which a job could start until it got a runner. GitHub does not say why it
   * waited: it can also have been an approval, a timer or a limit in the workflow. Waits of more than 25 hours are left
   * out, because GitHub ends a job that has waited 24 hours for a runner.
   */
  usualWaitSeconds: Value
  nineOfTenWaitSeconds: Value
  /** The highest number of jobs that ran at once on every working day. */
  days: { day: string; mostAtOnce: number }[]
  /** So many jobs waited in each hour of the day, on the average of all working days, also those that never ran. */
  hours: { hour: number; waiting: number }[]
}

/** The checks that a later calculation needs (chapter 7 of the rules). */
export type DataTest =
  /**
   * `runs`: those of the days that count. `deletedRuns`: so many of them GitHub had deleted before they were saved.
   * `unsure`: repositories with few runs, in which a workflow had run before, but its first saved run is from one of the
   * days that count or later. Probably nobody worked there in between, but GitHub can also have deleted the runs.
   */
  | { name: 'history complete'; passed: boolean; runs: number; deletedRuns: number; unsure: string[] }
  /** So many days are needed. */
  | { name: 'enough days'; passed: boolean; needed: number }
  /** So many counted pull requests are needed. */
  | { name: 'required jobs known'; passed: boolean; repository: string; needed: number }

export interface Result {
  /** Rises when a field goes away or changes its meaning. */
  format: 1
  /** Rises when the same history gives other numbers. */
  calculation: 1
  runnerlab: { version: string; date: string }
  timeZone: string
  period: {
    /** The working days that count. */
    days: string[]
    /** The working days since the first of them, or since `from`, that do not count, and the repositories because of which. */
    left: { day: string; why: WhyLeftOut; repositories: string[] }[]
    /** Only if fewer than 20 days count: the working days before the first of them, and why they do not count. */
    earlier?: { day: string; why: WhyLeftOut; repositories: string[] }[]
    /** What `--from` and `--to` asked for. */
    from?: string
    to?: string
    /** Only later days count, because the servers in `runnerlab.yml` begin on this day. */
    after?: string
    /**
     * Only if the team works on weekends too: the complete Saturdays or Sundays between the first and the last of
     * `days`, and all their pull requests. Of the other numbers only those in `weekend` have them (rule 6.2).
     */
    weekends?: { saturdays: number; sundays: number; pushes: number }
    /** The day of the oldest saved run, and the last day that an import has read to its end in at least one repository. */
    saved?: { from: string; to: string }
  }
  repositories: RepositoryFacts[]
  /**
   * Repositories in `runnerlab.yml` of which no import has read anything, mostly because nobody imported them. The
   * numbers are without them. If a part of one was read, its other days do not count: `not read`.
   */
  withoutHistory: string[]
  /** Repositories that an import has read, but of which no run is saved. */
  withoutRuns: string[]
  pools: PoolFacts[]
  /** The names of jobs without what is in brackets, those with most minutes first. One row for each pool. */
  jobs: {
    repository: string
    workflow: string
    name: string
    pool: PoolName
    jobs: number
    runMinutes: number
    /** Jobs that waited but never ran are in it too. */
    waitMinutes: number
  }[]
  tests: DataTest[]
  /** Why jobs of the period are in the pool `no pool`. */
  withoutPool: {
    /** What the jobs asked for that fit no pool of `runnerlab.yml`, the set with most jobs first. */
    labels: { labels: string[]; jobs: number }[]
    /** So many jobs of which GitHub does not say where they ran. */
    unclear: number
  }
  /**
   * Jobs that are in none of these numbers: skipped, copied by a partial re-run, or cancelled before they could start.
   * `otherDays` are those of the weekends and of days that do not count, between the first and the last day of the
   * period.
   */
  leftOut: { skipped: number; copies: number; neverReady: number; otherDays: { jobs: number; runMinutes: number } }
}

// ---------------------------------------------------------------------------------------------------------------------
// The answer: sentences and tables of words, in the order in which a view shows them.

export type Block =
  | { kind: 'title'; text: string }
  | { kind: 'text'; text: string }
  /** The first column is a name, all others are numbers. The heading of the table is the head of the first column. */
  | { kind: 'table'; head: string[]; rows: string[][] }
  /** `part`: the length of the bar, from 0 to 1. */
  | { kind: 'bars'; heading: string; rows: { label: string; number: string; part: number }[] }
  | { kind: 'checks'; heading: string; rows: { passed: boolean; text: string }[] }
