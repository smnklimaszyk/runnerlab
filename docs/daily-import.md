# Import every day

GitHub deletes runs. An import every day saves them in time, and later versions of Runner Lab need this history to give advice.

The command is always the same, for the first import, for the daily one, and after a failure:

```sh
runnerlab import acme/shop acme/api
```

It asks GitHub for what is new, and looks once more at the runs of the last 32 days, because people can repeat a run for 30 days. That is one request for every run that is new or has changed, and for every one that came without jobs. Runs that were cancelled early have none, so after a first import the next one can have hundreds of these.

Write out every repository. `runnerlab import acme` asks which ones you want, and at night nobody answers. So a new repository has to be added to the command too. If you forget one that is in `runnerlab.yml`, the import names it: at once if it was never imported, otherwise after 30 days. If a repository no longer exists, take it out of the command and of `runnerlab.yml`.

If a repository gets a new name, every import says so, but this is no problem yet, so cron sends no mail. Use the new name in the command and in `runnerlab.yml`, because the old one only works until another repository gets it. Then the import reads that one in its place. It says so and ends once with exit code 1, but only if it had read yours while that still had the old name. If the token may not see the other one, every import leaves it out and ends with exit code 1.

If no import runs for longer than GitHub keeps your runs, those in between are lost for ever. The report leaves out their days. The next import says it too, but only of runs that are newer than your first import. So if the first one was stopped, let it go on soon.

## Where

On a computer that is always on and whose disk is backed up. Once GitHub has deleted a run, your copy is the only one.

- Not on a server that runs your CI jobs: a job could read the token and the history.
- Not in a workflow on GitHub's runners: they keep no files.
- If you have no such computer, do an import by hand once a month. That is enough as long as GitHub keeps runs for 90 days.

