# Architecture

Runner Lab is a command line tool with two commands. `import` copies the history from GitHub into files. `report` calculates from these files alone.

```
import                                          report

GitHub ──GET──▶ github/client                   archive ──▶ github/map ─────┐
                      │                                                     ▼
                      ▼                         runnerlab.yml ─▶ settings ─▶ core/evidence ─▶ core/workload
                github/reduce                                               │
                      │                                                     ▼
                      ▼                                              result (versioned) ──▶ --json
                   archive                                                  │
                                                                            ▼
                                                                     core/answer ─▶ core/view ─▶ terminal
```

- **The only state** is the archive and `runnerlab.yml`. Everything else is calculated again every time.
- **The calculation is a pure function.** `core/` knows no files, no network, no clock, no time zone and no chance. The same input gives the same result on every computer.
- **The result has versions.** `format` rises when a field goes away or changes its meaning, `calculation` when the same history gives other numbers.

Later versions add the calculation of other setups, prices and a page for the browser. The [design](superpowers/specs/2026-12-26-runner-lab-design.md) has the whole picture. It stays as it was approved; for what exists, this page counts.

## Folders

| Folder in `src/`     | Job                                                                                                                                                              | May import                            |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| `core/contract.ts`   | the types that everything shares: rows of the archive, history, settings, result                                                                                 | nothing                               |
| `core/thresholds.ts` | every threshold, with the number of its rule                                                                                                                     | nothing                               |
| `core/names.ts`      | what a name is: without invisible characters, its family without brackets, which names mean the same job (rules 1.10, 2.2, 2.6)                                  | nothing                               |
| `core/workload`      | from records to pushes, pools, runners and gaps in the history (rules 2, 5.6 and part of 7)                                                                      | contract, thresholds, names           |
| `core/evidence`      | the result: values of the days, period, waits, checks (rules 6 and 7)                                                                                            | contract, thresholds, names, workload |
| `core/answer`        | every sentence and every formatted number of the report                                                                                                          | contract, thresholds                  |
| `core/view`          | the text for the terminal                                                                                                                                        | contract, answer                      |
| `github`             | `client` is the only code that uses the network, `lists` asks for runs and jobs, `reduce` decides what is saved, `map` turns saved rows into a history (rules 1) | contract, thresholds, names           |
| `archive`            | reads, writes and merges files, without knowing what they mean                                                                                                   | contract                              |
| `settings`           | `runnerlab.yml`: its form, its messages, the first file, answers written into it                                                                                 | contract, names                       |
| `cli`                | the commands, and all that depends on the outside: arguments, clock, time zone, environment, terminal, exit codes                                                | everything                            |

Nobody has to remember this table:

- [oxlint.config.ts](../oxlint.config.ts) forbids every other import. A new folder may import nothing until it has a row there. Only `cli/runnerlab.ts` may touch the network functions of Node and start another program (`gh`), and gives them to the others.
- In `core/` it also forbids packages, `Date`, `Intl`, `Math.random`, text functions that depend on a language, and functions of `Math` that differ between computers.
- [boundaries.test.ts](../test/boundaries.test.ts) proves with wrong files that lint really finds all this.
- `core/` is compiled a second time without the types of Node and the browser (`src/core/tsconfig.json`).

Apart from files, everything from outside comes into the program through one object, [`World`](../src/cli/world.ts): `fetch`, clock, environment, folders, terminal. So a test runs a whole command, with an invented GitHub and an invented time. Only `cli/runnerlab.ts` builds the real one.

## An import

1. It looks into the archive for the time that earlier imports have read. Days that were read more than 32 days after they ended are final. All others are listed again, because people can repeat a run for 30 days. A day with a run that had not ended is listed for 65 days. Rules 1.6 and 1.7 say how long a day is listed if GitHub did not show everything.
2. It lists the runs and compares them with the archive. What is new, has changed since, or came without all of its jobs is fetched, one request per run. A run that GitHub skipped as a whole has no job that ran, so it needs none, unless it was repeated. If numbers are still missing in a time that no import had read before, and GitHub does not hide runs there, these runs were deleted on GitHub before this import could save them.
3. It goes day by day: first the newest 35 days, so that a report is possible soon, then the oldest ones, because GitHub deletes those next. The first import writes `runnerlab.yml` in between.
4. It writes every 200 runs, or every minute. A run and all its jobs are in the same file. The note that a day was read completely is written with its last runs.

