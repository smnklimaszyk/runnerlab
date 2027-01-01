# runnerlab.yml

GitHub's record does not say which jobs must be green before merging, and which runners you have. `runnerlab.yml` says it. The first import writes the file into the current folder, with everything that the record shows and with guesses as comments. `runnerlab report` reads it from the current folder.

Do not commit it to a public repository: it names your repositories and runners, and later versions keep prices in it.

## An example

```yaml
version: 1
timeZone: Europe/Berlin
repositories:
  - name: acme/shop
    doneWhen: [lint, test]
  - name: acme/api
    doneWhen: [test]
pools:
  - name: own
    labels: [linux, self-hosted]
```

For many teams this is the whole file. If `doneWhen` is missing, `report` asks for it in a terminal and writes your answer into the file. Your own comments and everything else stay as they are.

If something in the file is wrong, `report` stops and names the line and what to write instead. An import saves the history all the same; only with `--from` or `--to` it stops too, because it needs your time zone then. An empty key counts as missing.

## All keys

<!-- generated: settings -->

| Key                              | Value                  | Meaning                                                                                                                                                                                                                                                |
| -------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `version` (needed)               | `1`                    | The version of this format.                                                                                                                                                                                                                            |
| `timeZone`                       | text                   | The time zone of the days and hours in the report, for example `Europe/Berlin`. Without it: UTC.                                                                                                                                                       |
| `repositories`                   | list                   | The repositories of the report.                                                                                                                                                                                                                        |
| `repositories.name` (needed)     | text                   | `owner/name`, as GitHub calls it today. An older name works if an import has saved the repository under it.                                                                                                                                            |
| `repositories.doneWhen`          | list of texts          | The jobs that must be green before merging, by the names that they have today. The time of a pull request ends with the last of them. `test` also stands for `test (1)` and `test (2)`. Without this key the report has no minutes for the repository. |
| `pools`                          | list                   | Your runners, one entry for every kind. GitHub's standard runners need none, its larger ones do.                                                                                                                                                       |
| `pools.name` (needed)            | text                   | What the report calls these runners.                                                                                                                                                                                                                   |
| `pools.labels`                   | list of texts          | All labels of these runners. A job belongs to the pool if every label that it asks for is here.                                                                                                                                                        |
| `pools.group`                    | text                   | Instead of `labels`: the runner group of these runners.                                                                                                                                                                                                |
| `pools.slots`                    | list                   | Instead of `labels`, if the servers have slots of several sizes: one line for every size.                                                                                                                                                              |
| `pools.slots.perServer` (needed) | number                 | How many slots of this size one server has. For a later version: this one does not use it.                                                                                                                                                             |
| `pools.slots.labels` (needed)    | list of texts          | All labels of the runners of this size.                                                                                                                                                                                                                |
| `pools.servers`                  | list                   | One line for every change of the number of servers, the oldest first.                                                                                                                                                                                  |
| `pools.servers.from`             | day, like `2026-06-01` | The first day with this number of servers. Without it: since before the history began. The report leaves out all days up to the `from` of the first line, because the runners were others then.                                                        |
| `pools.servers.count` (needed)   | whole number           | The number of servers. For a later version: this one does not use it.                                                                                                                                                                                  |
| `pools.selfHostedOnly`           | list of texts          | Jobs that must stay on your own servers. For a later version: this one does not use it. It does not notice a wrong name either.                                                                                                                        |
| `pools.runnerNames`              | map                    | The names of the runners on every server; `*` stands for any characters. Needed if a job fits several pools: only the name of its runner then tells in which of them it ran.                                                                           |

<!-- /generated -->

These keys are for later versions, which calculate how many servers you need. They are accepted and checked, but nothing uses them yet, so there is no need to enter them now. The [design](superpowers/specs/2026-12-26-runner-lab-design.md) says what they mean.

<!-- generated: settings for later -->

`repositories.target`, `pools.kind`, `pools.slots.memoryGb`, `pools.sharedWithOthers`, `pools.threads`, `pools.memoryGb`, `pools.slotsPerServer`, `pools.maximum`, `pools.minIdle`, `pools.startupTime`, `pools.idleTimeout`, `pools.upkeepPerMonth`, `pools.price`, `compare`, `hosted`, `priority`, `upkeepPerMonth`, `migrationCost`, `currency`

