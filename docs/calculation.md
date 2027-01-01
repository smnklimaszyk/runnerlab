# How the numbers are made

Version 0.1 shows recorded facts: GitHub's record, counted and sorted, without a model behind it. This page has every rule for that, with the tests that check it. If a number looks wrong, the rule behind it is here.

The numbers of the rules come from the [design](superpowers/specs/2026-12-26-runner-lab-rules.md), which also has the rules of later versions. That is why there are gaps. Where this page and the design differ, this page counts.

- [Words](#words)
- [Percent values, rounding, order](#percent-values-rounding-order)
- [From GitHub's rows to runs and jobs](#from-githubs-rows-to-runs-and-jobs)
- [Pull requests, merge queue, runners](#pull-requests-merge-queue-runners)
- [The numbers of the report](#the-numbers-of-the-report)
- [The first settings](#the-first-settings)
- [Thresholds](#thresholds)
- [When the numbers change](#when-the-numbers-change)

## Words

| Word          | Meaning                                                                                                                                                                                                                                                                   |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| slot          | Room for one job at a time. GitHub calls it a runner.                                                                                                                                                                                                                     |
| pool          | The runners of one entry under `pools` in `runnerlab.yml`. GitHub's standard runners are one more pool.                                                                                                                                                                   |
| run, attempt  | One start of a workflow. If somebody repeats it, it keeps its id and gets the next attempt number.                                                                                                                                                                        |
| run number    | GitHub counts the runs of every workflow: 1, 2, 3, and so on.                                                                                                                                                                                                             |
| push          | The pull request runs of one commit that were created within two minutes. If the same commit starts runs again later, because somebody sets a label, edits the title, or closes the pull request, that is one more push. The report counts each push as one pull request. |
| required jobs | The jobs named under `doneWhen` in `runnerlab.yml`: those that must be green before merging.                                                                                                                                                                              |
| ready         | A job is ready when the jobs that it needs have ended (1.2).                                                                                                                                                                                                              |
| wait          | The time from the moment in which a job is ready until it gets a runner. It can have other reasons too.                                                                                                                                                                   |
| working day   | Monday to Friday, in the time zone of `runnerlab.yml`. Holidays do not count (6.2).                                                                                                                                                                                       |
| bad day       | One of the worst days of the report (6.3). It says how long pull requests take when much is going on.                                                                                                                                                                     |

## Percent values, rounding, order

### 0.2 Percent values

"9 of 10 are done within 12 minutes" is the 90% value. The times are sorted, and of n times the one at place 90 × n ÷ 100 is taken, rounded up to a whole place. So it is always a time that really occurred. "Usual" is the 50% value.

Tests: [values](../src/core/evidence/values.test.ts)

### 0.3 Rounding

All times are whole milliseconds until the end. Then each number is rounded once: pull requests and run times to minutes, waits to seconds, the number of waiting jobs to tenths. Exactly half goes up.

Tests: [values](../src/core/evidence/values.test.ts), [facts](../src/core/evidence/facts.test.ts)

### 0.4 Order

Runs are sorted by creation, id and attempt, jobs by run, then id. So the same history always gives the same report, whatever the order of the files in the archive.

Tests: [map](../src/github/map.test.ts)

## From GitHub's rows to runs and jobs

GitHub documents neither the copied rows of rule 1.1, nor when it creates the row of a job (1.2), nor the ids of its own runners (1.4). These three were read from the records of public projects.

### 1.1 Rows that are left out

Two kinds of rows are no work for a runner. They are in none of the tables, and `report --all` says how many there were:

- skipped jobs. Rule 2.6 still looks at their names, and at the moment in which GitHub skipped them;
- copies. If only the failed jobs of a run are repeated, GitHub copies the rows of all others into the new attempt. Such a row has an attempt above 1 and started before it was created.

Tests: [map](../src/github/map.test.ts)

### 1.2 When a job is ready

GitHub creates the row of a job when the last job that it needs has ended. So a job is ready at its `created_at`, and its wait begins there.

A repeated attempt counts as a run of its own that begins at its `run_started_at`. GitHub only lists the last attempt of a run. An older one begins when the first of its jobs was created, the first one with the run, and ends with its last job. The first one is a run without jobs if GitHub shows none, for example because it was cancelled while it waited for another run. Repeated attempts keep runners busy, but they never count as a pull request.

Tests: [map](../src/github/map.test.ts)

### 1.3 Jobs without a runner

A job without the name of a runner never started. It waited from its creation until it was cancelled. If it had already ended when it was created, it was never ready, because the jobs that it needs had not ended. Such jobs are only counted (`report --all`).

A job that succeeded has run, even if GitHub does not say where. It then belongs to no pool.

Tests: [map](../src/github/map.test.ts)

### 1.4 Whose runner it was

| Runner                         | How it is recognised                                                                                                                                       |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GitHub's standard runners      | The runner id is 1,000,000,000 or more, the name of the runner ends in this id, its group is `GitHub Actions`, and no label ends in `-large` or `-xlarge`. |
| GitHub's larger runners        | The same id and name, but another group, or a label with one of these endings. They need an entry under `pools`.                                           |
| your own, or those of a vendor | The runner id is below 1,000,000,000. They need an entry under `pools`.                                                                                    |

If id and name do not fit together, the job belongs to no pool.

Tests: [map](../src/github/map.test.ts)

### 1.5 Labels

Labels are compared in lower case and sorted. Some systems start a runner for one run and put the id of the run into a label. This id is cut out, together with an attempt number directly behind it. A job that names a runner group but no label gets the label `group:<name of the group>`.

Tests: [map](../src/github/map.test.ts)

### 1.6 Runs without their jobs

A finished run without any job counts as missing (rule 7) only if it succeeded: then it had jobs, and GitHub has deleted them. In a repeated run one attempt of this kind is enough, and the run is still only one. A run that failed or was cancelled can really have no job, for example because of a mistake in the workflow file, or because nobody approved it for 30 days.

GitHub also says how many jobs a run has, those of all its attempts together. If it shows fewer, or none of the last attempt, the row of the run gets the field `jobs`, and imports ask again:

| `jobs`                        | What happened                                                                                                                                 | What follows                                                                                                                                      |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `null`                        | GitHub answered with an error, or deleted the run after it had listed it. Or the import had given up before, after twelve such runs in a row. | Nobody knows how many jobs ran. The days on which they can have run do not count (rule 7). Every import asks again as long as GitHub has the run. |
| the number that GitHub counts | More than 2% of these jobs are missing, also with those that were saved before.                                                               | The same.                                                                                                                                         |
| the number that GitHub counts | At most 2% are missing.                                                                                                                       | Imports ask again until two of them, at least half a day apart, have listed its day since the run ended. Then the jobs are taken as they are.     |
| `0`                           | The list was empty, or had only jobs of earlier attempts.                                                                                     | The same. But a run that succeeded had jobs, so imports ask for them until its day is 32 days old.                                                |

In the last two cases GitHub's answer counts until a later import gets more. So a report between two imports can show too few jobs. If GitHub once answered with an error for the same run, an import had reason to expect jobs. Then imports ask until its day is 32 days old here too. If the day is older than that already, two looks are enough, also if one of them got the error.

Tests: [map](../src/github/map.test.ts), [archive](../src/archive/archive.test.ts), [gaps](../src/core/workload/gaps.test.ts), [days](../src/core/evidence/days.test.ts), [pushes](../src/core/workload/pushes.test.ts), [facts](../src/core/evidence/facts.test.ts), [import](../test/import-unread.test.ts)

### 1.7 Long lists

GitHub ends a filtered list of runs after 1,000 rows, without an error. The import therefore halves the time that it asks for until every part has fewer.

GitHub also says how many runs a list has, and sometimes counts some that it does not show. If runs are missing, the import reads the list a second time. If some are still missing then, it saves what it got:

- More than 10 runs and more than 2% of one list are missing: the import says so and ends with exit code 1. It does not note the time of this list as read, so the next import reads the list again. Days that no earlier import has read do not count until then (rule 7). In a small repository the whole history is one list.
- Otherwise the time is noted as read, with the number of missing runs in the field `hidden`. Usually a time is read for the last time when it is 32 days old. If runs are missing even then, one more import reads it, at least half a day later, and after that it is taken as it is.

Whether a day counts that was noted as read is decided by the run numbers alone (rule 7), before the last look and after it. A number is only missing if an earlier and a later one of the same workflow are saved. So if GitHub does not show the newest runs of yesterday, a report counts yesterday without them until the next import. And if it does not show the oldest runs to the first import, and deletes them before the next one, nothing shows that they are missing.

Tests: [lists](../src/github/lists.test.ts), [import](../test/import-lists.test.ts), [archive](../src/archive/archive.test.ts)

### 1.10 What is saved

GitHub's rows are saved with GitHub's own names, reduced to [these fields](token-and-privacy.md#what-is-saved). Characters that nobody sees but that can move or colour other text are taken out of all names. The same happens to the names in `runnerlab.yml`, to the checks that a repository demands and to answers at the terminal, so that a name is the same everywhere. Some emojis are made of several characters with an invisible one between them. They fall apart into these. Four fields of a run are made by the import:

- `push`: the id of the first run of the same push. The runs of one commit belong to one push if they were created within two minutes of the first one. A later run of the same commit begins a new push. GitHub can hide the first run (1.7) and show it later, and somebody can delete it. So if imports have saved several rows of a run, the smallest `push` of them counts.
- `branch`: the first 16 hex digits of the SHA-256 of `<repository id>:<branch name>`. The repository is the one that the branch is in. In many pull requests this is a fork, and forks often have branches with the same name.
- `branchKind`: `merge queue` if the event is `merge_group` or the branch begins with `gh-readonly-queue/`, `mergify/merge-queue/` or `trunk-merge/`. `default` if it is the default branch at the time of the import and the event is not a pull request. Otherwise `other`.
- `jobs`: only there if GitHub perhaps did not show all jobs of the run (1.6).

If the default branch got a new name before the first import, its older runs are `other`. That matters where no pull request run has a required job, because there the runs of all other branches count as pull requests (2.6). Then begin the report after this change, with `--from`.

GitHub writes the path of some workflows with a branch behind it, for example `.github/workflows/ci.yml@main`. This part is left out.

Commits and branch names are never saved, so nobody can add this later: once GitHub has deleted a run, what was left out is gone.

Tests: [reduce](../src/github/reduce.test.ts), [archive](../src/archive/archive.test.ts), [names](../src/core/names.test.ts), [import](../test/import-runs.test.ts)

## Pull requests, merge queue, runners

### 2.2 The jobs of a matrix

GitHub puts the values of a matrix in round brackets behind the name of the job: `test (20, linux)`. All jobs whose names differ only in what is in brackets are one family with the name `test`. A matrix that gives its jobs names of their own, for example `name: e2e ${{ matrix.shard }}`, is not one family.

Tests: [names](../src/core/names.test.ts)

### 2.4 Cancelled after a failure

When one job of a run fails, GitHub or the workflow often cancels the others. The person has an answer then. So a required job that was cancelled at most two minutes after another job of the same run had failed does not take its push out of the count. Any other cancelled required job does.

If GitHub says `timed_out`, the job counts as failed. But by its documentation GitHub cancels a job that reaches its `timeout-minutes`. If that is a required job, its pull request, often one of the slowest, does not count.

Of a run that was repeated, GitHub only lists the last attempt. If an import had saved how an older one ended, this counts. Otherwise only its jobs can tell. It counts as cancelled if one of them was. If none of them can be missing (1.6 and the first point of rule 7) and all were skipped, the last attempt decides. If GitHub skipped that one as a whole, this one counts as skipped as a whole too: a repetition has the same commit and the same event, so its conditions nearly always give the same answer. If not, this one counts as cancelled, because a run that is cancelled before its first job begins can look like that. If GitHub shows no job of it, nobody knows how it ended (reason 4 in 2.6).

Tests: [map](../src/github/map.test.ts), [pushes](../src/core/workload/pushes.test.ts)

### 2.6 What counts as one pull request

**Its runs.** All runs with the event `pull_request` or `pull_request_target` that belong to the same push (1.10), without repeated attempts and without the merge queue. Some teams run the jobs only for the push to the branch, so runs of the same push with the event `push` belong to it as well, except on the default branch.

If no saved pull request run of a repository has a required job, also none from before the report, but one for a push to a branch has, these take the place of the pull requests completely. They also do if there is no pull request run at all. The row of a skipped job is not enough for this. Each push to another branch than the default one counts then, also one to a long-lived branch, and each tag. A team can also have changed from one event to the other. So before the first pull request run with a required job, and after the last one, such a push counts too if it ran a required job.

**Its time.** From the creation of its first run to the end of its last required job. Waiting is part of it, also the time until somebody approves the run of a fork. If somebody repeats a run, only its first attempt counts. The report says in how many of the counted pull requests somebody repeated a run with a required job.

**Its jobs.** A name under `doneWhen` without brackets stands for the whole family (2.2): `test` also means `test (1)` and `test (2)`.

- A job that failed has given its answer, so it counts like one that succeeded.
- A skipped job is done in the moment in which GitHub skips it, because it does not stop a merge. GitHub makes only one row for a skipped matrix, and one for a skipped call of another workflow: `test (${{ matrix.node }})` stands for `test (20)`, `e2e ${{ matrix.shard }}` for `e2e 1`, and `ci` for `ci / test`. `build (api)` stands for `build (api) / docker`, but not for `build (web) / docker`. Such a row stands only for jobs that its own workflow had in another run, not skipped. If any saved run of the repository had such a row and also the job itself, not skipped, the row does not stand for this job in any run.
- If a workflow does not start, for example because of a `paths` filter, or if every start of it is skipped as a whole, its jobs are not needed. GitHub can skip a whole run long after the push, for example after somebody has approved it. This moment never counts, neither for the time nor as a late start.
- A workflow can start twice for the same push, for example because somebody sets a label. The last run in which a required job ran, or still can run, takes the place of those before. Runs after it stay: what they skipped is done at that moment. The time still begins with the first one. Only starts by the same event replace each other. If a workflow runs for `push` and for `pull_request`, both are waited for. But the two can stop each other, if they share a `concurrency` group: one that was cancelled, and not because of a failure (2.4), does not matter if the other one ran a required job and was not cancelled in this way.

**It does not count** for the first of these reasons that is true. The report says how many there were. They are never counted as zero minutes.

1. It started only some of the workflows that have a required job (see below).
2. A required job had not ended, or can still come. This is also true for a run that waits for an approval, although GitHub says that it is completed.
3. A required job was cancelled (but see 2.4). In a cancelled run this is also true for a required job that has no row, and for one that GitHub skipped after the first job was stopped, or at most five minutes before, because GitHub gives a job so much time to stop. If none of its jobs was cancelled, it is true for every required job that GitHub skipped. The same is true if a required job began only after another job of its run had been stopped, and no failure was the reason for the first of these stops (2.4): a job with `if: always()` still runs then, but its result says nothing about the others.
4. A workflow ran that has a required job in other pushes, but GitHub's record has no job of this run, for example because nobody approved it for 30 days, because of a mistake in the workflow file, or because somebody repeated it after it had been cancelled without a job. The same is true if GitHub did not show its jobs, or if more than 2% of them are missing (1.6). Such a run says nothing about the names of its jobs.
5. A workflow ran without a required job that it has in other pushes, or its file did not exist at that time (see below). Mostly the job has a new name since, and without it the time would be too short.
6. None of the required jobs ran.

Reasons 2 to 4 are asked for every run by itself, also if another run of the push has a job of the same name: the pull request was done when both were. Reason 5 is only true if no run of the push has the job. If several workflows have the job elsewhere, all of them that this push started must have ended without it: none of them was skipped as a whole, was cancelled, or has no job in GitHub's record. A start that a later one has replaced is not looked at.

**Only some of the workflows.** GitHub often starts only some of them: when somebody edits the title or sets a label, when the pull request is opened some minutes after the push, or [while it has a conflict](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#pull_request). Such a push looks much faster than the pull request was. So it does not count if an earlier push of its branch, at most seven days before, ran a workflow with a required job that this push did not run, and that usually takes longer than those that it ran.

- "Usually" is the middle value of all first attempts for pull requests, and for pushes to other branches than the default one, that were not cancelled: from the creation of a run to the end of the last required job that ran. Here a workflow has a required job if any of these runs had it, also one from outside of the days of the report.
- A new commit starts all these workflows again, also those with a `paths` filter, because GitHub [compares all changes of a pull request](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#git-diff-comparisons). For the event `push` it only compares the new ones. So a workflow that ran for `push` is not missed if this push has a run for `push` too.
- A run that GitHub skipped as a whole does not count as one here. A push that ran none of these workflows has reason 6.

Some quick pull requests are left out too, although nothing was missing: if a team uses one branch for many of them, one after the other, and for a week if they were open while a slow workflow was deleted or got another file.

**Late starts.** A run can begin long after the push, for example because somebody has to approve it, or because another run has to end first. This time is in the numbers. So the report says in how many of the counted pull requests a run with a required job began late: its first job was created more than ten minutes after the push.

**Which workflow has a job.** A job can move to another file. So the pull requests and the states of the merge queue from the first to the last day of the report tell which workflows have it. Only if none of them had it, all saved ones tell it. If a job moved within this time and its old workflow still runs for pull requests, those that ran only the old one count as if they had run without the job (reason 5). Then begin the report after the move, with `--from`.

**New and deleted workflow files.** Before the file of a workflow was added, no push could run its required job, so the time of these pushes would be too short. The same is true after the file was deleted. These pushes count as if they had run without the job (reason 5). Only if none of them ran another workflow with a required job, they have reason 6. GitHub does not say when a file was added or deleted, so the saved pushes of the repository have to show it:

- **New:** run number 1 or 2 of the workflow is saved, or a run for something else, for example by a schedule, that is older than its first one for a pull request. And since it ran on a second branch for the first time, at least half of the pushes have run it. The first branch is often the one on which somebody tries the new file. If there is no second one, its first run is meant. The pushes up to the newest one are looked at. Or only those up to its last run, if more than ten pushes came after it, and there were more than ten from the first run on a second branch up to it. The beginning is the first of these pushes that ran it and from which on at least half of ten pushes ran it, itself included, or of all that are left if there are fewer.
- **Deleted:** there were more than ten pushes after its last run. From its beginning, or from the oldest push, to its last run there were more than ten too, and at least half of them ran it. Of the last twenty of these it was at least a third: with a new `paths` filter a workflow runs seldom, but its file still exists. After ten pushes or fewer nobody can tell yet, so they still count, and their time is too short if another job has taken the place of this one.

For both rules, only the pushes are looked at that ran at least one workflow with a required job. The others do not count in any case, and they say nothing about the files: when a pull request is closed or gets a label, for example, often only other workflows start. The same is true for pushes that started only some of the workflows (reason 1). But if all these files were deleted at once, no push is left that could show it. So a file also counts as deleted if the second rule is true among the first pushes of all branches, whatever they ran. Its beginning is then looked for among these too.

A workflow that runs seldom, for example because of a `paths` filter, should be neither: a push that did not run it did not need its jobs. By chance it can still look like a new or a deleted one, above all if there are few pushes. Then fewer pull requests count than could, or none, but those that count have the right time. If several workflows had the job, they are looked at together: it is enough that a push ran one of them, but the first sentence about new ones must be true for each of them.

Pull requests and the merge queue are looked at separately: a pull request needs only the jobs that other pull requests had in these workflows, also before the days of the report. So a workflow can be new for one of them although it ran for the other before. But its last run is the last one of both: if it stops running for pull requests and still runs for the merge queue, its file still exists, and pull requests do not need its jobs any more. Runs on the default branch and by a schedule are no pushes here, because nobody waits for them before a merge.

**Wrong names.** If neither a pull request nor a state of the merge queue has a job with a name under `doneWhen`, or if more than half of the ten newest ones ran without it (reason 5), the report shows no minutes for this repository. The ten newest ones are those of both together that had this job or should have had it. Nothing after the last day that counts is looked at. The row of a skipped matrix only proves the name of its family: `release (${{ matrix.target }})` proves `release`, but not `release (a)`. Without any pull request or state of the merge queue no name is wrong. Without this rule a typing mistake or an old name would make pull requests look faster than they are.

Tests: [pushes](../src/core/workload/pushes.test.ts), [names](../src/core/names.test.ts), [map](../src/github/map.test.ts), [facts](../src/core/evidence/facts.test.ts)

### 2.7 Merge queue

All runs that test the same state of the queue are one. For them the same rules hold as for a pull request, except reason 1, which is never used here. They have a table of their own, and the report says below it how many of them do not count. What a workflow does for pull requests and for the queue is looked at separately, except for its last run (2.6): a job that only the queue has is not needed in a pull request. But a wrong name takes the numbers of both.

Tests: [pushes](../src/core/workload/pushes.test.ts), [facts](../src/core/evidence/facts.test.ts)

### 2.8 The pool of a job

- A job fits a pool if the pool has every label that the job asks for. A pool with `group` takes the jobs that ran in this runner group. Jobs on GitHub's standard runners (1.4) are in the row "GitHub standard".
- If a job fits several pools, the name of its runner decides, as far as `runnerNames` tells. A name that fits no pattern belongs to a pool that has no patterns.
- If more than one pool is still possible for a job, nobody can say how busy each of them was. They become one row of the report, with a `+` between their names. Only jobs that waited or ran between the first and the last day of the report matter for this.
- A job that never got a runner belongs where the job before it with the same name in the same workflow, and with the same labels, ran, or else the first one after it. The jobs are in the order in which their runs were created. If there is none, a job of another name with the same labels, also one of another repository, tells it in the same way. If there is none either, it belongs to the first pool that has its labels. For such a job GitHub does not name the runner group.
- Jobs that fit no pool are in the row "other runners", and so are those of which GitHub does not say where they ran (1.3, 1.4). The text below the table names the labels that fit no pool, and the pools to which no job belongs.

Tests: [pools](../src/core/workload/pools.test.ts), [facts](../src/core/evidence/facts.test.ts)

## The numbers of the report

### 6.1 Days with few pull requests

Every working day gets a value: 9 of 10 of its pull requests were done within this time. Of ten pull requests that would be the second slowest one, which says little about a day. So days with fewer than 30 counted pull requests are put together with the following ones until there are 30. What is left over at the end goes to the last group.

`report --all` still shows every single day, also those that were put together.

Tests: [days](../src/core/evidence/days.test.ts), [facts](../src/core/evidence/facts.test.ts)

### 6.2 Which days count

The report shows the newest 20 working days that are complete (rule 7), or those between `--from` and `--to`. With `--to` alone the newest 20 days up to it count, with `--from` alone all days since. The report looks at all days from the oldest saved run to yesterday. Days before the oldest saved run never count, whatever `--from` says.

- A day with fewer than a third of the usual number of pull requests does not count. Mostly it is a holiday. Without `--from` the next older day takes its place. Then the days of the report are looked at again, until no such day is left.
- The usual number is the middle number of pull requests of the days of the report or, if that is higher, of the newest 40 complete working days: in a company that is closed for two weeks, half of 20 days are holidays. The first of the two is calculated again whenever older days have taken the place of holidays. The second is calculated once, with all holidays in it. Pull requests that do not count (2.6) are in this number too. If it is below 3, no day is left out. If only such days are left, for example because of `--from` and `--to`, all of them count.
- If a pool has `servers` with a `from` in the first line, only later days count, for all pools: before that the runners were others.
- The report names the working days since the first one that do not count. If it finds fewer than 20, it also names those before.
- Saturdays and Sundays never count. But if a team works on them too, the report names them below its title, with the number of their pull requests. Saturdays and Sundays are judged separately, by the complete ones between the first and the last day of the report: their middle number of pull requests must be at least a third of that of the days of the report, and that one at least 3.

Tests: [days](../src/core/evidence/days.test.ts), [facts](../src/core/evidence/facts.test.ts)

### 6.3 A bad day

One terrible day, for example after an outage, says little about all others. "A bad day" is therefore the worst value of all days, or groups of days (6.1), after the very worst ones are left out:

| Values                                      | Left out |
| ------------------------------------------- | -------- |
| fewer than 5, or fewer than 20 working days | none     |
| 5 to 28                                     | one      |
| 29 to 38                                    | two      |
| for every 10 more                           | one more |

So with few days it is the worst day itself. A group can also have single days that were worse. The report says below the table which of the days or groups it is.

"Usual" is the middle time of all pull requests that count, without grouping by day.

Tests: [days](../src/core/evidence/days.test.ts), [facts](../src/core/evidence/facts.test.ts)

### 6.7 Runners, waits and jobs

- **Which day.** A pull request belongs to the day on which its first run was created, a job to the day on which it became ready. A job that never could start belongs to the day on which its attempt began. For rule 7 this is also true for a job that has not ended.
- **Which jobs.** Those of the working days that count. `report --all` says how many there were on weekends and other days between the first and the last of them.
- **Minutes:** the run time of all jobs together, from their start to their end. A bill has more, because GitHub [rounds every job up](https://docs.github.com/en/billing/reference/actions-runner-pricing) to a full minute.
- **At once:** the highest number of jobs of a pool that ran at the same moment. A job that ends in the moment in which another one starts has already left.
- **Wait:** from the moment in which a job was ready until it got a runner, or until it was cancelled. GitHub does not say why a job waited. Perhaps no runner was free, but it can also have waited for an approval, for a timer, for another run of the same `concurrency` group, or because of `max-parallel`. These times are in the numbers. Only waits of more than 25 hours are left out: GitHub itself ends a job that has waited 24 hours for a runner, so they had another reason.
- **Jobs that never got a runner,** because they were cancelled or failed while they waited, are not in the two columns with waits. A job that was cancelled after four minutes does not say how long it would have waited. With such jobs the usual wait would look shorter the more runners are missing. The report says how many there were. Their waits are in "Minutes waited" and in "Jobs waiting at once".
- **Jobs waiting at once:** how many jobs of a pool waited in an hour of the day, on the average of the whole hour and of all working days.
- **Jobs with most minutes:** the jobs of a matrix are one row, under the name of their family (2.2). A job that ran in several pools has a row for each of them.
- **Jobs that have not ended** have no minutes and no wait, and are not in "At once".

Tests: [facts](../src/core/evidence/facts.test.ts), [waiting](../src/core/evidence/waiting.test.ts), [runners](../src/core/workload/runners.test.ts)

### 7 Checks of the data

**The history is complete.** A day does not count, and is named with the first of these reasons that is true, if

- jobs can have run on it that GitHub did not show (the first two lines of the table in 1.6). These are all days from the creation of the run to its end. If an import had saved the attempt directly before after its end and with its jobs, they begin with the start of the last attempt. If only an older one was saved so, they begin with the end of that one. An attempt without jobs (`0` in 1.6) counts as saved so if it is the first one, or if the one before it was saved so: if its list was empty, it says nothing about earlier attempts. An attempt that still ran or waited for an approval when it was saved had not ended. GitHub writes the end of an attempt into `updated_at`. If the last attempt was not completed when it was saved, 35 days from its start are taken, because GitHub ends it then. A run that waits for an approval is completed for GitHub, and a run that was deleted before its jobs could be read cannot go on. So for these two the time of the last change is taken. About 90 days after the end GitHub changes `updated_at` once more. A time that is more than 35 days after the start is therefore not the end, and then the day of the start is the last one that is left out;
- no import has read the whole day in every repository. Days after the last import are of this kind, and those of a month of which a file is damaged;
- the history of a repository begins with this day or later, although there were earlier runs (see below);
- GitHub had already deleted runs of the day. GitHub counts the runs of every workflow, so a number that is missing is a run that is gone. Runs that GitHub counts but does not show (1.7) leave the same gaps, and the report cannot tell them apart. A day is incomplete if more than 2% of the numbers of a workflow are missing, and more than one, or if the same is true for all workflows of the repository together. If a gap stretches over several days, each of them could have lost all of these runs, and is judged that way. If a gap misses fewer runs than one for every second working day, which is one for every 2.8 days of its length, only the longest silence of the whole repository within it is looked at, in place of the gap. If no import has read a part of a gap, the missing runs are probably in that part, and the days at the ends of the gap stay complete. But a part that was read and has a whole working day without a run of this workflow is judged like a gap of its own;
- a job had not ended when it was read. This is true for the day on which the job became ready, and for the day of its run. Jobs that wait for an approval or for another run do not matter;
- it has few pull requests (6.2).

**Where the history of a repository begins.** GitHub deletes the oldest runs first, and no gap shows that. But if the first saved number of a workflow is 3 or higher, there were earlier runs. Then the day of its first saved run and all days before it do not count. Three things limit this rule:

- **Workflows that run seldom** prove little. A workflow runs often if it has at least one run for every second working day, and at least five, from its first saved one to the last moment that an import has read. Runs of one push (1.10) count once, here and for a whole repository, because one push can start several workflows. If one of these has earlier runs, the history begins with the oldest saved run of all of them, because from there on nothing is missing any more. If only the others have earlier runs, they are taken together, as if they were one workflow.
- **Repositories with few runs.** Nobody can tell whether GitHub deleted the earlier runs or whether nobody worked there. So they take no days away. But if the day on which its history begins counts, or a day before it, the report names the repository as unsure. Few are fewer than five, or fewer than one run for every second working day since the first day of the whole saved history, also that of other repositories, or in the last 64 working days if that is shorter, or since its own beginning if that is older. Runs from before its own beginning do not count, for example those of a weekly schedule, and neither do runs that GitHub skipped as a whole in every attempt, for example after a comment. 64 working days are 90 days: GitHub keeps runs for so long if nobody chose another time. The same is true if the workflows with earlier runs run seldom even together, again without skipped runs.
- **Days that were read soon** are not left out by this rule. Every moment of them was read at most four days after it, by one import or by several, so GitHub had no time to delete their runs. A Friday that was read on Monday is such a day. The time before the first import of a repository is not, because GitHub can have kept its runs for a single day.

If no import has read anything of a repository in `runnerlab.yml`, none of the numbers contains its jobs. The report then names it, and this check fails. If an import had read only a part of it, all other days do not count. Incomplete days of a weekend are left out of the table "Weekends" without being named.

A day with one missing run is still complete, so many such days can miss a lot together. Therefore all working days that count are looked at once more, with all repositories together: if more than one and more than 2% of their run numbers are missing, the check fails and says how many. The days still count. A gap counts once with all its runs, also if it stretches over several days.

**There are enough days.** Ten. Fewer do not stop this report, but later versions need them for advice.

**The required jobs are known.** `doneWhen` is there, none of its names is wrong (2.6), and at least 10 pull requests count. Checked for every repository by itself. If there was no pull request and no state of the merge queue in these days, nothing is missing. So the check has passed, also without `doneWhen`, unless older pull requests show that a name is wrong. The report says that there was none, and the jobs of this repository are in all other numbers. If there were only states of the merge queue, `doneWhen` is needed, but not the 10 pull requests.

A repetition is found in the list of the day on which its run was created, and so is a run that was approved on a later day. If no import has read this day since, because of `--from` or because an import was stopped, or if GitHub has deleted the run by then, the jobs that ran on the later day are missing, and nothing shows it. Nothing shows either that a workflow is missing of which GitHub had deleted every run before an import saw one.

After an import the same missing numbers tell whether runs were deleted on GitHub before it could save them. Then the import ends with [exit code 3](report.md#exit-codes). Only gaps in a time that no import had read before are news. Gaps in the time before the first import never are, because GitHub had deleted runs of that time anyway. So if the first import was stopped and the next one comes weeks later, no message says what GitHub deleted in between. The report still leaves out these days. Runs that GitHub counts but does not show (1.7) are not deleted.

Tests: [days](../src/core/evidence/days.test.ts), [facts](../src/core/evidence/facts.test.ts), [gaps](../src/core/workload/gaps.test.ts)

The recorded facts are calculated a second time in [facts-twice.test.ts](../src/core/evidence/facts-twice.test.ts) for 200 invented companies, by a slow program that shares no code with the first. It does not begin with GitHub's rows, but with what happened in the company.

## The first settings

### 5.6 What the first import writes

The first import writes `runnerlab.yml` from what the record shows, without the repositories in which nothing ran:

- one pool named `own` with all labels of the jobs that ran on your runners or those of a vendor (1.4). Runners with another operating system or processor cannot take these jobs, so they get a pool of their own. If the jobs of a pool asked for several sets of labels, each set is a comment with its number of jobs and of runner names;
- under `doneWhen` the checks that the rulesets of the repository demand, if they are names of its jobs. The older branch protection rules are not read. Checks that are no jobs, for example those of another service, are named in a comment;
- below the pools an entry for every other set of labels that jobs asked for, for example for GitHub's larger runners. It is a comment and counts once you delete the first `#` of its line. There is none where it would not help: for GitHub's standard runners, for jobs without labels, and for those of which GitHub does not say where they ran.

What is only a guess is a comment as well, and counts once you delete the `#`: `doneWhen` (jobs that ran in at least 90% of the newest 100 pushes), `runnerNames` (names that differ only in their last part, on 2 to 50 servers), `selfHostedOnly` (jobs with `deploy`, `release` or `publish` in their name). The number of servers and slots is never guessed.

Some pushes say nothing about `doneWhen`:

- Those that started only some of the workflows (2.6, but here all jobs matter, not only the required ones). The newest 100 are taken from the others. If no pull request is left, for example because they only get a label while the tests run for `push`, the pushes to the branches are taken.
- Of these 100, those that ran only workflows that are in fewer than half of the first pushes of the branches. Runs that start later, for example when a pull request is closed, are a push of their own (1.10).
- Of the remaining ones, those in which a job failed, was cancelled or had not ended, or a run has no job. If there would be fewer than ten without them, they count too.

Behind the guess for `doneWhen` stand the other jobs that ran in these 100 pushes, at most ten, those of most pushes first. A required job can be among them, for example one with a `paths` filter. The question that `report` asks at a terminal names them too.

Tests: [first](../src/settings/first.test.ts), [guess](../src/core/workload/guess.test.ts), [runners](../src/core/workload/runners.test.ts)

## Thresholds

All of them are in [thresholds.ts](../src/core/thresholds.ts), and this table is made from that file.

<!-- generated: thresholds -->

| Rule                   | Threshold          | Value         | Meaning                                                                                                                                                                   |
| ---------------------- | ------------------ | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1.4                    | `GITHUB_RUNNER_ID` | 1,000,000,000 | GitHub's own machines have runner ids from here on.                                                                                                                       |
| 1.6, 1.7               | `HIDDEN_PERCENT`   | 2             | so many percent of the jobs of a run, or of the runs of a list, may be missing if GitHub counts more than it shows.                                                       |
| 1.7                    | `LIST_END`         | 1,000         | a filtered list of runs ends after so many rows, without an error.                                                                                                        |
| 1.7                    | `HIDDEN_RUNS`      | 10            | if more runs of a list than this are missing, and too many percent, the import ends with exit code 1.                                                                     |
| 1.10                   | `PUSH_TIME`        | 120,000       | the runs of one commit within this time, in ms, belong to one push.                                                                                                       |
| 1.10                   | `READ_BEFORE`      | 3,600,000     | an import reads so much more than it writes, in ms, so that pushes do not depend on where it begins.                                                                      |
| 2.4                    | `AFTER_FAILURE`    | 120,000       | a job cancelled within this time, in ms, after a failure in its run was cancelled because of it.                                                                          |
| 2.6                    | `TIME_TO_STOP`     | 300,000       | GitHub gives the jobs of a cancelled run so much time to stop, in ms.                                                                                                     |
| 2.6                    | `BRANCH_TIME`      | 604,800,000   | so long, in ms, the workflows that a branch ran tell which ones a push should have started.                                                                               |
| 2.6                    | `LATE_START`       | 600,000       | a run began late if its first job was created so much later than the push, in ms.                                                                                         |
| 2.6                    | `FIRST_NUMBER`     | 2             | a workflow can only be new if one of its first so many runs is saved.                                                                                                     |
| 2.6                    | `SOME_PUSHES`      | 10            | the first so many pushes tell when a workflow file was added. More are needed to tell that it was deleted.                                                                |
| 2.6                    | `NEWEST_PUSHES`    | 10            | a name in doneWhen is unknown if more than half of so many newest pushes should have had it, but did not.                                                                 |
| 5.6                    | `GUESS_PUSHES`     | 100           | only so many of the newest pushes are looked at for the guess of doneWhen, because jobs get new names.                                                                    |
| 5.6                    | `GUESS_PERCENT`    | 90            | jobs that ran in at least so many percent of these pushes are guessed to be required.                                                                                     |
| 5.6                    | `MOST_SERVERS`     | 50            | runner names that differ only in their last part are guessed to be on one server, for at most so many servers.                                                            |
| 6.1                    | `DAY_PERCENT`      | 90            | the value of a day is this percent value of the times of its pushes.                                                                                                      |
| 6.1                    | `DAY_PUSHES`       | 30            | days with fewer pushes are put together with the next ones.                                                                                                               |
| 6.2                    | `PERIOD_DAYS`      | 20            | working days in a period.                                                                                                                                                 |
| 6.2                    | `USUAL_DAYS`       | 40            | so many complete working days say how many pushes are usual, because a company can be closed for weeks.                                                                   |
| 6.2                    | `LOW_DAY`          | 3             | a day with fewer than the usual number of pushes ÷ this does not count. Weekends with so many are named.                                                                  |
| 6.2                    | `LOW_DAY_FROM`     | 3             | below this usual number of pushes no day is left out, and no weekend is named.                                                                                            |
| 6.3                    | `ALL_COUNT_VALUES` | 5             | with fewer values, or fewer working days than a period has, none is left out.                                                                                             |
| 6.3                    | `TWO_LEFT_OUT`     | 29            | from so many values on two are left out.                                                                                                                                  |
| 6.3                    | `ONE_MORE_VALUES`  | 10            | for so many further values one more is left out.                                                                                                                          |
| 6.7                    | `LONGEST_WAIT`     | 90,000,000    | a longer time than this, in ms, was no wait for a runner. GitHub ends a job that has waited 24 hours for one.                                                             |
| 7, history complete    | `MISSING_PERCENT`  | 2             | so many percent of the run numbers of a workflow on a day, or of all in the report, may be missing.                                                                       |
| 7, history complete    | `QUIET_RUNS`       | 0.5           | a workflow or repository with fewer pushes per working day than this is quiet. A gap with fewer missing runs is short.                                                    |
| 7, history complete    | `QUIET_DAYS`       | 10            | whether something is quiet is judged over at least so many working days.                                                                                                  |
| 7, history complete    | `KEPT_DAYS`        | 64            | whether nobody worked in a repository before its first saved run is judged over at most so many working days: GitHub keeps runs for 90 days if nobody chose another time. |
| 7, history complete    | `IN_TIME`          | 345,600,000   | runs that an import read at most so much later, in ms, had not been deleted before.                                                                                       |
| 7, enough days         | `ENOUGH_DAYS`      | 10            | so many complete working days are needed for later advice.                                                                                                                |
| 7, required jobs known | `ENOUGH_PUSHES`    | 10            | so many pull requests of a repository must count.                                                                                                                         |

<!-- /generated -->

## When the numbers change

`report --json` has a field `calculation`. It rises when the same history gives other numbers than before, and [CHANGELOG.md](../CHANGELOG.md) says why. If you compare two reports, compare this field first. So that it is not forgotten, [same-history.test.ts](../src/core/evidence/same-history.test.ts) fails if the result of an invented history changes. That history does not have every case.
