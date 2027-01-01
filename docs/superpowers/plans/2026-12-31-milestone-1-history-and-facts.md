# History and facts (version 0.1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `runnerlab import` saves the run history of GitHub repositories before GitHub deletes it, and `runnerlab report` shows recorded facts from it, in the terminal and as `--json`.

**Architecture:** A read-only client lists runs and fetches their jobs, `github/reduce` keeps the allowed fields, and `archive/` stores them in small files that are complete or not there. `github/map` turns the rows into records; `core/` calculates facts from records, settings and a calendar, without clock, network or files; `core/answer` makes words, `core/view` makes text. `cli/` alone knows the sequence, the clock, the environment and time zones.

**Tech Stack:** TypeScript 7.1 (strict, only syntax that Node can strip), Node 24 or newer, `yaml` 2.9 and `zod` 4.6 bundled by esbuild, Vitest 5, fast-check 5, Oxlint with type-aware rules, Prettier, pnpm 12.

**Spec:** `docs/superpowers/specs/2026-12-26-runner-lab-design.md` (sections 5 to 8, 12 to 15; milestone 1 in section 15) and `docs/superpowers/specs/2026-12-26-runner-lab-rules.md` (chapters 0 and 1, rules 2.4, 2.6 to 2.8, 5.6, 6.1 to 6.3, 6.7, three tests of chapter 7). "Rule 6.2" means the second file.

**Approval:** the owner approved the design on 31 December 2026 and asked for this plan to be built without another approval in between. Nothing is committed, pushed or published before their word, so the usual commit steps are missing here.

## Global Constraints

- Node `>=24`. No runtime dependencies and no install script in the npm package; `yaml` and `zod` are bundled and listed with their licences.
- New versions of packages enter the lock file after 7 days at the earliest (`minimumReleaseAge: 10080`).
- Only GET, only `https://api.github.com`, header `X-GitHub-Api-Version: 2026-03-10`. A redirect is followed only if scheme, host and port stay the same.
- Only `import` uses a token: `GH_TOKEN`, then `GITHUB_TOKEN`. Without one it offers the login of `gh` for github.com, in a terminal only, every time, with the warning that this login can also write. The token is never an argument, never written, never printed.
- `import` leaves a fifth of the hourly limit, at most 1,000 requests, to other tools. One request at a time, as GitHub's documentation asks.
- Stored of a run: `id, run_number, run_attempt, workflow_id, path, event, status, conclusion, created_at, run_started_at, updated_at`, and `push`, `branch`, `branchKind`. Of a job: `id, run_id, run_attempt, name, labels, status, conclusion, created_at, started_at, completed_at, runner_id, runner_name, runner_group_name`, and our own measuring step. Of a repository: id, name, public or private. Never stored: accounts, e-mail addresses, commit ids, messages, titles, logs, other step names, tokens.
- Folders `v1/<provider>/<host>/<repository id>/<month>/`; place: data folder of the operating system or `RUNNERLAB_ARCHIVE`; rights 700.
- `core/` is compiled without Node and browser types; lint forbids `Date`, `Intl`, `Math.random` and inexact `Math` functions there. Names from outside are keys only in a `Map`.
- A value is a number with range and origin or the reason why it is missing, never `null`. The result has a format version and a calculation version.
- Thresholds of the rules stand only in `core/thresholds.ts`, with the number of their rule. Tests of a rule carry its number in their name.
- All words for users are plain English, times of the day in the time zone of the settings. No date together with a time of day.
- The public repository contains no company data: no real names, times or numbers of the owner's repositories, also not in tests or examples.

## Review Focus

1. **GitHub deleted runs before the first import, or between two imports.** The days concerned must be named as left out, never appear as quiet days (Task 7, `a history that begins late` and `a hole`; Task 9, exit code 3).
2. **The organisation demands single sign-on, or the token lacks a right.** The message must say what to do, not "403" (Task 4).
3. **The disk is full or the folder cannot be written.** A clear message, exit code 1, and every file that is there stays valid (Task 2, Task 9).
4. **A repository was renamed after its first import.** Its history stays one history, and settings with the old name still find it (Task 5, Task 11).
5. **`runnerlab.yml` was edited by hand:** comments, order and quotes survive when `report` writes an answer, and a guess works whether `#` or `# ` was deleted (Task 8).

## Choices of this plan where the design leaves room

| Choice | Why |
|---|---|
| A moment is listed again until it was read at least 32 days later (30 days in which a run can be repeated, and two days for it to end) | the design says "runs of the last 30 days are listed again"; whoever imports once a month would otherwise miss repeats of runs from before the last import |
| All lists of runs are read first, then the jobs are fetched | only then the number of requests is known exactly; the lists take about one request per 100 runs |
| If at least one run on every second working day is missing between two saved numbers of a workflow, all days from the one to the other are left out. If fewer are missing, they are assumed in the longest time without any run of the repository between the two | a workflow that runs often shows exactly where a hole is, also if single old runs were left in it. One that runs once a week would spoil whole weeks |
| The day of the oldest saved run of a workflow, and all before it, are left out. Not if the workflow is younger than the history (its first saved run has number 1 or 2), and not if it is quiet (fewer than one run on every second working day since then, counted over at least ten). Quiet workflows that together are not quiet count from the first of them | otherwise deleted days would look like days without work, and something that hardly runs would shorten the history of all |
| A job without a runner that succeeded counts as one that ran on an unknown runner | rule 1.3 says that a job without a runner never started, but a job cannot succeed without having run |
| A guess is written as a comment behind its empty key (`doneWhen: # [ci] # guessed …`), not as a commented key | with a commented key, deleting `#` without the space after it gives a file that cannot be read |
| `gh auth token` runs without a time limit and does not get Ctrl+C | its own help says that an interrupted refresh can lose the login |
| A run that GitHub answers only with errors is left out, its day is not marked as read, and the import ends with exit code 1. Three such runs one after another end the import | one broken run must not block the history of all others, and must not be forgotten either |
| A day on which GitHub did not find a listed run is marked as read only after the repository itself was found again | "not found" also means that the token has lost its right to see the repository |
| If a file of the archive is damaged, the notes of its month about what was read do not count | its runs are then read again, as far as GitHub still has them |
| A wrong `runnerlab.yml` does not stop an import, except with `--from` or `--to`, which need its time zone | the history is more urgent than the file |
| Without `runnerlab.yml` an import uses the time zone of the computer and writes it into the file | the design names no default. An existing file without `timeZone` means UTC |
| The import gives no advice about the retention if GitHub still has runs older than 390 days | it is already as long as possible then |
| If a name under `doneWhen` is the name of no job, the repository has no minutes, and its pushes are only counted | a typing mistake would make pull requests look faster than they were |
| A job belongs to the day on which it became ready, and the day of the last import never counts | rule 6.7 does not say to which day a job belongs, and the last day had not ended |
| A job that waits for an approval or for another run does not count as waiting for a slot | GitHub calls such jobs `waiting` and `pending`; rule 7 leaves them out too |
| If several pools could have run a job and nobody can say which, they are one row of the report | rule 2.8 joins them for the calculation, and a guess would put a wrong number beside each of them |
| A repository in `runnerlab.yml` without any history is left out of the report, with the command that loads it | one missing repository should not stop the report of the others |
| Without a token `import` stops and says how to get one | without a token GitHub allows 60 requests an hour, too few to be useful |
| The release workflow is not part of 0.1 | npm connects only an existing package with a workflow, so the owner uploads 0.1.0 by hand. It comes with 0.2 |

