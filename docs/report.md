# The report

`runnerlab report` prints what GitHub recorded about your repositories. This page explains every number and every check, the form for scripts, and the exit codes. How each number is made, rule by rule, is in [calculation.md](calculation.md).

```sh
runnerlab report
runnerlab report --all
runnerlab report --from 2026-11-01 --to 2026-11-30
```

It needs `runnerlab.yml` in the current folder and an import of its repositories. It needs no token and sends nothing.

Without options it shows the newest 20 complete working days. `--from` and `--to` choose others, both days included. With `--to` alone it shows the newest 20 up to this day, with `--from` alone all since. Days and hours are those of `timeZone` in [runnerlab.yml](settings.md).

Only Monday to Friday count. If Saturdays or Sundays have at least a third of the usual number of pull requests, the report says so below its title ([rule 6.2](calculation.md#62-which-days-count)).

## The tables

**Pull requests**

| Column    | Meaning                                                                                                                                                                                                                                                                                                                                                                           |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A bad day | 9 of 10 pull requests of such a day were done within this time. With fewer than 20 working days, or with fewer than 5 groups of days, it is the worst one. Otherwise the very worst one is left out, and of more days a few more, because one terrible day says little about the others ([rule 6.3](calculation.md#63-a-bad-day)). The text below the table says which one it is. |
| Usual     | The middle value: half of all pull requests were done within this time.                                                                                                                                                                                                                                                                                                           |
| Counted   | So many pull requests are behind these numbers. Each push to a pull request counts as one, and so does a later new start of the same commit, for example by a label, if it did not leave out the slowest workflows.                                                                                                                                                               |

The time begins with the push and ends when the last required job of the first attempt has ended, whether it succeeded or failed. Waiting is included, also for somebody who has to approve the run. The text below the table says in how many pull requests a run began more than ten minutes after the push, and in how many somebody repeated a run with a required job. A `-` means that there is no number: nothing of this kind happened, or the reason is under "What was checked".

On a day with fewer than 30 pull requests, 9 of 10 say little. Such days are put together with the next ones until there are 30, and "a bad day" is then the value of such a group.

"Not counted" below the table says how many pull requests are in none of these numbers, and why. If there are several reasons for one pull request, it has the first of [this list](calculation.md#26-what-counts-as-one-pull-request).

**Merge queue** is there if you have one. All runs that test the same state of the queue are one. The rules are those of pull requests, and the text below the table says how many states do not count. But "9 of 10 within" is the value of the whole period, not of a bad day.

**Runners**

| Column         | Meaning                                                                                                                                                                                                                     |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Jobs, Minutes  | How many jobs there were on the working days in the title, and the run time of all of them together. Weekends and other days that do not count are not in it, and neither are repositories that are not in `runnerlab.yml`. |
| At once        | The highest number of jobs that ran at the same moment.                                                                                                                                                                     |
| Usual wait     | Half of the jobs that ran waited no longer than this.                                                                                                                                                                       |
| 9 of 10 within | 9 of 10 jobs that ran waited no longer than this.                                                                                                                                                                           |

There is a row for each pool in `runnerlab.yml`, also if no job belongs to it. Two more are there if they have jobs: "GitHub standard" for GitHub's standard runners, and "other runners" for jobs whose labels fit no pool, or of which GitHub does not say where they ran. In `--json` they are also there if only other days have such jobs. The text below the table names these labels. A job belongs to a pool only if the pool has all of its labels. GitHub's larger runners are in the row "other runners" until they have [an entry](settings.md#which-jobs-belong-to-a-pool). If no job belongs to one of your pools, compare its labels with `runs-on` in your workflows.

**These are not the minutes of a bill.** GitHub [rounds every job up](https://docs.github.com/en/billing/reference/actions-runner-pricing) to a full minute, so a job of ten seconds is billed like one of a minute. It also bills the jobs of weekends, and those of repositories that are not in `runnerlab.yml`.

A wait begins when a job could start, and ends when it gets a runner. A job that was cancelled while it waited, or failed without a runner, is not in the last two columns, because nobody knows how long it would have waited. The text below the table says how many such jobs there were.

GitHub does not say why a job waited. These numbers also have the jobs that waited for an approval, for a timer, or for another run that had to end first. Only waits of more than 25 hours are left out, because GitHub ends a job that has waited 24 hours for a runner.

Compare "At once" with the number of slots that you have. It is the highest moment of all these days. If the two are equal, all slots were busy at least once, perhaps only for a minute. This alone does not say that jobs waited because slots were missing. If "At once" is higher, more runners have these labels than you know of. If it is clearly lower although jobs waited long, they waited for one of these reasons, which are possible in the other cases too:

- They did not wait for a runner, but for one of the reasons above, or because of a limit like `max-parallel` in the workflow.
- Some of your runners were off.
- The other slots were busy with jobs of repositories that are not in `runnerlab.yml`.
- They needed slots of one size, and only these were busy.

**Jobs waiting at once** shows at which hours of the day jobs wait. A number of 2.8 at 13:00 means that between 13:00 and 14:00 on average 2.8 jobs were waiting. The number of jobs that had to wait in this hour is higher, because each of them waited only for a part of it. There is one list for each row of "Runners" whose last column is a minute or longer, and for each row in which jobs waited, but none got a runner. It is left out if at every hour fewer than 0.05 jobs waited. If there is no list at all, some jobs can still have waited long. Of those that waited a minute or longer on average, the text then names the one with most minutes waited.

**Jobs with most minutes** shows what keeps the runners busy. The jobs of a matrix are one row if their names differ only in what is in brackets. With names of their own, for example `name: e2e ${{ matrix.shard }}`, each of them has a row. "Minutes waited" is the waiting time of all jobs of a row together, also of those that never got a runner. Jobs of one push often wait at the same time, so this is more than the time that people waited. If your jobs ran on several kinds of runners, a last column says on which.

`--all` adds the times of every single day, the weekends, the most jobs at once on every day, the waiting jobs of all 24 hours also where nearly nobody waited, all jobs instead of five, and how many jobs are in none of these numbers, for example because they ran on a weekend.

## What was checked

Every report with at least one complete working day has these checks. `ok` means passed, `no` means that something is missing, with the reason. None of them stops the report. Later versions give advice only if the first two pass. If the third one does not, a repository counts only with its jobs, without the minutes of its pull requests. If a reason is only true for some of your repositories, their names follow in brackets.

| It says                                                                                        | What to do                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| not read to its end by an import                                                               | Import again, with all repositories of `runnerlab.yml` in one command: a day counts only if it was read in every one of them. Days after the last import are of this kind too, and those of a month of which a file is damaged. An import with `--from` or `--to` can also have left a day out. If a repository no longer exists, take it out of `runnerlab.yml`: as long as it is there, no new day counts.                                 |
| GitHub did not show the jobs of at least one run                                               | Nothing, or [report it](https://github.com/smnklimaszyk/runnerlab/issues) if it happens often. Every import asks again as long as GitHub has the run, and the day counts as soon as the jobs are there. One run can take several days away, because nobody knows on which of them its jobs ran ([rule 7](calculation.md#7-checks-of-the-data)). The import names some of these runs ([rule 1.6](calculation.md#16-runs-without-their-jobs)). |
| jobs of this day had not ended when it was read                                                | Import again.                                                                                                                                                                                                                                                                                                                                                                                                                                |
| GitHub had already deleted a part of this day, or the saved history begins with it             | Nothing. The saved history begins with this day, and earlier runs of it can be missing. With an import every day this never happens to a new day.                                                                                                                                                                                                                                                                                            |
| GitHub had already deleted a part of these days before the first import, or nobody worked then | Nothing. The saved history of the repository in brackets, or of all of them if there are no brackets, begins with the last of these days.                                                                                                                                                                                                                                                                                                    |
| GitHub deleted runs of this day before they were saved                                         | Nothing brings them back. [Import every day](daily-import.md), and [raise the retention](../README.md#first-of-all-raise-the-retention). If one of your workflows deletes runs, let it keep them for at least a week.                                                                                                                                                                                                                        |
| 2,400 of 9,600 runs of the days that count are missing                                         | Nothing brings them back. The days still count, because each of them misses only a few. But there were more jobs than the report shows. [Import every day](daily-import.md), and [raise the retention](../README.md#first-of-all-raise-the-retention).                                                                                                                                                                                       |
| In … a workflow had run before, but its first saved run is from one of these days or later     | Ask somebody who knows this repository. If nobody worked there before, all is well. If people did, GitHub had deleted these runs before an import could save them, and their jobs are missing on the first days of the report. Then begin it later, with `--from`, until this sentence is gone, and [raise the retention](../README.md#first-of-all-raise-the-retention) of this repository.                                                 |
| fewer than a third of the usual number of pull requests, for example because of a holiday      | Nothing. If your team or the number of its repositories has grown a lot, these can also be the days before that.                                                                                                                                                                                                                                                                                                                             |
| The days before … do not count                                                                 | Fewer than 20 working days count. Behind this sentence are the days before the first of them, with the same reasons.                                                                                                                                                                                                                                                                                                                         |
| Only days after … count, because the servers in runnerlab.yml begin on that day                | Nothing, if the runners really were others before that day. Otherwise correct [`servers`](settings.md#when-your-runners-began).                                                                                                                                                                                                                                                                                                              |
| The saved history goes from … to …                                                             | `--from` or `--to` asked for more than that.                                                                                                                                                                                                                                                                                                                                                                                                 |
| no import has read a whole day of … yet                                                        | The repository is in `runnerlab.yml`, but was never imported under this name, or its first import was stopped early. None of the numbers contains its jobs. Import it, or correct the name.                                                                                                                                                                                                                                                  |
| 7 working days count. Later versions need at least 10 to give advice.                          | Go on importing.                                                                                                                                                                                                                                                                                                                                                                                                                             |
| runnerlab.yml does not say which jobs must be green before merging                             | Enter them under `doneWhen`. In a terminal the report asks for them.                                                                                                                                                                                                                                                                                                                                                                         |
| most of the newest pull requests had no job "test", which doneWhen in runnerlab.yml names      | Correct the name under `doneWhen`. Perhaps the job has a new name. The message lists the other jobs of this repository. If you have just changed the name, wait until five pull requests have the new job.                                                                                                                                                                                                                                   |
| 4 pull requests count, and 10 are needed                                                       | Go on importing, or look whether `doneWhen` names jobs that seldom run, or [small checks beside tests that run for `push`](settings.md#which-jobs-are-required).                                                                                                                                                                                                                                                                             |
| acme/website had no pull request in this time, so it needs no required jobs                    | Nothing. Its jobs are in all other numbers.                                                                                                                                                                                                                                                                                                                                                                                                  |

## Other messages

They go to the error output, so they are never part of a result that you save.

| It says                                                                   | Meaning                                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No import has read a whole day of … yet                                   | The repository is in `runnerlab.yml`, but was never imported under this name, or its first import was stopped early. The report is without it.                                                                                                                        |
| … is saved, but not in runnerlab.yml                                      | The opposite. Add it if it belongs into the report, but only if somebody still imports it: otherwise no new day would count with it. This is not said any more when others were imported more than 30 days after it.                                                  |
| … is the same repository as …                                             | The repository was renamed and is in the file with both names. One of them is enough.                                                                                                                                                                                 |
| Another repository that was called … is saved too                         | Two repositories had this name, one after the other. If the older one still exists under another name, add this name to the import and to `runnerlab.yml`. If it is of no use any more, [delete it](token-and-privacy.md#deleting): its id is the name of its folder. |
| Damaged, so it is not used                                                | A file of the archive is not as it was written, for example after a fault of the disk. Do not delete it: import first. This reads its runs again, as far as GitHub still has them, and then adds `.damaged` to its name. After that you can delete it.                |
| Rows of the archive that a newer version of Runner Lab wrote are not used | Somebody imports with a newer version than yours. Update this one.                                                                                                                                                                                                    |
| The saved history ends on …                                               | The last import was more than 30 days ago. GitHub deletes runs, so import again soon.                                                                                                                                                                                 |
| This version of Runner Lab is from …                                      | It is more than 90 days old. The program never looks for updates by itself.                                                                                                                                                                                           |

## For scripts

```sh
runnerlab report --json > report.json
```

This prints the whole result as JSON, always with all details, and asks nothing. `format` rises when a field goes away or changes its meaning, `calculation` when the same history gives other numbers. New fields can come at any time. A value that is not known is never `null`, but an object with the key `missing` and the reason. The same is true for a count that nobody knows without a correct `doneWhen`: it is never 0.

<!-- generated: result -->

```ts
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
```

<!-- /generated -->

## Exit codes

| Code  | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0`   | Done.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `1`   | Failed. The message says why, for example that GitHub did not answer or does not accept the token. What an import had read until then is saved, and the same command goes on from there. It is also the code of an import to which GitHub did not show a repository, many runs of a list, or the jobs of a run. All others are saved, and the next import asks again. That GitHub does not show the jobs of a run is only a failure the first time, and once more after somebody has repeated this run. An import also ends with this code, but only once, if a name in the command belongs to another repository than the one that had it at an earlier import, and the command does not import that one any more. |
| `2`   | The command is wrong, there is no token, or `runnerlab.yml` is missing, wrong, or names no repositories.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `3`   | Only `import`: everything that GitHub shows is saved, but some runs were deleted on GitHub before this import listed them. Import more often. If one of your workflows deletes runs, let it keep them for at least a week.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `130` | Stopped with Ctrl+C. What was read is saved.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
