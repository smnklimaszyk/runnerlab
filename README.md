# Runner Lab

How many CI runners do you need, of which kind, and what would they cost? Runner Lab is being built to answer this from the recorded history of your GitHub Actions instead of a guess. It is for teams with runners of their own, and for teams that only use GitHub's.

**Version 0.1 is the beginning.** It saves the history before GitHub deletes it, and shows what happened: how long pull requests took, how many jobs ran at once, how long they waited before they started, and when. It gives no advice yet. The versions that do will need at least 10 complete working days of history, and what GitHub has deleted cannot be calculated any more. So it is worth starting now.

It is a command line tool. Everything stays on your computer, and it only ever reads from GitHub.

<!-- generated: report -->

```text
What was recorded on 20 working days, 2 to 27 November 2026

Pull requests  A bad day   Usual  Counted
acme/shop         30 min  16 min      949
acme/api           9 min   6 min      263

A bad day is the second worst of 20 working days: 9 of 10 pull requests of that
day were done within this time, from the push to the end of the last required
job. Waiting is included, and so are pull requests in which a job failed. Each
push counts as one pull request. "Usual" is the middle value: half of all pull
requests were done within this time.

In acme/api days are put together until they have 30 pull requests, and a bad
day is the second worst of 6 such groups. 7 single days were worse.

Merge queue  Counted   Usual  9 of 10 within
acme/shop        240  16 min          25 min

Runners   Jobs  Minutes  At once  Usual wait  9 of 10 within
own      6,471   41,650        8         3 s      4 min 55 s

"Minutes" is the run time of all jobs of these working days together, "At once"
the highest number of jobs that ran at the same time. Only jobs of the
repositories in runnerlab.yml are in these numbers. A wait begins when a job
could start and ends when it gets a runner. 9 of 10 jobs that ran waited no
longer than the last column says. Waits of more than 25 hours are left out.

GitHub does not say why a job waited: for a runner, an approval, a timer, or
another run that had to end first. acme/shop ci.yml: test waited most, 5,015
minutes in 3,567 jobs.

Jobs waiting at once, average of all working days, hours in Europe/Berlin
10:00  0.2  ===
11:00  0.5  =======
12:00  1.5  =====================
13:00  2.8  ========================================
14:00  1.9  ===========================
15:00  0.3  ====

Jobs with most minutes    Jobs  Minutes  Minutes waited
acme/shop ci.yml: test   3,567   33,271           5,015
acme/shop ci.yml: build  1,189    4,753           1,412
acme/shop ci.yml: lint   1,189    1,777           1,727
acme/api ci.yml: test      263    1,455             260
acme/api ci.yml: lint      263      394             329

What was checked
  ok  The history of these 20 working days is complete.
  ok  20 working days count. Later versions need at least 10 to give advice.
  ok  The required jobs of acme/shop and acme/api are known.

runnerlab report --all shows every day, every hour and every job.

All values are counted from GitHub's record, nothing is predicted. Minutes are
rounded to full minutes. Runner Lab 0.1.0 of 31 December 2026 saves the history
and shows what happened. It gives no advice yet: later versions read what this
one saves, and calculate from it how many servers you need. So import
regularly, best every day.
```

<!-- /generated -->

This is the report of an invented company with 8 slots. A slot is room for one job at a time; GitHub calls it a runner.

## First of all: raise the retention

GitHub deletes workflow runs and their jobs after 90 days, or after the time that you set. In private repositories up to 400 days are possible, in public ones 90. The setting counts only for new runs, so raise it today: **Settings → Actions → General → Check, workflow run, status, artifact and log retention**, in the repository or for the whole organisation.

