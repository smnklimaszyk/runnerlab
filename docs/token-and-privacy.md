# Token and privacy

- [For data protection officers and works councils](#for-data-protection-officers-and-works-councils)
- [What is saved](#what-is-saved)
- [Where it is saved](#where-it-is-saved)
- [Deleting](#deleting)
- [The token](#the-token)
- [What the program asks GitHub](#what-the-program-asks-github)
- [Company proxies and certificates](#company-proxies-and-certificates)

## For data protection officers and works councils

**The saved history is personal data.** It contains no e-mail address, no commit, and no account, except in the name of a repository that belongs to a person. But it has the second in which somebody pushed, and whoever also has the Git history of the repository can find out for most of these times who it was. As long as GitHub keeps a run, its number leads to the person as well. GitHub's names of jobs, runners, labels and workflows are saved as they are, and can contain a person or a branch.

**Whose data.** That of everybody who starts a workflow in these repositories: by a push, by a pull request, also from a fork, or by hand. So it can be about people who do not work for you.

**Purpose.** To find out how many CI runners a team needs, from the times at which jobs were ready, started and ended. The report shows numbers per repository, per job name, per day and per hour of the day, never per person. In a repository in which only one person works, though, every number is about this person. On a day with a single pull request, the time of this day is the time of this one. With `--all` it also shows the weekends.

**Legal basis.** This is a decision of your company. This page can only say what the program does.

**Where it goes.** Nowhere. The history lies in one folder on the computer on which the import runs. The program sends no data about its use, does not look for updates, and talks only to `api.github.com`.

**How long.** Until you delete it. The program never deletes anything of the history by itself. A report without `--from` and `--to` needs the newest 40 working days that are complete. Older months are only of use if you want to look back. So decide on a period, and [delete](#deleting) older months by hand.

**A longer retention at GitHub.** The README recommends to raise it, up to 400 days, and the import repeats this. GitHub then also keeps for longer what this program never saves: accounts, logs and artifacts. If an import runs every day, the history is complete without it. So decide both together.

**If a person asks for their data, or to delete it.** The files name nobody, so with them alone nobody can tell which rows are about this person. As long as GitHub still has the runs, it can [list those of one account](https://docs.github.com/en/rest/actions/workflow-runs#list-workflow-runs-for-a-repository), and their ids are the ones in the files. After that only a comparison of the times with the Git history is left. A month or a repository can be deleted, a single row cannot: a file without one of its rows counts as damaged, and the next import reads the runs of its days again.

**Who can see it.** Whoever can open this folder, its backups, or a report that somebody saved. The messages of a daily import, in the journal of systemd or in a mail of cron, have names of repositories and the addresses of some runs. The [token](#the-token) of the program can also download logs and artifacts, which the program never does.

**In Germany** an import probably needs the agreement of the works council where there is one, before the first import and not only before a report, because a technical system then holds data about when people work. This is a hint, not legal advice.

## What is saved

| Of        | Fields                                                                                                                                                                                                                                                            |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| a run     | `id`, `run_number`, `run_attempt`, `workflow_id`, `path` (the workflow file), `event`, `status`, `conclusion`, `created_at`, `run_started_at`, `updated_at`, and four fields made by the import: `push`, `branch`, `branchKind`, `jobs`                           |
| a job     | `id`, `run_id`, `run_attempt`, `name`, `labels`, `status`, `conclusion`, `created_at`, `started_at`, `completed_at`, `runner_id`, `runner_name`, `runner_group_name`, and the name of its last step that begins with `runnerlab/`, which a later version will use |
| an import | when it ran, which time it read, the id, the name and the visibility of the repository, and `hidden`: how many runs GitHub counted, but did not show                                                                                                              |

`push` is the id of the first run of the same push. `branch` is the beginning of a SHA-256 of the name of the branch and the id of the repository, or of the fork, in which it is. This hides the name from somebody who reads the files, not from somebody who tries out names. `branchKind` says whether it is the default branch or a merge queue. `jobs` is only there if GitHub perhaps did not show all jobs of the run ([rule 1.6](calculation.md#16-runs-without-their-jobs)): how many it counted, `0` if it showed none of the last attempt, or `null` if the import got no list.

Characters that nobody sees are taken out of all names, because they could change what a terminal shows. Some emojis consist of several ones with such a character between them, so they fall apart.

**Never saved:** accounts, e-mail addresses, commit ids, commit messages, titles, pull request numbers, logs, names of other steps, variables, tokens.

`runnerlab.yml` has the names of repositories, jobs and runners. The result of `report --json` has the same names and the numbers of the report, but no ids and no time of a single run.

## Where it is saved

| System  | Folder                                                    |
| ------- | --------------------------------------------------------- |
| Linux   | `$XDG_DATA_HOME/runnerlab`, or `~/.local/share/runnerlab` |
| macOS   | `~/Library/Application Support/runnerlab`                 |
| Windows | `%LOCALAPPDATA%\runnerlab`                                |

`RUNNERLAB_ARCHIVE` sets another folder. On Linux and macOS every import sets the rights of the folder so that only its owner can open it (700). If a disk does not allow that, the import ends with a message that begins with `Cannot write`. Then take another folder. It does not look at access lists that somebody has added to the folder. On Windows it changes no rights: the usual folder lies in your profile, which other users cannot open. The files are not encrypted, and they are part of the backups of this computer.

They are compressed text with one row per line, and the version of Runner Lab in the last one. So you can look into them:

```sh
gunzip --stdout "$HOME/.local/share/runnerlab"/v1/github/github.com/*/2026-12/*.jsonl.gz | head
```

Files are only added, never changed. Only a damaged one gets another name, with `.damaged` at the end, after its runs were read again. It still has rows in it, and you can delete it then. To put the histories of two computers together, copy the content of one folder into the other: files with the same name are the same.

## Deleting

**Change or stop the daily import first.** GitHub still has the runs of the last weeks or months, and the next import would bring back what you have deleted.

The folders are named after the id of the repository and the month in UTC: `v1/github/github.com/<id>/2026-12/`. The lines `read` in the files say which id belongs to which name. A repository of which no import has read a whole day can have none. On Linux:

```sh
find "$HOME/.local/share/runnerlab/v1" -name '*.jsonl.gz' -exec gunzip --stdout {} + | grep -o '"repository":{[^}]*}' | sort -u
```

- **One month:** delete the folder of this month in every repository. As long as GitHub still has runs of this month, give every import a `--from` with the second day of the next month or later, for example `--from 2026-12-02` if you deleted 2026-11. The second day, because the folders are months in UTC, and `--from` is a day of your time zone. Runs of the deleted month that were repeated later are then missing in the next month too. When GitHub has no runs of this month any more, leave out the `--from` again. If you keep older months, the first import without it says once that runs were deleted on GitHub, and ends with exit code 3, because it cannot know that it was you.
- **One repository:** delete the folder with its id, and take the repository out of the daily import and of `runnerlab.yml`.
- **All of it:** delete the whole folder, `runnerlab.yml` and the file with the token, and [revoke the token](https://github.com/settings/personal-access-tokens) at GitHub.

Think of the copies too: backups of the computer, and reports that somebody saved.

## The token

Only `import` needs a token. It reads `GH_TOKEN`, or `GITHUB_TOKEN` if there is none. The token is never an argument of a command, because other users of a computer can see these. It is never saved and never printed, and is taken out of every error message.

**Permissions.** A [fine-grained token](https://github.com/settings/personal-access-tokens/new?name=Runner+Lab&actions=read&metadata=read) with `Actions: read` and `Metadata: read`, only for the repositories that you import. Its owner must be the owner of these repositories: the organisation, or you if they are your own. Whoever has this token can also download the logs and artifacts of these repositories, but not read their code or change anything. Runner Lab never asks for logs or artifacts. A classic token works too, but for private repositories it needs the scope `repo`, which may also write.

**Approval.** An owner of the organisation has to approve such a token first, unless this was switched off or the token belongs to an owner. Until then it reads only public repositories, and GitHub answers as if a private one did not exist.

**Expiry.** GitHub proposes 30 days. Organisations allow 366 days at most, or what an owner has set. After that every import fails with exit code 1 and says why, so [make sure that somebody hears of it](daily-import.md#when-an-import-fails).

**Single sign-on.** If an organisation demands it for a classic token, the message of the import has the link that authorises the token.

**The login of `gh`.** If there is no token and somebody sits at the terminal, the program asks whether it may use the login of GitHub's own command line tool. It asks every time, because this login may also write. The program itself only reads.

## What the program asks GitHub

Only `GET` requests to `https://api.github.com`, one after another:

| Request                                                                | For                                                                               |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `/repos/{owner}/{repo}`                                                | the id, today's name and the default branch                                       |
| `/repos/{owner}/{repo}/actions/runs`                                   | the list of runs                                                                  |
| `/repos/{owner}/{repo}/actions/runs/{run_id}/jobs`                     | the jobs of a run                                                                 |
| `/repos/{owner}/{repo}/actions/runs/{run_id}`                          | whether GitHub still has a run, only if it does not find its jobs                 |
| `/repos/{owner}/{repo}/rules/branches/{branch}`                        | which checks the rules demand before merging, once for the first `runnerlab.yml`  |
| `/orgs/{org}/repos`, `/user`, `/user/repos`, `/users/{username}/repos` | the list of repositories, only for `import` with an owner instead of a repository |

A redirect to another address is refused. GitHub allows 5,000 requests an hour for all tools of a person together. The program stops at 1,000 left and goes on in the next hour. `report` sends nothing.

## Company proxies and certificates

Node, which runs the program, uses a proxy only if you say so:

```sh
export NODE_USE_ENV_PROXY=1
export HTTPS_PROXY=http://proxy.example.com:8080
```

If the message of a failed import mentions a certificate, your company probably opens encrypted connections on their way. Node then needs the certificate of the company, from a file or from the operating system:

```sh
export NODE_EXTRA_CA_CERTS=/etc/ssl/certs/company.pem
export NODE_USE_SYSTEM_CA=1
```

One of the two lines is enough. The second one needs Node 24.6 or newer. These are [variables of Node](https://nodejs.org/api/cli.html#environment-variables). Whoever runs such a proxy can read the token.