<!-- /generated -->

## Which jobs are required

`doneWhen` has the names of the jobs as the pull request shows them, for example `test (20)` or `ci / build`. A name without brackets stands for all jobs that differ only in what is in brackets: `test` means `test (20)` and `test (22)`, and it stays right when the matrix changes. If the jobs of a matrix have names of their own, for example `name: e2e ${{ matrix.shard }}`, enter each of them. Put a name with a comma, a colon or a `#` in quotes: `["test (20, linux)", "Test: unit"]`.

If you have a merge queue, enter the jobs that only it runs too. The times of pull requests do not wait for them ([rule 2.7](calculation.md#27-merge-queue)).

If your tests run for the event `push`, and only small checks for `pull_request`, leave the small checks out of `doneWhen`. Otherwise a pull request that is opened some minutes after its push has only the small checks, and does not count.

**If a job gets a new name, change it here too.** The same is true if another job takes its place, also in a new workflow file. Pull requests from before the change do not have a job of the new name, so they are not counted any more. As soon as five pull requests have the new name, the report has minutes again and says how many older ones do not count.

There is one exception. If a new workflow runs in fewer than half of the pull requests, for example because of a `paths` filter, nobody can tell from the record that its file is new ([rule 2.6](calculation.md#26-what-counts-as-one-pull-request)). Then older pull requests can count without its job, and their times are too short. So use `--from` with the day after the change.

## Which jobs belong to a pool

A job belongs to a pool if the pool has **every** label that the job asks for in `runs-on`. So enter all labels of the runners, not only those that a job names.

**GitHub's larger runners need an entry too,** one for every size, because they cannot replace each other. Mostly the name of such a runner is also its label. Without an entry the report calls all of them "other runners". GitHub's standard runners, for example `ubuntu-latest`, need none.

```yaml
version: 1
repositories:
  - name: acme/shop
    doneWhen: [test]
pools:
  - name: 8 cores
    labels: [ubuntu-latest-8-cores]
  - name: 16 cores
    labels: [ubuntu-latest-16-cores]
```

The first `runnerlab.yml` has such entries ready, below `pools`: a comment for every set of labels that belongs to no pool yet, with the number of its jobs. Delete the first `#` of the line, and it counts.

A runner group instead of labels:

```yaml
version: 1
repositories:
  - name: acme/shop
    doneWhen: [test]
pools:
  - name: linux
    group: Linux servers
```

Servers with slots of two sizes:

```yaml
version: 1
repositories:
  - name: acme/shop
    doneWhen: [test]
pools:
  - name: own
    slots:
      - perServer: 5
        labels: [linux, self-hosted, big]
      - perServer: 7
        labels: [linux, self-hosted]
```

The report shows the slots of all sizes as one row, so a long wait for the few big ones does not show there. Look at the column "Minutes waited" of the jobs that need them.

Two pools with the same labels: only the names of the runners tell where a job ran. Without `runnerNames` the report shows both pools as one row, with a `+` between their names.

A pool is a set of runners, not of jobs. If your deployments run on the same servers as your tests, both belong to one pool.

```yaml
version: 1
repositories:
  - name: acme/shop
    doneWhen: [test]
pools:
  - name: rented servers
    labels: [linux, self-hosted]
    runnerNames:
      ci-1: ['ci-1-*']
      ci-2: ['ci-2-*']
  - name: office
    labels: [linux, self-hosted]
    runnerNames:
      mini: ['mini-*']
```

## When your runners began

Did your runners begin on some day of the saved history, for example when you moved from GitHub's runners to servers of your own? Days before that say nothing about the runners of today. Enter the day as the `from` of the first line under `servers`, and only the days after it count. Later changes of the number get a line of their own and take no days away:

```yaml
version: 1
repositories:
  - name: acme/shop
    doneWhen: [test]
pools:
  - name: own
    labels: [linux, self-hosted]
    servers:
      - from: 2026-10-05
        count: 3
      - from: 2026-11-16
        count: 4
```

Without `servers`, or without a `from` in its first line, all days count.

This is true for the whole report: with a new pool that begins on 16 November, no earlier day counts, for the other pools neither. If you want to see the earlier days all the same, leave out this `from`.