**Not in 0.1** (design, section 15): `demo`, `--measurements`, the HTML file, questions about servers and prices, any advice, `docs/measuring.md`, `docs/overflow.md`, the table of autoscalers in `docs/settings.md`, `examples/`, `collector/`.

## File structure

```
package.json  pnpm-workspace.yaml  pnpm-lock.yaml   tsconfig.json   src/core/tsconfig.json
vitest.config.ts  oxlint.config.ts  .prettierrc.json  .prettierignore  .gitignore  .gitattributes
scripts/build.ts          one file for npm, licences of the bundled packages
scripts/docs.ts           writes the generated parts of docs/, or checks them
src/core/contract.ts      types of rows, records, settings, result
src/core/thresholds.ts    thresholds with the number of their rule
src/core/workload/        names.ts (families, 2.2)  pushes.ts (2.4, 2.6, 2.7, 5.6)  pools.ts (2.8)  gaps.ts (7)
src/core/evidence/        values.ts (0.2, 0.3)  days.ts (6.1 to 6.3, 7)  waiting.ts (numbers at once, waits by hour)  facts.ts (6.7, the result)
src/core/answer/          words.ts (numbers and dates as text)  facts.ts (sentences and tables)
src/core/view/            terminal.ts
src/github/               client.ts  answers.ts (forms of GitHub's answers)  lists.ts  reduce.ts (1.10)  map.ts (1.1 to 1.6)
src/archive/              place.ts  files.ts (one file)  archive.ts (all files, merging)
src/settings/             schema.ts  read.ts  first.ts (5.6)  answers.ts
src/cli/                  main.ts  world.ts  problems.ts (exit codes)  token.ts  import.ts  stretches.ts  estimate.ts
                          report.ts  questions.ts  calendar.ts
test/github/              an invented company and a GitHub that answers for it
test/                     import.test.ts  kill.test.ts  token.test.ts  report.test.ts  boundaries.test.ts  docs.test.ts  package.ts
.github/workflows/ci.yml
README.md  LICENSE  CHANGELOG.md  CONTRIBUTING.md  SECURITY.md  AGENTS.md  CLAUDE.md
docs/                     architecture.md  calculation.md  report.md  settings.md  token-and-privacy.md  daily-import.md  decisions/
```

Unit tests lie beside their file as `<name>.test.ts`. Each test step below means: write the tests, run `pnpm vitest run <file>`, see them fail for the reason named, implement, run again, see them pass.

---

### Task 1: Project, boundaries and checks

**Files:** Create the configuration files above, `src/core/evidence/values.ts`, `src/core/thresholds.ts`; Test: `src/core/evidence/values.test.ts`, `test/boundaries.test.ts`

**Interfaces:**
- Produces: `valueAt(values: number[], percent: number): number` (rule 0.2; throws without values), `halfUp(x: number): number` (rule 0.3), and the constants of `thresholds.ts`:

| Constant | Value | Rule |
|---|---|---|
| `GITHUB_RUNNER_ID` | 1_000_000_000 | 1.4 |
| `LIST_END` | 1_000 | 1.7 |
| `PUSH_TIME`, `READ_BEFORE` | 120_000, 3_600_000 ms | 1.10 |
| `AFTER_FAILURE` | 120_000 ms | 2.4 |
| `GUESS_PERCENT` | 90 | 5.6 |
| `DAY_PERCENT`, `DAY_PUSHES` | 90, 30 | 6.1 |
| `PERIOD_DAYS`, `LOW_DAY`, `LOW_DAY_FROM` | 20, a third, 3 | 6.2 |
| `ALL_COUNT_VALUES`, `TWO_LEFT_OUT`, `ONE_MORE_VALUES` | 5, 29, 10 | 6.3 |
| `MISSING_PERCENT`, `ENOUGH_DAYS`, `ENOUGH_PUSHES` | 2, 10, 10 | 7 |
| `QUIET_RUNS`, `QUIET_DAYS` | one run every second working day, 10 | 7, this plan |

- `pnpm types`, `pnpm lint`, `pnpm format:check`, `pnpm build`, `pnpm docs:check`, `pnpm test` (the last one only in CI)