Artifacts and logs are then kept longer too. In private repositories the storage of artifacts can cost money, that of logs does not. Large artifacts can have a shorter time of their own, with [`retention-days`](https://docs.github.com/en/actions/tutorials/store-and-share-data) in the workflow.

## Install

You need [Node](https://nodejs.org) 24 or newer.

```sh
npm install --global runnerlab
```

The package has no dependencies and no install script.

## Save the history

In a company, first read [what to think of before](#before-you-start-in-a-company): somebody may have to agree before the first import.

1. [Create a token](https://github.com/settings/personal-access-tokens/new?name=Runner+Lab&actions=read&metadata=read). The link fills in the two permissions, `Actions: read` and `Metadata: read`. As the owner choose the owner of the repositories: your organisation, or yourself if they are your own. Then choose the repositories that you want to import. If you are no owner of the organisation, one of them has to approve the token. Until then the program does not find your private repositories.

2. Give the token to the program. Start this command, paste the token and press Enter. It is not shown:

   ```sh
   read -rs GH_TOKEN && export GH_TOKEN
   ```

   In PowerShell:

   ```powershell
   $env:GH_TOKEN = [Net.NetworkCredential]::new('', (Read-Host -AsSecureString)).Password
   ```

   Without a token the program asks whether it may use the login of `gh`, GitHub's own command line tool.

3. Go to a folder where the settings may live, and import your repositories. If you have runners of your own, take all repositories that use them: the jobs of a missing one are missing in the numbers.

   ```sh
   runnerlab import acme/shop acme/api
   ```

   `runnerlab import acme` lists the repositories of an owner and asks which ones to import. The history gets [a folder of its own](docs/token-and-privacy.md#where-it-is-saved).

The first import can take hours, because it needs one request for every run. GitHub allows 5,000 requests an hour, and Runner Lab uses at most 4,000 of them, so that your other tools still work. It says beforehand how long it will take. Ctrl+C stops it at any time, and the same command goes on from there.

It begins with the newest 35 days. When they are saved, it writes `runnerlab.yml`, and the report already works. Look into this file: it shows which runners the program has found. [docs/settings.md](docs/settings.md) says what else you can enter.

## See the report

```sh
runnerlab report
```

The first time it asks which jobs must be green before a pull request can be merged, because the time of a pull request ends with them. [docs/report.md](docs/report.md) explains every number, and `runnerlab report --json` prints them for scripts.

## Then import every day

An import once a day takes a few minutes and keeps the history complete, whatever GitHub deletes. [docs/daily-import.md](docs/daily-import.md) shows how to set this up with systemd or cron, so that somebody hears of it if an import fails.

## What it cannot tell you

- **How many servers you need and what they cost.** That comes with later versions. This one only shows what was recorded.
- **What GitHub will bill.** The report has the time that jobs really ran. A bill rounds every job up to a full minute, and every kind of runner has its own price.
- **What GitHub has already deleted.** The report leaves out days on which more than one run and more than 2% of the runs of a workflow are missing, and names them. Of the other days it says how many runs are missing.
- **Weekends.** Only Monday to Friday count, so the jobs of a Sunday are in none of the tables. If Saturdays or Sundays have at least a third of the usual number of pull requests, the report says so below its title.
- **Why a job waited.** GitHub's record says when a job could start and when it did. In between it can have waited for a runner, but also for an approval, a timer, another run, or a limit like `max-parallel`.
- **Who opened a pull request.** No accounts are saved, so the pull requests of bots count like those of people.
- **What else runs on your servers.** Jobs of repositories that you do not import are missing, and so is everything that is not a job.
- **How much CPU and memory the jobs need.** GitHub does not record it.
- **Anything about GitLab or GitHub Enterprise Server.** Only github.com is supported.

## Before you start in a company

The history has no accounts and no e-mail addresses in it, but it is still personal data, because it shows when somebody pushed. In Germany a works council probably has to agree first. [docs/token-and-privacy.md](docs/token-and-privacy.md) has what a data protection officer wants to know: what is saved, what never is, where, and how to delete it.

## State of the project

This is a young project by one person. Nobody else checks and approves its releases yet, and there is no promise of support or of answers within some time. The format of the saved history and of `runnerlab.yml` is meant to last: what you save today is what later versions calculate with. [CHANGELOG.md](CHANGELOG.md) says what changed.

| Page                                              | What is in it                                              |
| ------------------------------------------------- | ---------------------------------------------------------- |
| [report.md](docs/report.md)                       | every number and check of the report, `--json`, exit codes |
| [settings.md](docs/settings.md)                   | `runnerlab.yml`                                            |
| [daily-import.md](docs/daily-import.md)           | import every day with systemd or cron                      |
| [token-and-privacy.md](docs/token-and-privacy.md) | what is saved, the token, company proxies                  |
| [calculation.md](docs/calculation.md)             | the rules behind the numbers, each with its tests          |
| [architecture.md](docs/architecture.md)           | how the program is built, and [why](docs/decisions)        |
| [CONTRIBUTING.md](CONTRIBUTING.md)                | how to report a wrong number, how to work on the code      |
| [SECURITY.md](SECURITY.md)                        | how to report a security problem                           |

## Licence

[Apache-2.0](LICENSE). Copyright 2026 Simon Klimaszyk.