So an import can end at any moment. The next one lists the runs again and goes on with those that are missing. [kill.test.ts](../test/kill.test.ts) kills imports at 200 random moments and compares the archive with an undisturbed one.

**What GitHub does not show** does not stop the rest:

| GitHub does not show                  | What the import does                                                                                                                                                    |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| the jobs of a run, or not all of them | It saves the run with a mark (rule 1.6) and asks again next time. If there was no answer, or if more than 2% of the jobs are missing, its days do not count until then. |
| a few runs of a list                  | It notes their number, and a later import lists this time once more (rule 1.7).                                                                                         |
| many runs of a list                   | It saves the others and does not note the time as read.                                                                                                                 |
| the jobs of twelve runs in a row      | It saves the rest of this day with the same mark, so that the next import gets further, and leaves out the repository.                                                  |
| a repository                          | It leaves it out and goes on with the next one.                                                                                                                         |

Then it ends with exit code 1, except after a few missing runs, or if an earlier import has already asked in vain for the jobs of the same attempt of a run: whoever is woken up every day for something that GitHub has lost does not listen any more. If GitHub stops answering, the import ends after one to nine minutes, a first import up to a minute later for every repository. If GitHub only does not show its lists of runs, the import tries for about a minute with every repository. If it only does not show jobs, it tries for up to 14 minutes with every repository. All this takes about six times as long if GitHub does not refuse at once, but lets every request wait until its time limit of 40 seconds.

**The clock** is that of GitHub, which every answer has. That of the computer can be wrong, and the notes about what was read depend on it.

One request at a time, as GitHub asks. A fifth of the hourly limit, at most 1,000 requests, is left for other tools. After a fault it tries again six times, later and later, which takes a minute. If GitHub answers for other runs, the import waits so long for three runs only. For every further one it asks four times within seconds, and only once if an earlier import has already asked in vain. Otherwise one such run every day would cost hours. A list comes in pages of 100 rows. If GitHub does not answer after the second try, the import asks for 10 rows a page, because GitHub ends every request that takes it more than ten seconds.

## The archive

```
v1/github/github.com/<id of the repository>/<month in UTC>/<name>.jsonl.gz
```

- One file is compressed text with one JSON row per line: `{"run":…}`, `{"job":…}` or `{"read":…}`. The last line has the number of rows and the version of the program that wrote them. So a later version can recognise what an earlier one has written wrongly.
- A file gets its name only when it is complete. The name is the beginning of the SHA-256 of its content. So a file is whole or not there, it is never changed, and two files with the same name are the same.
- A file that does not fit its name is damaged. It is reported and not used. When an import has read the runs of its month again, it adds `.damaged` to the name.
- The line `read` notes which time was read. Its number `hidden` (rule 1.7) is that of the whole list, and a list can have several days. So the same missing runs can stand in several lines, and nobody may add them up.
- The same run can be in several files, because it was read more than once. Reading takes the best row: one with an end before one without, then the higher attempt, then the later time of GitHub, then the one with more in it. A run that waits for an approval has no end, although GitHub calls it completed. For runs the rows of all attempts are kept, for each attempt the best one. If GitHub's time is the same there, a row that came with all jobs is better (rule 1.6). Of all rows of a run the smallest `push` counts (rule 1.10). The order and the dates of the files play no part.
- Two archives are merged by copying one into the other.
- `v1` changes only if what is saved changes. A program that finds a newer folder asks for an update and changes nothing.

A report reads one month after another. With 500,000 jobs (16 MB of files) it takes about 5 seconds and up to 1.5 GB of memory.

## Words of the code

Types and functions use GitHub's words for GitHub's things (`run`, `job`, `attempt`) and the words of [calculation.md](calculation.md#words) for ours. Names from outside are keys only of a `Map`, never of an object: a job can be called `constructor`.

## Tests

| Where           | What                                                                                                                                                     |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| beside the code | one folder at a time. Tests of a rule carry its number, and [docs.test.ts](../test/docs.test.ts) checks that [calculation.md](calculation.md) links them |
| `test/github`   | an invented company and an invented GitHub that answers like the real one, with its limits and habits                                                    |
| `test`          | whole commands, the packed program, and the rules of this page                                                                                           |

The history of an invented company is known completely. So the tests compare the archive and the report with the truth, not with an earlier output. Only [same-history.test.ts](../src/core/evidence/same-history.test.ts) compares with an earlier one, because it has to notice that numbers have changed.