- [x] **Step 1: Failing tests.** `rule 0.2: the 90% value of 10 values is the 9th` → `valueAt([10,9,8,7,6,5,4,3,2,1], 90) === 9`; `the middle of an even number is the lower one` → `valueAt([1,2,3,4], 50) === 2`; `rule 0.3: exactly half goes up` → `halfUp(2.5) === 3`, `halfUp(2.4) === 2`. `boundaries`: every import in `src/` is read with a regular expression and compared with a table that repeats section 7 of the design; a temporary file with `import '../github/client.ts'` in `core/` is reported; `Date`, `Intl`, `Math.random`, `Math.log`, `Math.exp`, `Math.sin`, `Math.cos`, `process`, `fetch` do not occur in `core/`.
- [x] **Step 2: Implement** configuration, `values.ts`, `thresholds.ts`. `tsconfig.json`: `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `erasableSyntaxOnly`, `verbatimModuleSyntax`, `allowImportingTsExtensions`, `noEmit`, `types: ["node"]`; `src/core/tsconfig.json` the same with `types: []` and `lib` without `dom`. Oxlint: `correctness` and `suspicious` as errors, type-aware `no-floating-promises`, `no-misused-promises`, `await-thenable`, and for `src/core/**` `no-restricted-globals`, `no-restricted-properties`, `no-restricted-imports`.
- [x] **Step 3: Run** the two test files, `pnpm types`, `pnpm lint`, `pnpm format:check`. Expected: pass. A `new Date()` put into `core/` for a moment is reported by lint and by the compiler of `core`.

### Task 2: Archive

**Files:** Create `src/core/contract.ts` (rows), `src/archive/place.ts`, `files.ts`, `archive.ts`; Test: `src/archive/files.test.ts`, `src/archive/archive.test.ts`

**Interfaces:**
- Produces:

```ts
// core/contract.ts, in GitHub's own words
interface StoredRun { id; run_number; run_attempt; workflow_id: number; path; event; created_at; updated_at: string
  status; conclusion; run_started_at: string | null; push: number; branch: string | null; branchKind: 'merge queue' | 'default' | 'other' }
interface StoredJob { id; run_id; run_attempt: number; name: string; labels: string[]; created_at: string
  status; conclusion; started_at; completed_at: string | null; runner_id: number | null; runner_name; runner_group_name: string | null; step?: string }
interface StoredRead { at: string; from: string; to: string; repository: { id: number; name: string; private: boolean } }
type StoredRow = { run: StoredRun } | { job: StoredJob } | { read: StoredRead }
// archive/place.ts
interface Place { provider: 'github'; host: 'github.com'; repository: number }
function archiveFolder(env, platform, home): string
// archive/files.ts
function writeFile(root: string, place: Place, month: string, rows: StoredRow[]): string      // the name; no file for no rows
function readFile(path: string): { rows: StoredRow[]; unknown: number } | { damaged: string }
// archive/archive.ts
interface Stored { runs: StoredRun[]; jobs: StoredJob[]; reads: StoredRead[]; damaged: string[]; unknown: number }
function readRepository(root: string, place: Place): Stored
function repositoriesIn(root: string): Place[]
function openArchive(root: string): void                                                        // makes the folder, rights 700, removes left temporary files older than a day
```

- A line is `{"run":…}`, `{"job":…}` or `{"read":…}`, the last one `{"lines":<number of lines before it>}`. The file is gzip, named `<first 16 hex digits of the SHA-256 of its bytes>.jsonl.gz`, so `shasum -a 256` checks it. Temporary name `.<random>.tmp` in the same folder, `fsync`, then rename.
- Merging: runs by id and attempt (a repeated attempt is a run of its own, rule 1.2), jobs by id. A row with an end (`status` is `completed`) beats one without, then the higher `run_attempt`, then the later `updated_at`, or for a job the later of its three times, then the greater text, so that the order of the files never matters.

- [x] **Step 1: Failing tests.** `a file is named after its bytes`; `a file with one changed byte is not read and is named` → `damaged: ['<path>']`; `a file without its last line is damaged` (renamed so that the name fits); `a file that a killed import left is not read` (`.x.tmp`); `the same rows twice give one file`; `rights are 700 and 600` (not on Windows); `a folder v2 ends with "please update"`; `rows of an unknown kind are counted, not lost silently`; `a full disk leaves no half file` (write into a folder without the right to write → error names the folder); merging as a table of pairs with the winner; property: any split of the same rows into files, in any order and with repeats, gives the same `Stored`; `cp -R other/. own/` merges two archives; default folders `~/Library/Application Support/runnerlab`, `$XDG_DATA_HOME/runnerlab` or `~/.local/share/runnerlab`, `%LOCALAPPDATA%\runnerlab`.
- [x] **Step 2: Implement, run both files.** Expected: pass.

### Task 3: What is stored

**Files:** Create `src/github/answers.ts`, `src/github/reduce.ts`, `test/github/company.ts`; Test: `src/github/reduce.test.ts`

**Interfaces:**
- Produces:

```ts
// github/answers.ts: zod forms of what is read from GitHub; every other field is dropped while reading
type GitHubRun; type GitHubJob; type GitHubRepository
// github/reduce.ts
function cleanName(name: string): string                                       // without the Unicode classes Cc, Cf, Zl, Zp
function pushesOfCommits(runs: { id: number; head_sha: string; created_at: string }[]): Map<number, number>   // run id → id of the first run of its push
function reduceRun(run: GitHubRun, repository: { id: number; defaultBranch: string }, push: number): StoredRun
function reduceJob(job: GitHubJob): StoredJob
// test/github/company.ts
function inventCompany(seed: number, options?): Company                       // raw rows as GitHub sends them, with accounts, e-mail addresses, titles and commit ids
```

- [x] **Step 1: Failing tests.** `rule 1.10: only the listed fields are stored` → the keys of a reduced run and job are exactly the list of the global constraints; `no account, address, title or commit id is in any stored row` → a text search over all rows of an invented company for 9 markers finds 0; `a push is the runs of one commit within two minutes of the first`: created at 0, 100, 130, 240, 400 s → pushes `[1,1,3,3,5]`; `two commits in the same second stay two pushes`; `the branch is a hash with the repository id` → `sha256('42:feature')` first 16 digits; `branchKind`: event `merge_group` → merge queue, `mergify/merge-queue/abc` and `trunk-merge/1` → merge queue, event `push` on `main` → default, event `pull_request` from a branch called `main` → other; `names lose control characters`: `'a\u001b[31mb\u202Ec\n'` → `'a[31mbc'`; `our own measuring step is kept, no other step name` → only a step that begins with `runnerlab/`; an answer without `labels` is refused with the name of the field.
- [x] **Step 2: Implement, run.** Expected: pass.

### Task 4: Client

**Files:** Create `src/github/client.ts`; Test: `src/github/client.test.ts`

**Interfaces:**
- Produces:

```ts
class GitHubProblem extends Error { kind: 'refused' | 'forbidden' | 'not found' | 'outdated' | 'unavailable' | 'unexpected' }
interface Limit { limit: number; remaining: number; reset: Ms }
interface ClientOptions { token: string; renew?: () => Promise<string | null>; fetch: typeof fetch; now(): Ms; sleep(ms: Ms): Promise<void>
  version: string; onWait?(until: Ms, why: 'limit' | 'pause'): void; signal?: AbortSignal }
interface Client { get(path: string, query?: Record<string, string | number>): Promise<unknown>; limit(): Limit | null; requests(): number }
function createClient(options: ClientOptions): Client
function checkToken(token: string): string | null                               // the reason why it cannot be a token, without a part of it
```

- Behaviour: before a request, if `remaining` is at or below the reserve (`min(1000, floor(limit / 5))`), wait until `reset` + 2 s. `403`/`429`: `retry-after`, else `remaining` 0 → until `reset` + 2 s, else if the message speaks of a rate limit 60, 120, 240, 480 s, then give up. `5xx`, network errors, 40 s without an answer, text that is no JSON: 1, 2, 4, 8, 16, 32 s, then `unavailable`. `401`: `renew` once; another token → again, else `refused`. `410` → `outdated` with "GitHub no longer serves this version of Runner Lab, please update".

- [x] **Step 1: Failing tests** with a list of answers instead of a network: every row above; `the method is GET and the host api.github.com` for every request; `a redirect to another host is refused and gets no token`; `a redirect inside api.github.com is followed` (at most 5); `single sign-on`: `403` with the header `X-GitHub-SSO: required; url=https://github.com/orgs/acme/sso?…` → message contains "single sign-on" and the address; `a missing right` → message names `Actions: read`; `a token with a line break is refused before the first request` and no part of it is in the message; `Ctrl+C ends a wait at once`.
- [x] **Step 2: Implement (about 150 lines), run.** Expected: pass.

### Task 5: Lists

**Files:** Create `src/github/lists.ts`, `test/github/server.ts`; Test: `src/github/lists.test.ts`

**Interfaces:**
- Consumes: `Client`, `answers.ts`
- Produces:

```ts
interface Repository { id: number; name: string; private: boolean; defaultBranch: string }
function getRepository(client, name: string): Promise<Repository>                // GET /repos/{owner}/{repo}
function repositoriesOf(client, owner: string): Promise<{ name: string; private: boolean; archived: boolean; pushed: string | null }[]>
function listRuns(client, repository, from: Ms, to: Ms, onPage?): Promise<GitHubRun[]>   // every run created in [from, to)
function listJobs(client, repository, run: number): Promise<GitHubJob[]>         // filter=all, all pages
function requiredChecks(client, repository): Promise<string[]>                   // GET /repos/{owner}/{repo}/rules/branches/{branch}
function oldestRun(client, repository): Promise<string | null>
// test/github/server.ts
function answerFor(company: Company, faults?): typeof fetch                       // caps at 1,000 rows and a count of 2,500, empty page 11, headers, redirects of renamed repositories
```

- [x] **Step 1: Failing tests.** `rule 1.7: a day with 1,400 runs is split until every part has fewer than 1,000`; `every run comes once`; `the count of GitHub is higher than its rows: asked twice, then taken as it is`; `a run is deleted while the list is read: none of the others is lost`; `1,200 runs in one second end the splitting`; `181 jobs need two pages`; `a renamed repository is found under its new name with the same id`; `an owner who is a person lists their private repositories too`; `required checks come from rulesets; 403 and 404 mean none`.
- [x] **Step 2: Implement, run.** Expected: pass.

### Task 6: Records, pushes, pools and gaps

**Files:** Create `src/github/map.ts`, `src/core/workload/names.ts`, `pushes.ts`, `pools.ts`, `gaps.ts`; Test: beside each file

**Interfaces:**
- Produces:

```ts
// core/contract.ts, records
interface Run { repository: number; id: number; attempt: number; number: number; workflow: string; workflowId: number; event: string; branch: string | null; branchKind; push: number
  created: Ms; arrives: Ms; done: boolean; succeeded: boolean }                  // repository: place in the list; arrives: created, of a repeated attempt its own start
interface Job { run: number; id: number; name: string; labels: string[]; group: string | null; runner: string | null
  where: 'github' | 'larger' | 'own' | 'unclear' | 'none'; ready: Ms; started: Ms | null; ended: Ms | null; result: 'success' | 'failure' | 'cancelled' | 'other'; open: boolean }
interface History { repositories: string[]; runs: Run[]; jobs: Job[]; left: { skipped: number; copies: number; neverReady: number } }
// github/map.ts
function mapHistory(repositories: { name: string; stored: Stored }[]): History
function cleanLabels(labels: string[], group: string | null, run: number, attempt: number): string[]
// core/workload
function familyOf(name: string): string                                         // names.ts
interface Push { repository: number; id: number; created: Ms; ended: Ms | null; counts: true | 'cancelled' | 'nothing ran' }
function pushesOf(history: History, doneWhen: (string[] | null)[]): Push[]       // pushes.ts, rule 2.6
function guessDoneWhen(history: History, repository: number): string[]           // rule 5.6
function mergeQueueTimes(history: History, repository: number): { created: Ms; time: Ms }[]   // rule 2.7
interface PoolOfJobs { names: string[]; kind: 'own' | 'github' | 'none' }        // pools.ts, rule 2.8
function assignPools(history: History, pools: PoolSettings[]): { pools: PoolOfJobs[]; of: number[] }
interface Gap { workflow: number; from: Ms | null; to: Ms; missing: number }     // gaps.ts; from null: since before the history
function gapsOf(runs: Run[], now: Ms): Gap[]                                     // of one repository
```

- `failure` of rule 2.4 is the conclusion `failure` or `timed_out`. A name in `doneWhen` without round brackets stands for its family, one with brackets for itself.

- [x] **Step 1: Failing tests, one hand-made case per rule.** `1.1` skipped jobs and copies (attempt 2, started before created) are left out and counted; `1.2` attempt 2 arrives at its own start; `1.3` a job without a runner has `started: null`, one that ended before it was created never became ready; `1.4` four signs: `ubuntu-latest` with `GitHub Actions 1000000123` → github, label `macos-15-xlarge` → larger, id 1,000,000,123 with the name `box` → unclear, runner id 7 with the name `ci-7` → own; `1.5` labels `['Linux','self-hosted','ci-run-20000000001-2']` of run 20000000001, attempt 2 → `['ci-run-','linux','self-hosted']`, no labels and group `Big Ones` → `['group:big ones']`; `2.4` a job cancelled 119 s after a failure of its run is no cancellation, 121 s after is one; `2.6` a push of two runs ends with the last job named in `doneWhen`; repeated attempts do not count; a repository without pull request runs takes its pushes to other branches than the default one; `2.7` merge queue runs are no pushes; `2.8` labels contained, group, `runnerNames` with `*`, two pools that share jobs become one row, a job without a runner goes where most jobs of its name ran, a hostile name (`constructor`, `__proto__`) is an ordinary name; `5.6` families in 90% of the pushes; `7` gaps: 3,000 numbers missing in 20 days with one old run of another workflow left between them → the whole time; 3 numbers of a weekly workflow missing in five weeks → the longest time without any run; a first saved number of 5,001 in a workflow that runs daily → everything before it; of 57 in one that runs weekly → nothing.
- [x] **Step 2: Implement, run.** Expected: pass.

### Task 7: Days and period

**Files:** Create `src/cli/calendar.ts`, `src/core/evidence/days.ts`; Test: beside each file

**Interfaces:**
- Produces:

```ts
interface Day { date: string; weekday: number; start: Ms; end: Ms; hours: { hour: number; start: Ms; end: Ms }[] }   // contract.ts; weekday 0 = Monday
function calendar(from: Ms, to: Ms, timeZone: string): Day[]                     // cli/calendar.ts, whole local days
function dayStart(date: string, timeZone: string): Ms
type WhyLeftOut = 'not read' | 'history begins' | 'runs missing' | 'jobs not ended' | 'weekend' | 'slots changed' | 'few pull requests' | 'outside'
function judgeDays(days: Day[], history: History, read: Stretch[][]): (WhyLeftOut | null)[]
function choosePeriod(input: { days: Day[]; left: (WhyLeftOut | null)[]; pushes: number[]; from?: string; to?: string; after?: string }): { days: number[]; left: { day: number; why: WhyLeftOut }[] }
function groupsOfDays(pushes: number[]): number[][]                               // rule 6.1
function leftOutValues(values: number, workingDays: number): number               // rule 6.3
```

- [x] **Step 1: Failing tests.** Calendar for Europe/Berlin: 28 March 2027 has 23 hours, 31 October 2027 has 25 and the hour 2 twice, Asia/Kolkata starts at 18:30 UTC; property: days and hours cover the time without gap or overlap in 12 time zones. `7 history complete`: a day read only until noon → `not read`; a job `queued` → `jobs not ended`, a job `waiting` → fine; 3 of 100 numbers missing → `runs missing`, 2 of 100 and 1 of 10 → fine; `1.6`: a finished run without jobs counts as missing only if it succeeded; `a hole`: 20 days without a run, numbers jump by 3,000 → all 20 days and the two at its edges are left out, the day after is not; `a history that begins late`: read from 400 days ago, first run 30 days ago has number 5,001 → that day and all before are left out; `a young repository` (numbers from 1) and `a quiet repository` (one run, number 57, yesterday) take no day away. `6.2`: 20 newest working days; a holiday with 5 pushes among days with 30 is replaced by an older day; with a middle number below 3 no day is left out; `--from` replaces nothing; days up to the first `servers` date do not count. `6.1`: pushes `[10,10,10,30,5]` → groups `[[0,1,2],[3,4]]`. `6.3`: values/working days (4, 20) → 0, (20, 19) → 0, (20, 20) → 1, (29, 29) → 2, (39, 39) → 3.
- [x] **Step 2: Implement, run.** Expected: pass.

### Task 8: Settings

**Files:** Create `src/settings/schema.ts`, `read.ts`, `first.ts`, `answers.ts`; Test: beside each file

**Interfaces:**
- Produces:

```ts
// core/contract.ts: what the calculation reads of the settings
interface Settings { timeZone: string; repositories: { name: string; target: Ms | null; doneWhen: string[] | null }[]; pools: PoolSettings[] }
interface PoolSettings { name: string; kind: 'fixed' | 'on-demand' | 'vendor' | 'github' | null; sizes: { labels: string[]; perServer: number | null }[]; group: string | null
  servers: { from: string | null; count: number }[]; runnerNames: Map<string, string[]> }
// settings/read.ts
function readSettings(text: string): { settings: Settings } | { problems: { line: number; message: string }[] }
// settings/first.ts
interface FirstSettings { timeZone: string; repositories: { name: string; doneWhen: string[]; guess: string[] }[]; own: LabelSet[]; others: LabelSet[]; runnerNames: Map<string, string[]> | null; selfHostedOnly: string[] }
interface LabelSet { labels: string[]; jobs: number; atOnce: number; names: number }
function firstSettings(facts: FirstSettings): string
// settings/answers.ts
function writeDoneWhen(text: string, answers: Map<string, string[]>): string
```

- The schema knows every key of the example in section 6 of the design, with its units (`30 min`, `45 s`, `0.005 USD`), also those that 0.1 does not use, so that a file written today stays valid. An empty key counts as missing.
- After writing an answer, the new text is read again; if it does not give the old settings plus the answers, nothing is written and the user gets the lines to enter by hand.

- [x] **Step 1: Failing tests.** The two examples of section 6 are read; `an unknown key names key and line`; likely mistakes with the text that says what to write instead: `slots` together with `labels` or `slotsPerServer`, two lines with the same labels, the same runner names in two pools, a target of `29.5 min`, `sharedWithOthers: maybe`, a key of another kind of pool; `YAML with a syntax error names the line`; `no: is the word no`. First settings of an invented company: pool `own` with all labels below 1,000,000,000, other label sets as comments with jobs and highest number at once, never GitHub's standard runners; `every guess works after deleting "#" and after deleting "# "`; property: names made of any characters come back unchanged. Answers: comments, order and quotes of a file edited by hand are kept.
- [x] **Step 2: Implement, run.** Expected: pass.

### Task 9: Import

**Files:** Create `src/cli/world.ts`, `problems.ts`, `stretches.ts`, `estimate.ts`, `import.ts`; Test: `src/cli/stretches.test.ts`, `src/cli/estimate.test.ts`, `test/import.test.ts`, `test/kill.test.ts`, `test/github/child.ts`

**Interfaces:**
- Consumes: Tasks 2 to 8
- Produces:

```ts
// cli/problems.ts
const EXIT = { done: 0, failed: 1, usage: 2, lost: 3, stopped: 130 }
class Problem extends Error { exit: number }                                    // a message for the user, printed without a stack
// cli/world.ts
interface World { args: string[]; env; platform; home: string; folder: string; timeZone: string; now(): Ms; sleep(ms, signal?): Promise<void>; fetch: typeof fetch
  out(text: string): void; err(text: string): void; terminal: { ask(question: string): Promise<string>; columns: number } | null; ghToken(): Promise<string | null>; signal: AbortSignal }
// cli/stretches.ts; interface Stretch { from: Ms; to: Ms } is in core/contract.ts
function toList(reads: { at: Ms; from: Ms; to: Ms }[], from: Ms, to: Ms): Stretch[]     // not read, or read less than 32 days later
function slicesOf(stretches: Stretch[], now: Ms): Stretch[]                       // pieces of one UTC day; newest 14 days first, newest first; then days 15 to 35, newest first; then the rest, oldest first
// cli/estimate.ts
function timeFor(requests: number, limit: Limit | null, now: Ms, perRequest: Ms): Ms
function aboutTime(ms: Ms): string                                                // "about 5 hours", "about 20 minutes", "less than a minute"
// cli/import.ts
function runImport(world: World, names: string[], options: { from?: string; to?: string }): Promise<number>
```

- Sequence: check names → token → repositories → stored rows → lists of all stretches (each read from one hour earlier, rule 1.10) → print runs, requests, time → for every slice fetch jobs of the runs that need it, collect rows, write files after 200 runs, 60 s or at the end, then the line `read` for each slice whose runs are all stored → lost history → `runnerlab.yml` if there is none (Task 8) → last line.
- A run needs a request if it is not stored with this attempt, status and conclusion, or a stored job of it is not completed. A run with the conclusion `skipped` needs none. `404` for its jobs: GitHub has deleted it, it is counted and not stored.
- Default start: 400 days ago, the longest time GitHub keeps runs.
- Lost: a repository with an earlier `read` line has more than one, and more than 2%, of the run numbers of a workflow missing after the end of that line → exit code 3 and the number of runs.
- Last line, word for word: `GitHub still has your runs since 12 December. In private repositories an organisation owner can keep more by raising the retention now (Settings, Actions, General). It counts only for new runs, and artifacts are then kept and billed longer too.` With several repositories it names the one with the shortest history.

- [x] **Step 1: Failing tests of the parts.** `timeFor(20_000, {limit: 5000, remaining: 5000, reset: in one hour}, now, 400)` is between 4 and 5.5 hours; `aboutTime(5 h) === 'about 5 hours'`. `toList`: nothing read → one stretch; read yesterday from 400 days ago → `[yesterday − 32 days, now)`; read once 40 days ago → from 72 days ago; property: a moment is listed exactly if no read line covers it from at least 32 days later. `slicesOf` on 60 days: order of the first days is 0…13, 14…34, then 59 … 35.
- [x] **Step 2: Failing tests of the whole** against the invented GitHub: `the archive holds every run and job that GitHub has`; `a second import asks for no job again`; `a run in progress is asked again and its old row does not win`; `a run repeated after 25 days, import once a month`; `a skipped run costs no request`; `the first lines name runs, requests and time`; `the newest 14 days are complete before older days begin`; `--from and --to`; `history lost between two imports: exit code 3, with the number`; `GitHub ends with 500 for ever: exit code 1, what was read is stored, the next import goes on`; `Ctrl+C: what was read is stored, exit code 130`; `two imports at once give the same archive`; `folder cannot be written: exit code 1 and its name`; `an owner without a repository: list and question in a terminal, otherwise exit code 2 with the form of the command`; `not in a terminal no line is overwritten and nothing is asked`.
- [x] **Step 3: Failing test `killed at 200 random moments`:** `test/github/child.ts` runs `runImport` against the invented GitHub in a process of its own with a fixed clock; the test kills it with `SIGKILL` after a random time inside its run time, starts it again until it ends by itself, and compares runs, jobs, covered time and damaged files with an undisturbed import. 200 rounds, 10 at a time; at least 150 of them must have been killed before the end, otherwise the test fails because it tested nothing.
- [x] **Step 4: Implement, run all four files.** Expected: pass, 200 of 200 equal.

### Task 10: Facts, words and terminal

**Files:** Create `src/core/evidence/waiting.ts`, `facts.ts`, `src/core/answer/words.ts`, `facts.ts`, `src/core/view/terminal.ts`; Test: beside each file

**Interfaces:**
- Produces:

```ts
// core/contract.ts, the result of report --json
type Value = { low: number; high: number; origin: 'recorded' | 'calculated' } | { missing: string }
interface Result { format: 1; calculation: 1; runnerlab: { version: string; date: string }; timeZone: string; period: { days: string[]; left: { day: string; why: string }[] }
  repositories: { name: string; doneWhen: string[]; badDayMinutes: Value; usualMinutes: Value; daysLeftOut: number; groups: number; pushes: { counted: number; cancelled: number; nothingRan: number }
    days: { day: string; pushes: number; minutes: Value }[]; mergeQueue: Line; weekend: Line }[]            // rules 2.7 and 6.1; interface Line { count: number; usualMinutes: Value; nineOfTenMinutes: Value }
  pools: { names: string[]; kind: 'own' | 'github' | 'none'; jobs: number; runMinutes: number; usualWaitSeconds: Value; nineOfTenWaitSeconds: Value; days: { day: string; mostAtOnce: number }[] }[]
  hours: { hour: number; waiting: number }[]; jobs: { repository: string; workflow: string; name: string; jobs: number; runMinutes: number; waitMinutes: number }[]
  tests: { name: 'history complete' | 'enough days' | 'required jobs known'; repository?: string; passed: boolean; detail: string }[]; leftOut: { skipped: number; copies: number; neverReady: number } }
function mostAtOnce(jobs: Job[], day: Day): number                                // waiting.ts
function waitingByHour(jobs: Job[], days: Day[]): { hour: number; waiting: number }[]
function recordedFacts(input: { history: History; settings: Settings; days: Day[]; read: Stretch[][]; runnerlab: { version: string; date: string }; from?: string; to?: string }): Result
function factsInWords(result: Result, options: { all: boolean }): Answer          // answer/facts.ts: headings, sentences, tables of text
function toTerminal(answer: Answer, columns: number): string                      // view/terminal.ts, the only place that escapes names
```

- [x] **Step 1: Failing tests.** `6.7` on a hand-made company of two repositories and three days with every number calculated by hand; `6.3 the second worst of 20 working days`; `6.1 a repository with few pushes says that days were put together`; `most at once counts a job that began the day before`; `a wait over midnight counts on both days`; `an hour that occurs twice counts twice`; `recorded minutes are rounded once` (10.5 → 11); a company of invented times, evaluated a second time by a short program that shares no code. Words: `1 job`, `2 jobs`, `3,120`, `under a minute`, `11 min`, `2 h 5 min` never appears for minutes of a pull request; days of the period as `30 November to 28 December 2026`. View: no line is wider than the terminal at 60, 80 and 120 columns; a name with escape sequences, 300 characters or right-to-left marks breaks no table; property: the output never contains a character of Cc except the line break.
- [x] **Step 2: Implement, run.** Expected: pass.

### Task 11: Command line

**Files:** Create `src/cli/main.ts`, `token.ts`, `report.ts`, `questions.ts`; Test: `src/cli/token.test.ts`, `test/report.test.ts`, `test/token.test.ts`

**Interfaces:**
- Produces: `main(world: World): Promise<number>`, `getToken(world): Promise<{ token: string; renew?: () => Promise<string | null> }>`, `runReport(world, options: { from?: string; to?: string; all: boolean; json: boolean }): Promise<number>`, `askDoneWhen(world, repositories): Promise<Map<string, string[]>>`

- [x] **Step 1: Failing tests.** `report` in a terminal asks once for each repository without `doneWhen`, Enter accepts the guess, `?` lists the names, a name that does not occur is refused with the names that do, the answer is in `runnerlab.yml` and is not asked again; with `--json` or without a terminal nothing is asked, and the facts without minutes say what is missing; `--json` prints nothing but JSON; a repository in the settings without history → its command; a repository in the archive that is not in the settings → a hint; no `runnerlab.yml` → exit code 2 with the first command; unknown command or option → exit code 2. Token: order `GH_TOKEN`, `GITHUB_TOKEN`; the offer of `gh` names the login and that it can write, "no" ends with the way to a token of one's own; not in a terminal no offer. `the token appears nowhere`: import (good, refused, forbidden, network down, stopped), report and a crash made on purpose, each with a well-formed token and with one that has a line break, in processes of their own; the search over standard output, error output, `runnerlab.yml` and every unpacked file of the archive finds no part of it of 8 characters or more. Every report names version and date; a version older than 90 days prints a hint. `a renamed repository` is found by the old name in the settings.
- [x] **Step 2: Implement, run.** Expected: pass.
- [x] **Step 3: Use it.** With the real `gh` login: `import` of one small public repository into a temporary archive, `report`, `report --all`, `report --json`; stop it once with Ctrl+C and go on. Compare the number of runs and jobs with GitHub's own page.

### Task 12: Package and CI

**Files:** Create `scripts/build.ts`, `test/package.ts`, `.github/workflows/ci.yml`, `LICENSE`, `CHANGELOG.md`

- [x] **Step 1: Failing check** `node test/package.ts`: packs, installs the file into an empty folder with `npm install --ignore-scripts`, and checks: only `dist/runnerlab.js`, `THIRD-PARTY-LICENSES.txt`, `README.md`, `LICENSE`, `CHANGELOG.md` and `package.json` are in it, no dependencies, no scripts for installing; `runnerlab --version` prints version and date; `report` and `report --json` on a small invented archive print the same as from source; two builds give the same bytes.
- [x] **Step 2: Implement** the build (esbuild, one file, `node24`, `#!/usr/bin/env node`; version from `package.json`, date from the first heading of `CHANGELOG.md`, which must name the same version).
- [x] **Step 3: CI:** on `pull_request` and on tags `v*`; `permissions: {}` at the top and `contents: read` per job; every action pinned to a commit; only GitHub's runners. Jobs: checks (types, lint, format, generated documentation, workflow syntax), tests (Node 24 and 26), package (Linux, macOS, Windows × Node 24 and 26).
- [x] **Step 4: Run** `node test/package.ts` with Node 26 and Node 24. Expected: pass on both.

### Task 13: Documentation

**Files:** Create `README.md`, `docs/*.md` as listed, `AGENTS.md`, `CLAUDE.md`, `CONTRIBUTING.md`, `SECURITY.md`, `scripts/docs.ts`; Test: `test/docs.test.ts`

- [x] **Step 1: Failing tests.** `docs/settings.md` and `docs/report.md` equal what `scripts/docs.ts` generates from schema, contract and exit codes; every rule in `docs/calculation.md` names a test that exists, and every test with a rule number belongs to a rule there; every example of `runnerlab.yml` in the documentation is read without a problem; every command in the documentation is known to `main`; links between files lead somewhere; `AGENTS.md` has at most 80 lines; the terminal output in the README is what `report` prints for the invented company.
- [x] **Step 2: Write** the pages. README: what it is, the first step (retention), token or `gh`, `import`, `report` with its output, daily import, "What it cannot tell you", state of the project, that one person alone approves releases, no promise of support. `token-and-privacy.md` begins with what is personal data and with works councils. `daily-import.md`: systemd timer, cron, a failed import reaches a person, token file with mode 600; the units are checked with `systemd-analyze verify` in a container.
- [x] **Step 3: Run** the test. Expected: pass. A person or agent who knows only the README and the packed file gets a report of a public repository.

### Task 14: The history saved during planning

**Files:** Create outside this repository: `convert.ts` in the owner's private folder

- [x] Reads the saved files, makes rows with the functions of `archive/` and `github/reduce`, writes an archive in the private folder, prints totals only. Expected: the numbers of runs and jobs equal those of the saved files, no damaged file, and `report --json` on it ends with exit code 0 (output not looked at, because the days are kept for the proof of milestone 2).

### Task 15: Acceptance

- [x] The three conditions of section 15: 200 kills (Task 9), the token (Task 11), the README alone (Task 13).
- [x] Review of the whole by agents that did not write it: calculation against the rules, import and archive under faults, security and privacy, documentation and first use, structure of the code. Every finding is reproduced, corrected with a test, or answered.
- [x] Search of all files for company data. Test guide for the owner. Then stop: commit, push and release wait for their word.

---

## Built differently from this plan

The tasks above were written before the code. These interfaces are different now; the code counts.

- **Archive:** `writeFile(folder, rows)`, `readFile(file, kinds)`, `save(root, place, runs, reads)`, `openArchive(root, now)`. The rows are read one month after another, `readMonths(root, place)`, and what was read separately, `readReads(root, place)`. Reading everything at once needed too much memory and time for 500,000 jobs.
- **GitHub:** `pushesOf(runs)`. `mapHistory` takes the months of every repository one after another. `Run.lost` marks a run whose jobs are gone, and `History.left` holds the times of the rows that rule 1.1 leaves out.
- **Core:** `LabelSet` and `WhyLeftOut` (six reasons) are in `contract.ts`. `PoolOfJobs.kind` is `entered`, `github` or `no pool`. `Result.period.after` names the day on which the servers begin. `mostAtOnce` is in `workload/runners.ts`. What a push is, is divided into `workload/rows.ts` (which runs belong together), `parts.ts` (pushes that started only some of the workflows), `sources.ts` (which workflow has a job, and since when), `find.ts` and `pushes.ts` (whether a push counts). `guess.ts` makes the guess for `doneWhen`. `recordedFacts(input)` returns the result, `factsInWords(result, {all})` its sentences and tables, `toTerminal(blocks, columns)` the text.
- **Settings:** `writeDoneWhen` returns the new text, or `null` if the file is written in a way that it cannot change.
- **Command line:** the import is divided into `work.ts` (what has to be done), `load.ts` (fetch and save) and `import.ts`; beside them `import-messages.ts`, `left-out.ts`, `damage.ts`, `stretches.ts`, `estimate.ts`, `first-settings.ts`, `choose.ts`, `questions.ts`, `period.ts`, `calendar.ts`, `progress.ts`, `problems.ts`, `settings.ts`, `token.ts`, `ask.ts`, `node.ts`, `release.ts`, and `runnerlab.ts`, which connects the program with the real computer.
- **Order of an import:** the newest 35 days, the newest first, then the oldest first.
- **Scripts:** the documentation is written with `pnpm docs:write`, because `pnpm docs` is a command of pnpm itself.
- **Tests:** beside the planned ones `core/evidence/facts-twice.test.ts` (all facts calculated a second time by another program), `test/workflows.test.ts` (rules for every workflow file), `test/import-output.test.ts` and `test/import-problems.test.ts`.

### After the review

Twenty-five agents that had not written the program read it, tried it and attacked it, in nine rounds. Every round began with the corrected program of the one before. What they found changed these choices of the table above:

- **Days before the oldest saved run** are left out up to the oldest run of the repository, not of each workflow. The calendar begins there too, so `--from` with an earlier day adds no empty days. Two kinds of days stay in (rule 7): those that an import read at most four days later, because GitHub had no time to delete anything, and those before the beginning of a repository with few pushes. The days before the first import of a repository are never of the first kind. For the second kind only the pushes since this beginning are counted, without runs that GitHub skipped as a whole: a weekly schedule or a workflow for comments does not show that somebody works there. The report names such a repository (`unsure` in the result), because nobody can tell whether its earlier runs were deleted or whether nobody worked there. Otherwise one small repository could take all days away from the others.
- **A push** has all runs of its commit, also those for the push to the branch if a pull request run belongs to them. It does not count if a job that it has in other pushes is missing, or if it started only some of the workflows that an earlier push of its branch had run within a week (`onlySome`), for example after somebody had edited the title. Of a workflow that started twice the last run counts. Whether something had not ended, was stopped or has no job is asked for every run by itself, also if another one has a job of the same name.
- **Waits** contain everything between "could start" and "started", also approvals and other runs, because GitHub does not say why a job waited. Only waits of more than 25 hours are left out: no job waits so long for a runner. Jobs that still wait as `waiting` or `pending` leave no day out.
- **Hours of waiting** are shown for each pool.
- **A run whose jobs GitHub does not show** is saved with a mark, the new field `jobs`. Only the days on which its jobs can have run do not count, for the new reason `jobs missing`. Every later import asks again until the day of the run is 32 days old, and only the first one that asks in vain ends with exit code 1. A run that GitHub deletes while the import runs is saved with this mark too, as completed. After every third such run in a row the import asks for the repository. After twelve it saves the rest of the day with the same mark and leaves the repository out, so the next import gets further.
- **One repository with a problem** does not stop the others. The import names it and ends with exit code 1. It also ends with 1, once, if a name in the command belongs to another repository than the one that had it at an earlier import, and the command does not import that one any more.
- **A list of which many runs are missing** is not noted as read. If only a few are missing, their number is noted in the new field `hidden`, and one more import reads the list, at least half a day later.
- **A damaged file** gets the ending `.damaged` after its runs were read again.
- **The time** of an import is that of GitHub, not of the computer.
- **`runnerlab.yml`** is written as soon as the newest 35 days are saved, also if the import is stopped later.
- **The archive** got its version before anybody uses it: the last line of a file names the version of the program, and the hash of a branch has the id of the fork in it.

And these points, which the design or the table did not have:

- **The usual number of pull requests** in rule 6.2, below a third of which a day is left out, is the middle one of the days of the report or, if that is higher, of the newest 40 complete working days. The design only looks at the days of the report. After a closure of two weeks the closed days were then the usual ones, and the report showed half of the real load. **This is a change of the approved rule.**
- **The first `runnerlab.yml`** has an entry for every kind of runner that the jobs used, and no repository in which nothing ran.
- **Jobs without a pool** are shown with their labels, and jobs on other days than working days are counted in a sentence (`withoutPool` and `leftOut.otherDays` in the result).
- **New and deleted workflow files** (rule 2.6): pushes from before a file was added, or from after it was deleted, do not count, because one of their jobs cannot have run. The saved pushes have to show when that was.
- **Cancelled jobs** (rule 2.6): a required job with `if: always()` that only began after another job of its run had been stopped says nothing, so its push does not count.
- **Repeated runs** (rules 2.4 and 7): GitHub only lists the last attempt. If no import had saved how an older one ended, it counts as cancelled if all of its jobs were skipped, because a run that was cancelled at once can look like that. It does not if GitHub skipped the last attempt as a whole too. And the empty list of jobs of an older attempt never says that those of the attempts before it are complete.
- **Runs that began late** (rule 2.6), for example after an approval, are in the numbers, and the report says how many there were. It says the same about runs that somebody repeated, because only their first attempt counts (`repeated`).
- **The row of a skipped matrix** (rule 2.6) has the name from the workflow file, with its expressions. It stands for a required job only if the same workflow ran this job in another run, and only for the whole name: `build (api)` does not stand for `build (web) / docker`.
- **A job that moved** to another workflow file (rule 2.6): the days of the report tell which file has it. Pushes to branches from before a team changed from `push` to `pull_request`, or from after it changed back, count too.
- **A first run that GitHub had hidden** gives its push another id when it is shown later. The next import that lists this day corrects the other runs of the push (rule 1.10).
- **Jobs that never got a runner** belong to the pool in which the last job of the same name ran, or the next one (rule 2.8).
- **The guess for `doneWhen`** (rule 5.6) leaves out pushes that only belong to a closed pull request or to a label, and the report names the other jobs that ran. An empty list, `doneWhen: []`, is refused, because every pull request would then be done at once.
- **Weekends** on which a team works as on other days are named below the title (rule 6.2).
- **Waits** are those of jobs that ran. Jobs that were cancelled while they waited are counted by themselves, as `neverRan` in the result (rule 6.7).
- **The end of a run** is not always in `updated_at`: GitHub changes old rows when it deletes the logs. That is not documented, it was measured in the saved history and in two public projects (rule 7).
- **Numbers that nobody knows** are never `0` in `--json`, but `missing` with a reason.
- **Days of a month with a damaged file** count as not read, not as deleted by GitHub.
- **A repository without pull requests** gets no question about its required jobs.
- **Messages** about a wrong `runnerlab.yml`, a token that has expired, and a repository that the token may not see say what to do next. A saved repository that `runnerlab.yml` does not name is proposed for it only while imports still read it: with one that nobody imports any more, no new day would count.

And this was decided against:

- **A report between two looks at the same list** can count yesterday with too few runs or jobs. Rules 1.6 and 1.7 say so. The day could stay out until the second look, but then no report would have yesterday in it after a morning on which GitHub's list was behind. In the history that was looked at for this version GitHub hid no run, and the next import corrects it.
- **Exit code 1 every day** if GitHub refuses a new run every night, or always hides many runs of a list. Neither happened in the history that was looked at for this version, and it can be changed later without touching the archive.
