# For everybody who changes this code

Runner Lab saves the history of GitHub Actions and shows what was recorded. Later versions calculate from it how many CI runners a team needs. People may spend money because of its numbers, so a missing number is better than a wrong one.

## Commands

```sh
pnpm install
pnpm vitest run src/core/evidence/days.test.ts   # single test files; pnpm test runs all, two minutes
pnpm types
pnpm lint
pnpm format
pnpm docs:write                                   # after a change of settings, thresholds, result or report
pnpm test:package                                 # packs, installs and uses the real package
node src/cli/runnerlab.ts --help                  # runs from the source, no build
```

## Where things are

- [docs/architecture.md](docs/architecture.md): folders, what may import what, the archive.
- [docs/calculation.md](docs/calculation.md): the rules. Code and tests name their numbers.
- [docs/decisions](docs/decisions): why it is like this, with the best argument against it.
- `docs/superpowers`: the approved design of all versions up to 1.0, and the plans. They stay as they are. Where they differ from the pages above, the pages above count.

## Boundaries

- `core/` is a pure function: no files, network, clock, time zone or chance. Lint enforces this and all imports between folders. If lint forbids an import, the code is in the wrong folder.
- Only `src/github/client.ts` uses the network, and only with `GET`.
- `src/github/reduce.ts` and `src/archive/files.ts` decide what is kept for years. Do not change what they write without the owner: it needs a new version of the archive.
- No new package at run time without the owner.
- No real data in tests, issues or commits: no archive, no report, no name of a company. `test/github/company.ts` invents companies.

## If you change a rule

1. The rule in `docs/calculation.md`, a hand-made case named after its number (`test('6.3: …')`), thresholds in `src/core/thresholds.ts`. Search for the old number, also as a word ("a third", "five"): it can stand in `README.md`, all pages of `docs`, the sentences of `src/core/answer/facts.ts`, comments and tests, above all in `src/core/evidence/facts-twice.test.ts`. `PUSH_TIME` decides what is saved: see Boundaries.
2. If the same history now gives other numbers: raise `calculation` in `src/core/contract.ts`, `src/core/evidence/facts.ts` and `test/result.ts`, and say why in `CHANGELOG.md`. `src/core/evidence/same-history.test.ts` mostly fails then and needs the new hash. Its history does not have every case, so a green test does not prove that the numbers are the same.
3. `pnpm docs:write`.

## If you add something to the result

1. Its type in `src/core/contract.ts`, its value in `src/core/evidence/facts.ts` and its expected value in 'the whole result' in `src/core/evidence/facts.test.ts`, an invented value in `test/result.ts`, the new hash in `src/core/evidence/same-history.test.ts`, then `pnpm docs:write`. `format` rises only if a field goes away or changes its meaning.
2. A new check also needs its sentence in `src/core/answer/facts.ts`, rule 7 in `docs/calculation.md` and a row in `docs/report.md`.

## Words

Use these and no others: slot (room for one job), pool (runners of one entry in `runnerlab.yml`), push (the pull request runs of one commit within two minutes), required jobs (`doneWhen`), ready, wait, run, attempt, working day, bad day. [All of them](docs/calculation.md#words). Texts are plain English with short sentences.

## What the code does not show

- GitHub ends a filtered list after 1,000 rows without an error, and sometimes counts runs that it does not show.
- GitHub answers 404 for a private repository that the token may not see.
- A run can be repeated for 30 days. Its id stays, its attempt rises, and the list only has the last attempt.
- A run that waits for an approval is listed as completed, with the conclusion `action_required` and without jobs. After 30 days without one, GitHub marks it as failed.
- `gh auth token` may renew the login of the user. If it is killed then, the login is lost. So it has no time limit, and tests never call the real one.
- Node prints a malformed token in its error message. `checkToken` runs before the first request.
- `Math.min(...list)` and `push(...list)` fail with more than about 120,000 entries. Use loops for runs and jobs.
- A day can have 23 or 25 hours.
- `yaml` is CommonJS and needs the banner in `scripts/build.ts`.