Use one account for all of it: the import, `runnerlab.yml` and the report. In these examples it is an account of its own with the name `runnerlab`, on Linux. [On a Mac](#on-a-mac) some of it is different.

**If you already have a history,** for example on your own computer, take it along after step 1 [below](#before-the-first-day). Make the new folder with `sudo mkdir -p /home/runnerlab/.local/share/runnerlab`. Copy what is in [the old one](token-and-privacy.md#where-it-is-saved) into it, and `runnerlab.yml` into `/home/runnerlab`. Then `sudo chown -R runnerlab: /home/runnerlab` gives both to the new account, and the next import goes on from there.

## Before the first day

1. Install Runner Lab on this computer, for all users, and make the account:

   ```sh
   sudo npm install --global runnerlab
   sudo useradd --create-home --shell /bin/bash runnerlab
   ```

2. Become this user, and save the token in a file that nobody else can read. GitHub proposes that a token ends after 30 days. Take one that ends as late as your organisation allows, at most after 366 days, and note this day in a calendar. The second command waits for the token: paste it and press Enter. It is not shown:

   ```sh
   sudo --login --user runnerlab
   (umask 077; read -rs GH_TOKEN; echo "GH_TOKEN=$GH_TOKEN" > ~/.runnerlab-token)
   ```

3. Do the first import by hand, in the home folder of this user. It can take hours, and it writes `runnerlab.yml` there:

   ```sh
   (set -a; . ~/.runnerlab-token; runnerlab import acme/shop acme/api)
   ```

4. `exit` brings you back to your own account.

## With systemd

`/etc/systemd/system/runnerlab.service`:

```ini
[Unit]
Description=Save the history of GitHub Actions
Wants=network-online.target
After=network-online.target

[Service]
Type=oneshot
User=runnerlab
WorkingDirectory=/home/runnerlab
EnvironmentFile=/home/runnerlab/.runnerlab-token
ExecStart=/usr/bin/env runnerlab import acme/shop acme/api
```

`/etc/systemd/system/runnerlab.timer`:

```ini
[Unit]
Description=Save the history of GitHub Actions every day

[Timer]
OnCalendar=05:17
Persistent=true

[Install]
WantedBy=timers.target
```

`Persistent=true` makes up for a day on which the computer was off. Then:

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now runnerlab.timer
sudo systemctl start runnerlab.service
sudo journalctl --unit runnerlab.service --since today
```

The third command imports at once, so that you see now whether everything is right. These two files alone tell nobody if an import fails later: [see below](#when-an-import-fails). If systemd does not find `runnerlab` or `node`, because they are not in `/usr/bin` or `/usr/local/bin`, add a line like `Environment=PATH=/opt/node/bin:/usr/bin` under `[Service]`.

## With cron

`crontab -e` as the user `runnerlab`:

```sh
MAILTO=you@example.com
PATH=/usr/local/bin:/usr/bin:/bin
17 5 * * * . "$HOME/.runnerlab-token" && export GH_TOKEN && runnerlab import acme/shop acme/api > /dev/null
```

Problems go to the error output, so cron sends a mail only if there is one. This needs a computer that can send mail.

## On a Mac

Take your own account, so step 1 is only `npm install --global runnerlab`, and leave out `sudo --login` in step 2. A Mac has no systemd, but it has cron, with three differences:

- `PATH` needs the folder of the program. `which runnerlab` says where it is, with Homebrew for example in `/opt/homebrew/bin`: `PATH=/opt/homebrew/bin:/usr/bin:/bin`.
- What falls into the sleep of the Mac is left out. Nothing is lost by that, because the next import reads what is missing. But choose an hour at which the Mac is mostly awake.
- Mails of cron stay on the Mac, where nobody reads them. So take [the sign of life](#when-an-import-fails).

## When an import fails

One failed import does no harm, because the next one reads what is missing. A token that expired three months ago does: what GitHub has deleted since then is gone. So somebody has to hear of it.

**The surest way is a sign of life:** a monitoring service that expects a call every day and tells you if it does not come, for example [Healthchecks](https://healthchecks.io) or a push monitor of [Uptime Kuma](https://github.com/louislam/uptime-kuma). It also notices when the computer is off. With systemd, one more line under `[Service]` calls it after every import that worked:

```ini
ExecStartPost=-/usr/bin/curl --fail --silent --show-error --max-time 10 --retry 3 --output /dev/null https://example.com/the-address-of-your-check
```

The hyphen before the path means that an import still counts as done if only this call fails. With cron, put `&& curl …` with the same options behind the import.

**A mail from systemd,** if the computer can send mail: add `OnFailure=runnerlab-failed.service` under `[Unit]`, and write `/etc/systemd/system/runnerlab-failed.service`:

```ini
[Unit]
Description=Tell somebody that an import of Runner Lab failed

[Service]
Type=oneshot
ExecStart=/bin/sh -c 'journalctl --unit runnerlab.service --lines 20 --no-pager | mail -s "Runner Lab: import failed on %H" you@example.com'
```

The message of the import says what to do. The [exit codes](report.md#exit-codes) tell the cases apart:

- `1`: GitHub did not answer, or it does not accept the token, for example because it has expired. After a pause of GitHub the next import goes on from there. A token has to be replaced: [renew it](https://github.com/settings/personal-access-tokens), which gives it a new text, and repeat step 2 [above](#before-the-first-day). If only one of several repositories could not be read, for example because it was deleted, the others are saved, and the last line names it. If it is gone for good, take it out of the command and of `runnerlab.yml`. If GitHub did not show the jobs of single runs, the message names up to five of them. There is nothing to do then, because the next import asks again. The same is true if GitHub did not show many runs of a list.
- `2`: the command is wrong, or there is no token.
- `3`: everything that GitHub shows is saved, but some runs were deleted on GitHub before this import listed them. Imports come too seldom, [the retention](../README.md#first-of-all-raise-the-retention) is too short, or one of your workflows deletes runs: let it keep them for at least a week.

## See the report

As the same user, in the same folder:

```sh
sudo --login --user runnerlab runnerlab report
```

A new version comes with the same command as the first one, `sudo npm install --global runnerlab`. The history and `runnerlab.yml` stay as they are.
