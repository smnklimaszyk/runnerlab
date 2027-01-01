# Runner Lab: design

Version of 2026-12-29, approved by the owner on 2026-12-31. Sections 1 to 6 (without the settings at the end of 6), 9 and 15 to 17 say what is built and why; the rest is for those who build it.

| File beside this one | Content |
|---|---|
| `2026-12-26-runner-lab-rules.md` | the exact calculation; "rule 3.5" means a rule there |
| `2026-12-26-runner-lab-sources.md` | the official page behind every mark [D] |
| `2026-12-26-runner-lab-report-sample.html` | a working report of an invented company; open it in a browser. What it shows, in which order and how it answers are part of this design |
| `2026-12-26-runner-lab-report-sample-measured.html` | the report of the same company after it has measured its jobs, with slots of two sizes |
| `2026-12-26-runner-lab-report-sample-hosted.html` | the report of a company that has no servers yet and runs everything on GitHub's runners |

Marks: [T] tested in planning, [D] official documentation read, [J] judgement without evidence.

## 1 Why

GitHub-hosted runners are paid by the minute, so the bill grows with every pull request. Many companies therefore move to servers of their own, and then they guess: how many servers, how many slots (room for one job at a time; GitHub calls it a runner), what kind. Too few, and pull requests wait in a queue. Too many, and the servers stand idle.

Most of the answer is in data that every team already has. GitHub records when each job was ready, started and ended. Runner Lab keeps this history, replays the recorded jobs on other setups, and reports what each setup costs and how long pull requests would have taken with it.

| Person | Question |
|---|---|
| Team on GitHub-hosted runners | What do we need to move, what does it cost, do pull requests get slower? |
| Team with own runners | Add a server, switch one off, or leave it? |
| The person who pays | What do we get, what does it cost, how sure is this, how do we get out again? |

## 2 Decisions of the owner

| # | Decision | In this design |
|---|---|---|
| 1 | A command line tool that writes one HTML report. No web application, no GitHub Action | sections 4 to 6 |
| 2 | Release 1 serves teams with own runners and teams on GitHub-hosted runners only | the second group from version 0.4 on, with a wide range (section 6) |
| 3 | If the calculation does not match the past, the advice is withheld. No switch that shows it anyway. One exception: if only the minutes do not match, the report leaves them out and chooses the number of servers by how long jobs wait | rule 8.12 |
| 4 | An early 0.1 that saves the history and shows recorded facts, not announced | milestone 1 |
| 5 | Own servers plus GitHub-hosted runners at peak times are in release 1 | called *overflow* below. Shown as a possible saving, never recommended (17.1) |
| 6 | Runners started per job, or rented by the minute, are fully supported in release 1 | called *on-demand* below (16.4) |
| 7 | "What kind of slot" is answered as far as possible in release 1, so CPU and memory are measured | section 10. The answer needs weeks of measuring on the user's machines, and this part is called "preview" until three outside teams have used it, also at 1.0 |
| 8 | TypeScript | one exception, the measuring service (section 10) |
| 9 | Growth and a daily automatic import are in release 1. GitHub Enterprise Server and GitLab are not | the daily import is a page of instructions for systemd and cron, not a function of the tool |
| 10 | Announcement at 1.0 with everything. Finished parts come out quietly as 0.2, 0.3 and so on | section 15 |
| 11 | Apache-2.0. The tool stays free, no closed edition is planned | |
| 12 | Published by the owner personally | |
| 13 | Public statements about the company fleet used for testing: percentages only, no name, prices or job names | also in this text |
| 14 | If the calculation misses the agreed accuracy twice, Runner Lab stays a measuring tool without recommendations | section 15, "The proof", says what counts as missing it and what is left then |
| 15 | One branch and one pull request for all of release 1 | the versions are tags on this branch |
| 16 | Where the number of slots entered and the number seen in GitHub's data differ, the number seen counts, up to a difference of 15%. Above it the settings are probably wrong, and the advice is withheld | rule 5.3 and rules 7. If jobs hardly ever waited, or waited although slots were free, the record cannot show the number, and the number entered counts |
| 17 | Two slot sizes on one server are in release 1 | only where the memory that the jobs need is known. On today's servers at first a possible saving, on new servers perhaps the answer (section 6, rule 9.6) |
| 18 | The design documents are public from the first commit on | `docs/superpowers/specs/` |
| 19 | The copyright is the owner's, personally | `LICENSE`, README |
| 20 | `yaml` and `zod` are the only packages built into the program | section 12 |
| 21 | The name stays, and the repository stays under the owner's own account | the GitHub accounts `runnerlab` and `runner-lab` belong to others |
| 22 | The first version of the report was hardly usable. It is designed again as a tool to try setups with, not as a document to read | sections 4 and 6 |

## 3 Goals and limits

**Goals**

1. Answer what infrastructure, how many slots, what kind of slots, what a slot costs per hour, day, week and month, and how long pull requests with their test suite take with it, for all repositories together and for each one.
2. Show the trade: spend less and wait longer, or the other way round, and what each further server brings.
3. Every number can be traced to a numbered rule and carries its range and its origin.
4. If the history does not support an answer, the report says so and names what is missing.
5. A stranger gets the first report from the README alone. One person can maintain the project.

**Limits.** Runner Lab knows no server offers; it compares what the user enters. There is no input for a budget: in the report one moves along the numbers of servers and sees what each price buys. There is one answer for all listed repositories, because they share the servers. Beside it the report says from how many of these shared servers on each single repository meets its target. What one repository would need on servers of its own is calculated only if no other repository uses its servers today, or if its jobs run at GitHub: then list only this one (17.5). If others use the same servers, there is no advice until they are listed too; if the user does not know it, the advice is never fewer servers than today (rules 7 and 8.1). GitLab can follow without a rebuild, because only the folder `github/` knows GitHub and the archive already names the provider.

**Not in release 1:** GitLab, GitHub Enterprise Server, measuring on Windows and macOS. **Never:** a hosted service, telemetry, live server prices, forecasts with a date, figures about single people.

**It has failed if** a team changes its servers because of a wrong number that looked certain; if a token or company data leaks; if it needs administrator rights; or if it grows too large for one person.

## 4 Approaches

| Approach | For | Against | |
|---|---|---|---|
| Command line and one report file | data stays with the user, nothing to host, the file can be mailed and printed | no shared page that is always current | **chosen by the owner** |
| Web application that each team hosts | always current, shared | sign-in, updates, and a server that holds a token and company history, for a question that comes up a few times a year | |
| GitHub Action | nothing to install | no safe place for the history: caches can be read by everybody who can open a pull request, artifacts by everybody who can read the repository [D] | |

How the answer is found:

| Way | Result |
|---|---|
| Formulas from queueing theory | rejected. They assume that jobs arrive one by one; here one push releases dozens in the same second [T] |
| Average use of the slots | rejected. A fleet can be 31% busy and still have a long queue [T] |
| **Replay of the recorded jobs** | chosen. It follows the real order of jobs and the real peaks |

How the page shows it. The first version was a document to read. Four AI agents then built one working page each from the same numbers. Four others compared these and an improved version of the old page without knowing whose they were (sum of their places: 4 is the best possible, 20 the worst):

| Idea | Places | In the final page |
|---|---|---|
| A few setups side by side, as in a shop where one configures a computer | 6 | the answer that stays in its place; allowing more minutes with one button |
| **One chart that is the control** | 7 | the base, because it shows all numbers of servers at once, and because the target is set in the same picture |
| Cards that each answer one question | 15 | the questions of the person who pays, in their order; growth as a picture |
| The first version, improved | 16 | the small table with today and then; what was entered as a sentence; the first printed sheet |
| Servers as a stack that one pulls higher | 16 | servers drawn as blocks with their slots; buttons that name the price of the next step |

## 5 What it does

```
npx runnerlab demo                                   full report of an invented team, no token
runnerlab import acme/shop acme/api [--from] [--to]  download history and keep it
runnerlab import acme                                list the repositories and ask
runnerlab import --measurements <file, folder or ->  add measured CPU and memory
runnerlab report [--from] [--to] [--all] [--json]
```

- **import** loads the newest 14 days, then days 15 to 35, then the rest, oldest first, because GitHub deletes those next. A report is possible at any time. It prints the number of requests and the expected time first (20,000 runs take about five hours, because every run needs a request of its own), leaves a fifth of the hourly limit (at most 1,000 requests) to other tools, can be stopped and repeated at any time, and ends with its own error code if history was lost since the last import. The first import writes `runnerlab.yml` (rule 5.6); later ones never change it.
- **report** asks for what GitHub does not know (section 6), prints the answer in the terminal and writes one HTML file; `--all` prints every table too. It calculates the newest 20 complete working days and, for busier times, the busiest older period of 20 (rules 6.2 and 6.6); `--from` and `--to` set another period. `--json` is for scripts and agents.
- **Daily import:** a documentation page with a systemd timer, a cron line (nothing for Windows), and a way for a failed import to reach a person, because a token for an organisation expires after 366 days at the latest by default [D]. The token is in a file with mode 600, never in the command. The machine should not run jobs. A team without a machine that is always on runs `import` by hand once a month.

Since 1 October 2026 GitHub deletes runs after 90 days by default; private repositories can keep them for up to 400 days, public ones cannot [D]. History of years exists only in the tool's own archive. That is why 0.1 comes early, and why the first step of the README and the last line of every import say: "GitHub still has your runs since 12 December. In private repositories an organisation owner can keep more by raising the retention now (Settings, Actions, General). It counts only for new runs, and artifacts are then kept and billed longer too."

## 6 What the user sees

**The first report asks.** GitHub knows neither the servers nor their price. In a terminal, `report` asks for what is still missing, one line each. Enter accepts the value in brackets:

```
Jobs that must be green before merging
  acme/shop   [test, lint]
  acme/api    [ci]
Runners with the labels self-hosted, linux, x64
  Paid all day, or only while jobs run?               all day
  How many servers?                                   4
  Jobs at once on each of them?                       8
  Unchanged since when?                               [longer than this history]
  Do other repositories use them?                     [don't know] no
  Price of one server a month, without VAT, in €?     120
  Upkeep of all of them a month, your work, in €?     [don't know] 120
How long may a pull request take on a bad day?
  acme/shop, now 51 minutes                           [as now] 30
  acme/api, now 23 minutes                            [as now] 30
```

The answers go into `runnerlab.yml`, where everything can be changed, so nobody has to edit a file for a first answer. Machines that are paid only while they run, vendors, and slots of several sizes are entered in the file (rule 5.6).

**Terminal.** The same invented company, calculated with the prototype of the replay:

```
6 CI servers instead of 4

The fewest servers that keep even a bad day within your target of 30 minutes.
For 240 € more a month (2,880 € a year), pull requests wait 110 to 140 hours
less a month.

acme/shop                     today        6 servers
A bad day                    51 min     23 to 25 min
The usual pull request       21 min     19 to 20 min
Slots                            32               48
A month, with upkeep          600 €            840 €

A bad day is the second worst of 20 working days: 9 of 10 pull requests of
that day are done within this time, from the push to the last required job,
waiting included. Today was recorded, the rest is calculated. Another month
can be 10% slower or faster.

Servers   € a month   A bad day       0              30             60 min
   4 today      600   51 min                         |          o
   5            720   28 to 32 min                  ===
-> 6            840   23 to 25 min                == |
   7            960   22 to 23 min               ==  |
                                      o recorded   = calculated   | your target

First step. Rent one of the two new servers for a month: 8 slots, 32 threads
  and 128 GB, like yours.
How sure. In tests with invented teams, 9 of 10 still had enough servers a
  month later.
If you grow. With 50% more pull requests you need 7 servers.
Cheaper, not proven. 4 servers with 12 slots for 600 €: each runs 12 jobs at
  once instead of 8. To try it, measure the memory of your jobs, then change
  one server.

Open runnerlab-report.html to try other setups and prices, or run
runnerlab report --all to see every table here.
```

- Minutes run from the push to the end of the last required job (`doneWhen`), waiting included. A range is printed as it was calculated, in full minutes, the low end rounded down and the high end up. This printed range is also what is compared with the target, and amounts are rounded before they are compared (rules 0.3, 2.6 and 8.3). So everybody can check every "meets" and every "cheaper" with the numbers on the page.
- Today's setup counts as it was recorded, in the table, in the chart and in the choice. What the replay makes of the same servers is shown beside the record under "How sure" (rule 8.3).
- A range says what the calculation does not know about the past weeks, not how the next ones will be. How much another month can differ is said beside the answer: typically 10%, with a long queue 40% (rule 8.2).
- The page also shows what one slot costs an hour, a day, a week and a month. This compares servers with each other, not with GitHub: it counts every hour, also idle ones, and leaves out the upkeep (rule 10.3).
- A team that uses only GitHub-hosted runners gets this from 0.4 on, always marked "calculated", and as a wide range, because the speed of new servers is not known: 3 to 6 servers in the third sample. It is asked for the servers it could rent and their upkeep.
- **Slots of two sizes.** If only some jobs need much memory, a server can have a few large slots that take every job, and more small ones that take only jobs with little need. Runner Lab looks for this as soon as it knows what the jobs need. The company above measures its jobs (section 10) and finds that one of them needs 14 GB. 12 equal slots then no longer fit on its servers, but two sizes do. The first step in the terminal then costs nothing:

  ```
  First step. Divide one server into 5 large and 7 small slots, for ten
    working days.
  ```

  The label above the answer is then "Recommended if a free test fails", and below it stands: "Buy nothing yet: one server divided differently may show that 4 are enough." After the ten days a new report says whether that is so. If not, one of the two new servers is rented for a month.

  The slots have 14 and 6 GB, and four jobs get a new label: acme/shop test, acme/api test and 2 more. The page names them all.

  In this order: give the new label to all runners that its jobs may use, give it to these four jobs in place of today's labels, divide one server. Its small slots carry only the new label (`--no-default-labels`, otherwise GitHub adds `self-hosted`, `linux` and `x64` [D]), and every slot gets a memory limit. All other slots keep their labels beside the new one, so a job without it, forgotten or new, runs in a large slot. By the calculation this one server brings a bad day down from 51 to between 36 and 38 minutes; with so much waiting, a bad day in these ten working days can be 40% shorter or longer than that. Nothing is bought. To undo it, the old runners are started again; after 14 days GitHub has removed them [D], and they must be registered anew.

  From the day of the division the whole report starts anew, so keep the old file: the next recommendation comes after 10 working days (rule 6.2 and rules 7). It then judges the divided server by its own record and can recommend dividing the others.
- **On new servers** two sizes may be the answer. If the jobs ran on GitHub's runners, nothing has to be measured, because the size of those is known. The third sample shows such a team, with a quarter of its work on GitHub's runners with 8 cores. It gets 6 servers as the answer (3 are enough in the best case), each with 2 slots of 32 GB and 6 of 8 GB: 1,200 € a month instead of 1,780 € at GitHub. With slots of one size it would be 13 servers for 2,460 €, and the answer would be to stay at GitHub.

**Report file.** The three samples show it; open one and pull the white column. The answer is on the left. On the right is one chart that is also the control. Below, the setup in view is explained part by part.

- *Answer.* "6 CI servers instead of 4", drawn as blocks with their slots; the reason in one or two sentences, with the price a month and a year; a small table with today and then: a bad day, the usual pull request, the slots, the price; below it what "a bad day" means. Then one short note each: the first step, with the kind of server to rent, how sure this is, what growth would need, and a cheaper setup that is not proven. A first step that costs nothing comes before one that costs money, if it is known that the jobs fit (rule 8.5). Headline and table always show the answer, whatever somebody looks at, so a glance or a screenshot never tells a wrong number.
- *Other answers.* If today's setup is the answer, the page says "Recommended: change nothing" and "4 CI servers as today" or "GitHub's runners as today"; if one server divided differently may show that fewer are enough, "Recommended: keep your servers for now". If fewer servers than today are enough and save at least a tenth of the whole cost, upkeep included, it says "Enough for your targets", not "Recommended", and names the longer waiting: whether the saving is worth it is for the team to decide. Such a saving begins only when the contract of a server has ended, and the page says that too (rule 10.2). If they save less, the answer is to change nothing, and the page names them with the amount: "3 servers would too, but save only 120 € a month (1,440 € a year)." If nobody entered a target, the page says so, takes today's time with some reserve instead, never calls this "your target", and names the setup with little waiting (rule 8.4). If no setup meets the targets, it says how long the jobs alone take and which minutes would have to be allowed.
- *Chart.* One column for each number of servers, beginning one below the smallest of today, the answer and the best case: the minutes of a bad day above, the money below, the target as a line across. A filled mark meets the target, an open one misses it or can miss it. If the jobs run on own servers today, a dotted line is the time of a bad day without any waiting, which no server shortens. The heading says what the chart shows: "5 servers can miss your target, 6 meet it". What is far above the target runs out of the picture at the top and is given as a number; "57+" stands for 57 minutes or more. The best other setup, and GitHub if all jobs run there today, have columns of their own at the right. One pulls the white column, clicks another one, uses the arrow keys, or presses "Spend less" and "Wait less", which say beforehand what the next step costs and what it does to the minutes.
- *Looking* changes nothing. The parts below then show the first step, the risks, the days and the hours of the setup in view, with its name and the words "only looking", and one button leads back. While somebody reads further down, a narrow bar at the top keeps the setup in view, with its minutes, its price and two buttons for one server more or fewer. What is being read stays where it is, of two columns the left one, and there and back again ends where it began. The name of the setup leads back to the top of the page.
- *Target and prices* change the answer at once (rule 8.13). The target line can be pulled, with a finger at its label, or moved minute by minute with the arrow keys; its number can also be typed. A typed number counts after a short pause, with Enter, or as soon as something else is pressed. While something is pressed nothing moves, so what was pressed is what happens. Whoever finds a slower setup good enough says so with one button, "Allow 32 min in shop". The prices are part of a sentence: "A server costs 120 € a month, the upkeep of all servers (your work) 120 € a month." A number that makes no sense is refused with the reason, and the last good one stays. A target that is too tight becomes the lowest one that counts, and the page says why (rule 8.4). If the upkeep is unknown, its field is empty and the table says "A month, without upkeep". Every change can be undone, and a reload begins again with the numbers of the report. After a change of a target the page shows the lines for `runnerlab.yml`.
- *Below the chart,* each part with its finding as the heading: the first step in pictures, with the way back; how sure this is, with what tests showed, the recorded and the replayed minutes of every repository side by side (from four on, only of the one in view and the one that decides; if a test was skipped, its reason stands there instead of "The calculation matches what was recorded"), and what can go wrong; the other setups, which can be looked at like a number of servers, each calculated group with its mark (rules 7): "Calculated and compared with your past." or "Calculated, not compared with your past.", for own servers with the reason, for example "too few jobs waited in these weeks"; growth; the 20 days and the hours of the day; the repositories with their targets and the number of servers that each one needs. Closed at the end: every number of servers as a table, the jobs that use most minutes, slots per server, the numbers of the days, the basis.
- *No recommendation.* If a check of rules 7 leaves only recorded facts, there is nothing to choose. The headline names the reason, for example "Other repositories use your servers too". Beside it are the list of what was checked and the recorded values, below them the next step with its commands. No other number of servers appears anywhere on this page.
- *Only waiting times.* If just the minutes of pull requests do not fit the past, the page keeps its form but speaks of waiting: chart, table and target then mean the time within which 9 of 10 jobs get a slot on the worst day. This target is fixed, so it is printed as a sentence and cannot be changed (rule 8.12). Minutes of pull requests appear only as recorded values, and "How sure" shows where record and replay differ.
- *No servers yet.* The page says that pull requests can get slower, from which upkeep on the saving is gone, and what is left of it with GitHub's postponed charge. Growth shows GitHub's bill beside the servers.
- *Several groups of runners (pools).* The columns are the setups of rule 8.7, each with its numbers, for example "4 + 2".
- *Paper.* On A4 and Letter the first sheet is complete for the person who pays: the answer, the chart, what was entered, the first step, how sure it is, what growth needs and a cheaper setup. What can go wrong is on the second sheet. Paper always shows the answer, with the numbers that were typed last. It leaves out the controls and opens what is closed.
- *Without its script,* as in the preview of a mail attachment, the page is a finished report, with a second drawing of the chart for the width of a phone.

It works with mouse, finger and keyboard, on a phone, in light and dark, with large letters and with the high contrast of the operating system. What the chart shows is also there as words for a screen reader, and a sentence that is not true any more goes away. Nothing depends on colour alone. What somebody pulls follows the hand and comes to rest at the nearest column; whoever asks the system for less motion gets no animation. A real report adds what the samples leave out: numbers of servers until more bring almost nothing (the samples stop at nine), inputs for the other prices, one-off costs, where the time goes (running, waiting, blocked), a line below the answer if the busiest older month needed at least 15% more slots ("Busiest month. In September you would have needed 8 servers.", rule 6.6), and the result of every *data test*, that is a check whether history and settings fit together. The names of the jobs that use most minutes leave out what is in brackets, so that a matrix is one line. Never a date together with a time of day, because that would point at single people.

**Three forms of the page have not been drawn yet:** the one with waiting times only, which one team in eight gets (section 9); the one for several groups of runners; and the line that sums up more than five small repositories, in percent of their targets instead of minutes (rule 6.4). The owner sees all three before the plan of milestone 4 is approved.

**Settings.** (Not needed for the decision.) `import` writes names and labels, `report` the answers to its questions. As long as something needed is missing, the report shows recorded facts only (rule 5.6). What was guessed is a comment and counts once its `#` is deleted.

```yaml
# Contains prices. Do not commit it to a public repository.
version: 1
timeZone: Europe/Berlin
repositories:
  - name: acme/shop
    target: 30 min
    doneWhen: [test, lint]                     # jobs that must be green before merging
  - name: acme/api
    target: 30 min
    # doneWhen: [ci]                           guessed, delete the # if this is right
pools:
  - name: linux
    kind: fixed                                # paid all day, also a cluster that keeps its size | on-demand | vendor | github (its larger runners)
    labels: [self-hosted, linux, x64]          # or group: <runner group>
    servers: [{ from: 2026-06-01, count: 4 }]  # since when with these slots; only later days are used. Without `from`: longer than the saved history
    slotsPerServer: 8                          # slots of two sizes: `slots`, see below
    threads: 32
    memoryGb: 128
    price: { month: 120, setup: 0, monthsKept: 24 }   # without VAT
    sharedWithOthers: no                       # do repositories that are not listed here use these runners? no | yes: no advice until they are listed too | unknown: never fewer servers than today, below ten slots usually no advice
    selfHostedOnly: []                         # jobs that must stay on your servers, for example [deploy]; [] = none
    runnerNames: { ci-1: ["ci-1-*"], ci-2: ["ci-2-*"], ci-3: ["ci-3-*"], ci-4: ["ci-4-*"] }   # which runner is on which server
  - name: cloud
    kind: on-demand                            # paid from start to removal
    labels: [acme-cloud]
    maximum: 20                                # jobs at once (Actions Runner Controller: maxRunners), or none
    minIdle: 0                                 # ready in advance (minRunners), or { count: 5, days: Mon-Fri, from: "08:00", to: "18:00" }
    startupTime: measured                      # or 45 s
    idleTimeout: none                          # none = a new runner for every job
    slotsPerServer: 1                          # used only for the price
    threads: 4
    memoryGb: 16
    price: { hour: 0.136, step: second, spot: false }
    upkeepPerMonth: 40
compare:                                       # setups that do not exist yet
  - { name: new server, kind: fixed, replaces: [{ label: ubuntu-latest, workflows: [ci.yml] }], threads: 32, memoryGb: 128, price: { month: 180, setup: 0, monthsKept: 24 } }
  - { name: vendor X, kind: vendor, replaces: [{ pool: linux }], maximum: 100, startupTime: 15 s, threads: 4, memoryGb: 16, price: { minute: 0.005 USD, step: minute } }
hosted: { plan: team, allowance: 18 USD }      # per month, the part these repositories can use
priority: []                                   # only with a scheduler of your own: [{ mergeQueue: true }, { workflow: release.yml }]
upkeepPerMonth: 120                            # what the work on your servers costs you; unknown = the report says so
migrationCost: unknown
currency: { code: EUR, perUsd: 0.93, date: 2026-12-26 }
```

The file is written only by the `yaml` library, because job names can contain anything [T]. An unknown key is an error that names key and line.

If a server has slots of several sizes, `slots` takes the place of `labels` and `slotsPerServer`:

```yaml
    slots:                                     # one line for every size, with all labels that GitHub shows for these runners, a runner group as group:<name>
      - { perServer: 5, labels: [self-hosted, linux, x64, small], memoryGb: 14 }   # take every job. memoryGb: only if the slot has this limit
      - { perServer: 7, labels: [small], memoryGb: 6 }                             # take only jobs with `runs-on: small`
```

- *Unequal servers.* Servers that differ only in the number of equal slots can be one pool with the average (`slotsPerServer: 10.4`, also under `perServer`); if the report says that one server fewer is enough, give back the smallest. Servers with slots of other sizes, or at another price, are a pool of their own; if they are new, `servers` begins with `count: 0` on the first day of the others, otherwise the report starts anew (rule 6.2). Pools may share labels; then enter `runnerNames`, otherwise a wrong number in one of them is often not noticed (rule 2.8).
- *Slots that changed.* If the slots per server change, or jobs with over a fifth of the run time get other labels, delete the old entries of `servers` in this pool and begin with the day of the change. Do the same in a pool that takes over the jobs of a pool you give up. The report uses only the days after the newest start (rule 6.2); until 10 working days are complete it shows recorded facts only. If the record shows other numbers than the settings, it asks for the reason (rules 7).
- *The first divided server* is a pool of its own with `slots`, its `runnerNames` and `servers: [{ from: 2026-12-14, count: 1 }]`; the others lose these names and get `servers: [{ from: 2026-06-01, count: 4 }, { from: 2026-12-14, count: 3 }]`. Every pool whose runners got the new label has it under `labels`.
- *Likely mistakes* end with an error that says what to write instead: both forms in one pool, two lines with the same labels, the same runner names in two pools. The report asks about slots that together have more memory than their server, and names jobs that fit no pool.

## 7 Architecture

```
GitHub ──GET──▶ github/client ─▶ github/reduce ─┐
rows from servers ─▶ measured ──────────────────┴─▶ archive
                                                       │ github/map
                                                       ▼
runnerlab.yml ─▶ settings ─────────────────▶  core/evidence ──calls──▶ core/workload
                                                       │               core/replay, core/verify
command line only                                      ▼
─────────────────────────────────────────── result (versioned) ───────────────────────────
command line and page                                  │
targets, prices, upkeep ───────────────────▶  core/answer       choice, cost, sentences
                                                       │
                                                       ▼
                                                core/view ─▶ terminal, report.html, --json
```

| Folder | Job | May import | Compiled without |
|---|---|---|---|
| `core/contract.ts` | the central types | nothing | Node, browser |
| `core/thresholds.ts` | every threshold of the rules, with its rule number | nothing | Node, browser |
| `core/workload` | records to jobs, pushes and pools, measured rows to their jobs (rules 2, 5 and 12.6 to 12.8) | contract, thresholds | Node, browser |
| `core/replay` | runs a workload on a setup (rules 3) | contract, thresholds | Node, browser |
| `core/verify` | proves a finished replay, shares no code with it (rules 4) | contract, thresholds | Node, browser |
| `core/target.ts` | which target counts, and whether a row meets it (rules 8.3 and 8.4) | contract, thresholds | Node, browser |
| `core/evidence` | calculates the rows of the table, values, data tests, and what is billed: machine hours, minutes, jobs that decide (rules 6 to 9 and 11; 10.4 to 10.6 without money). It gets the targets, the billing steps, and of GitHub's runners the cores, the memory and the order by price (rules 5.11 and 9.2), but no prices, and calls `workload` once per period | core, but not `answer` or `view` | Node, browser |
| `core/answer` | chooses among the rows; cost, every sentence and every formatted number (rules 8.5, 8.13 and 10, and what needs a price in 8 and 11) | contract, thresholds, target | Node, browser |
| `core/view` | answer to terminal text, HTML and SVG; the only place that escapes names | contract, answer | Node, browser |
| `page/` | reads the inputs, keeps the setup in view, calls `answer` and `view` again and changes only what differs | answer, view | Node |
| `github/` | `client` (network), `reduce` (what is stored, rule 1.10), `map` (rules 1), `prices` (dated list) | contract, thresholds | browser |
| `measured/` | checks every measured row before it is stored (rule 12.5) | contract, thresholds | browser |
| `archive/` | reads, writes and merges files; does not know their meaning | contract | browser |
| `settings/` | `runnerlab.yml` | contract | browser |
| `cli/` | the only code that knows the sequence, the clock, the environment, processor cores and time zones | all | browser |
| `collector/` | awk program and systemd unit for servers, three workflow steps. Not part of the npm program | nothing | |

- **Compiler and lint enforce these boundaries.** One npm package with three TypeScript projects; core is compiled without Node and browser types. Lint also forbids `Date`, `Intl`, `Math.random` and inexact `Math` functions in core. Names from outside are keys only in a `Map`: a job called `constructor` ended a test report with an error [T].
- **State** is the archive and `runnerlab.yml`. Everything else is calculated again.
- **Only `core/answer` chooses among the finished rows,** in the terminal and in the page (rule 8.13). The page tells it which row is in view and gets the sentences for this row; that never changes the answer.
- **The page contains the finished report as HTML**, so it can be read and printed without its script. Of every row it holds one value per working day and repository and one per hour of the day, not jobs: a test page with 500,000 jobs failed in Safari's engine [T]. The samples have about 280 KB, a page with 40 repositories 590 KB [T].
- **The result** is plain JSON, with lists of pairs instead of a `Map`. It has a format version, and a *calculation version* that rises when the same input gives other numbers. A value is either a number with range and origin or the reason why it is missing, never `null`: `null <= 30` is true in JavaScript.
- **Time.** A replay of 50,000 jobs takes about 50 ms on one core, its proof 90 to 190 ms. A complete report with its proofs takes 1 to 2 s for 5,000 jobs and one pool [T] and, estimated from measured ratios, about 10 s for 30,000 jobs and three pools, and one and a half to two minutes for 100,000 jobs, three pools and four entries under `compare`, with 4 or 8 threads of an Apple M5 Pro. Pools that share jobs need at most about 230 more replays (rule 8.7), the search for slots of two sizes at most about 160 (rule 9.6); 160 replays take on one core at most 0.5 s for 5,000 jobs, 6 s for 30,000 and 16 s for 100,000 [T]. `core/evidence` gets a function that runs a list of replays: at first a plain loop, from milestone 5 on the command line spreads them over the processor cores.

```
runnerlab/
├─ README.md  LICENSE  CHANGELOG.md  CONTRIBUTING.md  SECURITY.md  AGENTS.md  CLAUDE.md
├─ docs/          architecture.md  calculation.md  report.md  settings.md  token-and-privacy.md
│                 measuring.md  daily-import.md  overflow.md  decisions/0001-….md
├─ src/           core/  github/  measured/  archive/  settings/  cli/  page/
├─ collector/
├─ examples/      invented team; recorded days of public projects, reduced and made unrecognisable
├─ test/          tests that need more than one folder; all others lie beside their code
└─ .github/workflows/   ci.yml  release.yml
```

## 8 Data and privacy

- **Archive:** compressed text, one JSON row per line, GitHub's own rows reduced to the fields below. A file is written under a temporary name, closed with a line count, named after its content (first 16 digits of its SHA-256), and never changed again; a file that does not fit its name is not read and is reported. Folders: `v1/<provider>/<host>/<repository id>/<month>/`, and `v1/servers/<month>/` for measured rows. It is kept in the data folder of the operating system, `RUNNERLAB_ARCHIVE` sets another place. Every import sets its top folder to rights 700.
- **Merging:** jobs by id over all files. For the same id a row with an end beats one without, then the higher `run_attempt`, then the later time of GitHub; never the time of a file. A later, poorer answer never removes anything. Two archives are merged with `cp -R other/. own/`: equal names mean equal content. A version that finds a folder newer than it knows ends with "please update". Two imports at once do no harm.
- **Completeness:** every import writes when it ran and which period it asked for. A period without such a line is "not read". Runs of the last 30 days are listed again, because they can be repeated that long.
- **Stored.** Of a run: id, run_number, run_attempt, workflow_id, path, event, status, conclusion, created_at, run_started_at, updated_at, and `push`, `branch`, `branchKind` (rule 1.10). Of a job: id, run_id, run_attempt, name, labels, status, conclusion, created_at, started_at, completed_at, runner_id, runner_name, runner_group_name, and our own measuring step. Of a repository: id, name, public or private.
- **Never stored:** accounts, e-mail addresses, commit ids, messages, titles, logs, other step names, tokens. Branch names only as a hash, which hides them from a reader, not from somebody who guesses.
- **It is still personal data.** Whoever has the Git history can match 90% of the push times to a person, for ever [T], and a run id leads to the person as long as GitHub keeps the run. Names of jobs, runners, labels and workflows are stored as GitHub returns them and can contain a person, a branch or a pull request number. In a German company with a works council the import itself probably needs its agreement (a hint, not legal advice). The documentation says all this first, on one page for data protection officers and works councils. To delete a month, delete its folder. As long as GitHub still has its runs, every later import also needs a `--from` after this month, otherwise it loads them again.

## 9 What is promised

On all recorded days of one company fleet the calculated number of slots was at most 20% off. For the invented company in section 6 that would be about one server. The calculated waiting time was that close on only about half of the days [T]. Therefore:

- **The answer is a number of servers,** as a range if the unknowns change it. We invented 1,178 cases whose best setup is known (overflow left out). Of 100 answers, 71 were the best one or cost at most 2% more, 27 were too expensive, typically by a fifth and mostly because the speed of other machines is not known, and 2 had too few servers [T]. Teams whose jobs need very different amounts of memory get the best one less often: 65% of 554 cases with measured own servers, 66% of 659 cases that replace GitHub's standard and larger runners (without slots of two sizes 58 and 63%); 1% had too few servers. Dividing today's servers is left out here, because it is only a possible saving: a team that follows it gets the best setup of all in 67% of the cases instead of 54%, and too few servers in 3% [T].
- **Minutes are always a range,** and it speaks about the recorded weeks. For 465 invented teams with the same load, the next month lay within 10% or 2 minutes of it for 79% of those without a long queue and for 37% of the others [T]. The report says so beside the answer.
- **The answer has no reserve.** The report says how sure the number is, and what one server more costs. What decides is how far a bad day stays below the target. Of 100 answers for invented teams, this many were still enough in a second month, rounded down [T]:

  | The target, compared with the high end of a bad day | less than 1.1 times | 1.1 to 1.2 | 1.2 to 1.4 | 1.4 and more |
  |---|---|---|---|---|
  | same load | 67 | 86 | 92 | 98 |
  | 20% more pull requests | 42 | 67 | 83 | 93 |
  | one server more, same load | 91 | 94 | 96 | 99 |
  | one server more, 20% more pull requests | 84 | 91 | 96 | 99 |

  Of all answers together 85 of 100 were still enough, with 20% more pull requests 70. In the first sample it is 30 minutes against 25, so 1.2 times. Where the number was not enough, a bad day was typically 9% over the target, with more pull requests 14%. Answers that still leave a long queue (a bad day of more than 1.5 times what it would be without any waiting) have less room to grow: with 20% more pull requests 37, 58, 67 and 82 of 100 were still enough, with the same load 69, 80, 88 and 97. The page uses these numbers for them.
- **Every setup carries one of three marks** (rules 7): *compared with your past*, which was checked on today's servers only; *calculated, not compared with your past*; or *withheld*, with the reason and the next step. Even with right entries one team in a hundred gets no advice, one in thirty after the first divided server or a change in the number of servers, and one in seven with a new runner name for every job, because the pause between two jobs cannot be measured then. One in eight gets a number of servers but no minutes, one in seven with two to six repositories, one in four with new runner names, one in three with many spare servers [T; GitHub starts jobs late there as often as its status page reports].
- **The strength of the advice follows from the mark,** from "add one server" to "move one workflow for two weeks and compare its jobs with the report" (rule 8.5).

For one or two cheap servers "rent one more for a month and look" is often the honest answer, and so it is for a team with three or four slots in all, because there the data tests notice little (16.7). Runner Lab pays off for larger or expensive fleets, for the choice between GitHub's runners and own ones, and for the question whether runners are the problem at all [J].

## 10 Measuring CPU and memory

GitHub offers no such values [D]. Both ways are optional (rules 12).

- **Own Linux servers:** a service that watches from outside. It changes no runner, needs no network and no special rights, and cannot fail or block a job. It is written in awk, the one exception from TypeScript, because every usual Linux server already has it; Node would have to be installed, and the Node inside the runner's folder can be changed by jobs.
- **Machines with one job each:** three visible steps in the team's own workflow, no third-party action. `Actions: read` is enough to read the values.
- In a test server it counted 20.1 s for 20 s of work and 505 to 520 MB for 500 MB held [T]. It has never run beside a real runner.
- It also shows jobs that are missing in GitHub's records, and so a repository the user forgot to import.

## 11 Overflow: GitHub's runners behind own servers at peak times

GitHub has no such fallback of its own [D]. A team that wants the calculated result needs a small job that decides where the following jobs run. Release 1 contains one documentation page with one example workflow and its traps, not an action to maintain. The two most important traps: never store a token that can administer runners; and the token of a workflow sees only its own repository [D], so on servers that several repositories share the decision is often wrong. The calculation contains this (rule 3.10), but no overflow for servers with slots of two sizes or for pools that share many jobs. The page is published only after the example ran in a private test repository with one own runner: slot free, all slots full, request fails, pull request from a fork. The first advice on the page is the simplest: always send a few job names to GitHub, which needs no such job.

## 12 Technology

| Choice | Reason | Rejected, and its best argument |
|---|---|---|
| TypeScript 7.1, strict; Node 24 or newer | the team's language; the same choice and cost code runs in terminal and page | Go: one program file without Node |
| Files, no database | a million jobs: 37 MB; merging two archives is a copy [T] | SQLite: free queries |
| `yaml` (ISC) and `zod` (MIT), bundled; arguments with Node's `parseArgs` | settings with comments; one schema for type, check and editor help; both are maintained and have no dependencies and no install script | JSON settings without any dependency |
| Page in plain TypeScript with own SVG | one choice, a few inputs, four simple charts; the prototype needs no library [T] | React with a chart library: hover and axes for free |
| esbuild; Vitest, fast-check, Playwright; Oxlint, Prettier; pnpm | one bundler, known test tools | `node:test`; more checking tools |
| Own GET-only client of about 150 lines | easy to see that it can only read | Octokit: handles limits and retries |

The npm package has no runtime dependencies and no install script. Bundled packages are listed with their licences.

Node itself can fail: version 26.13.1 ended abruptly in its own garbage collection in 6 of 155 runs of a small test program that had waited some seconds for its input, and in none of 240 other runs [T]. Such an end costs one run and never the history, because a file of the archive is complete or not there (section 8). CI therefore also runs the packed package with the oldest and the newest supported Node.

## 13 Quality, security, release

**Tests of the calculation**

1. One hand-made case per numbered rule, named after it.
2. `verify` on random cases, with a count of how often each rule occurred; `verify` itself on results that were broken on purpose, one per rule.
3. Exact values from queueing theory for simple queues.
4. Round trip: an invented company runs on a known fleet, its history is written as GitHub would report it, the tool predicts other fleets and is compared with the truth.
5. Recorded days of public projects. Commits and branches are numbered and all times moved by the same secret number of whole weeks before the first commit. What is compared is servers, value and cost of each row, never text or HTML. Company data never enters the repository, CI or an issue.

**Every push is checked by:**

- types, lint and tests;
- the packed package, installed, and `demo` run on Linux, macOS and Windows, with the oldest and the newest supported Node;
- equal answers in terminal and page for 200 random prices and upkeeps, one of them compared with a complete new report;
- every number that the page prints or says aloud, calculated a second time from the data alone by a program without code of the page, in hundreds of random situations for every sample company; before a release each of these numbers is made wrong once, and this test must notice it;
- the page with a fixed list of hostile names, opened from disk in three browser engines: used with a mouse, a finger and the keyboard alone, also in the moment after a number was typed, after a reload, and when the browser did not report the end of a press, at a width of 360 px, with doubled text and without its script; its contrast in light and dark; its first printed sheet on A4 and Letter;
- the chart drawn without a browser for all sample companies, every setup in view and many widths: no word on top of another, every mark at its minutes and on its side of the target;
- the measuring service with known loads, restarts and attacks in three versions of awk;
- the three measuring steps in a job whose default shell is Python and whose default folder does not exist;
- the generated documentation: up to date.

**Token.** Only `import` uses a token: `GH_TOKEN` or `GITHUB_TOKEN`. Without one it offers, in a terminal only, the login of `gh` for github.com. It warns that this login can also write, asks every time, and reads the login again when GitHub refuses it, because the login expires after some hours [D]. Recommended rights: `Actions: read` and `Metadata: read`. The token is never an argument and never written. It is checked for spaces and line breaks before the first request, because Node prints a malformed token in its error [T]; a test searches all output for a test token, well-formed and malformed. Only GET, only https://api.github.com. A redirect keeps the token only if scheme, host and port stay the same; any other is refused. Every request names the API version `2026-03-10`; the HTTP status `410` ends the import with "GitHub no longer serves this version of Runner Lab, please update".

**Page.** Every `<` in the data is written as `\u003c`. The policy is `default-src 'none'; script-src 'sha256-…' 'sha256-…'; style-src 'sha256-…'; base-uri 'none'; form-action 'none'`, without `style` attributes. The first of the two scripts is one line: it says that scripts run, and only then the controls appear. In print the page margin is 0 and the space around the text belongs to the page itself, so that Chrome, Edge and Firefox leave out their header and footer, which would show the path of the file and with it an account name [T]. The page allows for two habits of the browsers [T]. A press can end without the browser hearing of it, for example under a menu of the system, and Safari's engine then reports the next press as a movement. Firefox fills a drop-down after a reload with what was chosen before, so the page switches that off.

**News without telemetry.** Version and date in every output, a hint when the version is older than 90 days, security advisories, npm deprecation. Dependabot alerts are on, and GitHub's default rule that dismisses some alerts for development packages is off [D], because the two bundled packages count as such.

**Release.**
- One branch `release-1` with one draft pull request to `main` from the first commit on. Version tags on this branch start `release.yml`; GitHub runs it although the branch is not merged [D].
- Two jobs on GitHub-hosted runners without cache. The first builds, tests and packs, and has no rights. The second has only `id-token: write`, runs no code of the project and puts the file on npm as *staged*.
- The owner builds the tag again on the owner's own computer, compares the unpacked files with the staged ones, and approves with a second factor. Only then is it public [D].
- No npm token is stored at GitHub. npm connects only an existing package with a workflow, and the connection expires if nothing is published through it within 2 days [D]. So the owner stages and approves 0.1.0 by hand, connects the package on the day of the next release, and forbids tokens and direct publishing.
- Workflows run on `push` of a version tag and on `pull_request` only, with empty default permissions and actions pinned to a commit, never on own runners. New versions of packages enter the lock file after 7 days at the earliest. Until a second person can approve, the README says that there is only one.

**Support.** The repository is already public, with nothing but a README. `SECURITY.md` names GitHub's private reporting. The README promises neither support nor fixed times.

## 14 Documentation

README with the first report as a tutorial and a section "What it cannot tell you". `docs/architecture.md` (this section 7, kept current), `docs/calculation.md` (the numbered rules, each linked to its test), `docs/report.md` (every figure of the report, the fields of `--json` and the error codes, generated from the types), `docs/settings.md` (generated from the schema, with a table that translates the settings of the usual autoscalers), `docs/token-and-privacy.md`, `docs/measuring.md` (with a section on slots of two sizes: labels, memory limits, the first server and the way back, command by command), `docs/daily-import.md`, `docs/overflow.md`, and `docs/decisions/` with one page per decision and its best counter-argument. Every page comes with the version that needs it, not at the end. `AGENTS.md` has at most 80 lines: commands, boundaries, word list, where the rules are, what the code does not show. `CLAUDE.md` only includes it. These design documents stay as they were approved; from 0.1 on the pages named here are what counts, and `AGENTS.md` says so. `CONTRIBUTING.md` asks for the number of the rule, the calculation version and a hand-made case with every report of a wrong figure, never for an archive or a report file.

## 15 Milestones

All on the one branch. The approval of this design covers the design only: every milestone gets a plan of its own that the owner approves before it starts, and nothing is pushed or published without the owner's word. AI agents write the code, another one that did not write it reviews it, and the owner tries it with a short test guide. Each milestone except the second ends with a version tag.

| | Content | Done when |
|---|---|---|
| 1 | **0.1 History and facts.** Types, `github/`, archive, settings (with slots of several sizes from the start, so that the format does not change later), of `core/workload` only what rule 5.6 and recorded facts (rule 6.7) need, `import`, `report` with recorded facts in the terminal and as `--json` (it asks only for the jobs that must be green), daily import. The history saved during planning is converted once, on the owner's computer, by a script that is not published | killed at 200 random moments, the archive equals an undisturbed import; the test token appears nowhere; a stranger gets the report from the README alone |
| 2 | **Proof.** Replay, `verify`, evidence for own servers, also with slots of several sizes and with pools that share jobs, how much a full server slows down its jobs. Then the thresholds are frozen and the tool is tried on fleets and days it has never seen | the proof below is passed. After two failures decision 14 applies |
| 3 | **0.2 Own servers.** The questions of section 6, table, recommendation, cost, slots per server, in the terminal | every refusal has a test; three outsiders get from `import` to the recommendation without opening a file, and can repeat it, the price and one risk after two minutes |
| 4 | **0.3 Report file** as in the samples, `demo` | same answers as the terminal; three browser engines, no request; three people who see the page for the first time find out without help what one server fewer costs in minutes, change the target, and name the first step |
| 5 | **0.4 Hosted, vendors, machines per job,** new servers with slots of two sizes | the cost of a recorded month equals the real GitHub bill within 1%; the known maximum of a public project is found; the steps for two sizes ran once in the private test repository: a job in each size, one over its limit, the way back |
| 6 | **0.5 Overflow and growth,** with the example workflow | the example ran in a private test repository |
| 7 | **0.6 Measuring and kind of slot,** two sizes on today's servers, as preview | one week on one real server: 90% of the rows find exactly one job; for a runner whose service stops after every job, processor time agrees within 5% with what systemd reports at the stop; no failed job, and the service stays within the limits of rule 12.2 |
| 8 | **1.0** Outside teams, complete documentation, merge, announcement | the tool shows three teams its table, and two use it for a decision. If fewer than five teams take part, the owner decides whether 1.0 is announced without them |

If the work stops after any of them, what is there is useful. Contact with outside teams starts at 0.1, because they need history.

**The proof.** From the recorded waiting the tool calculates, for one day at a time, how many slots a fleet must have had (the data test "replay fits, waiting" in rules 7). GitHub's record shows how many really worked. One attempt goes like this:

1. *Fleets.* Three are written down with their settings before the first calculation: the company fleet with at least 10 days nobody has looked at, and two public fleets with at least 7 slots and 5 such days each, one of them never used in planning. A day stays new as long as only its recorded facts (rule 6.7) and the number of its jobs that waited were calculated; both are needed to choose the fleets. A day counts only if at least ten jobs, and at least a tenth of all, waited over a minute longer than a start usually takes (rule 5.3). Without waiting there is nothing to compare. The tool gets only what an ordinary user can enter. If too few public fleets qualify, fleets of outside teams take their place, each calculated on the team's own computer.
2. *Passed* if all three hold:
   - in each fleet the calculated number is at most 15% off on at least 4 of 5 days;
   - ten histories are made incomplete on purpose: one repository, or one workflow for pull requests, with 15 to 25% of the run time is taken out, and `sharedWithOthers` says `no`. At least 8 of them are refused. The ten are written down beforehand too and come from fleets of ten slots or more, if needed from others than these three;
   - every history is refused if the number of slots entered is at least 20% above or below the number that worked.
3. *A fleet whose complete history is refused* proves nothing, because its team would get no advice either. It is replaced by the next fleet of a list that was written down beforehand. A second refusal in the same attempt means that the attempt has failed.
4. *After the first failure* rules and thresholds may be changed once. The second attempt runs on other days nobody has looked at.
5. *After the second failure* there is no table of other setups and no recommendation. What stays: history, recorded facts with charts, the bill of the recorded minutes, and the measuring of CPU and memory. The owner then decides about 1.0 and the announcement.

In a simulation with 359 invented fleets a correct tool passed one attempt in 98% of the cases and failed twice in fewer than one of 1,000; if the runners of all three fleets get a new name for every job, it is 78% and 5% [T]. A public project whose workflow file limits the jobs of a matrix (`max-parallel`) is calculated as well; if the tool finds another limit than the file has, rule 2.2 is corrected, without effect on decision 14. Thresholds of parts the proof does not touch (on-demand, overflow, measuring, slots of several sizes) may change later. The company fleet is calculated on the owner's computer by a script that prints percentages only.

**What exists from planning.** Prototypes of replay, `verify`, recommendation, page and measuring service, the programs that invent teams, and the list of days already looked at are in a private folder of the owner. The prototype of the page there also has the forms that are in no sample here: change nothing, keep for now, fewer servers, move to a vendor, no target, no answer, no recommendation, one repository, forty repositories and 24 servers. The programs that invent teams and the test cases move into `test/` in milestones 2 and 3, after a search for company data. The product is written new and compared with the prototypes.

**Effort.** Not estimated, because nothing in planning gives a basis for it. The plan of each milestone names its size before it starts, and the owner can stop or cut there. Three things take their time whatever the effort: new days for the proof, if the saved ones are not enough (milestone 2), one week of measuring (milestone 7) and the pace of the outside teams (milestone 8).

| Needed from the owner | For |
|---|---|
| the complete run history of the company fleet, saved before GitHub deletes it | the proof (milestone 2) |
| `release-1` as default branch of the repository until 1.0, because Dependabot looks only at the default branch [D] | from the first commit on |
| a personal npm account with a second factor, a look whether the name `runnerlab` is free, and for the first upload `npm login` on the owner's computer (valid for two hours [D]); a token is never needed | 0.1 |
| a look at the three forms of the page that have not been drawn yet (section 6) | before the plan of milestone 4 |
| people: one stranger for the README; three outsiders for the test of two minutes; three others for the page; five teams that use the tool, three of them also the measuring service | 0.1; 0.2; 0.3; from 0.1 on |
| every release by hand: build, compare, approve with the second factor. Seven until 1.0, then at least four a year, because copies older than 90 days warn their users | from 0.1 on, without end |
| one month's GitHub bill and the history of the same month | milestone 5 |
| a private test repository and two own runners on one Linux server | milestones 5 to 7 |
| one busy CI server for one week | milestone 7 |
| if possible, somebody who knows statistics and reads the rules | before the thresholds are frozen |

## 16 Weak points

1. The thresholds in the rules were chosen on recorded days of one unusual company fleet, on small public fleets and on invented teams.
2. Teams without own runners get a calculation nobody can confirm from their past, and the speed of the new servers is unknown.
3. Own servers plus GitHub at peak times (*overflow*, decision 5): no real history confirms the calculation, and two teams that had such a rule gave it up.
4. Runners started per job (*on-demand*, decision 6): the calculation was compared with only 90 minutes of one real project.
5. How much a full server slows down its jobs was measured on one company fleet; three days of one public project point the same way. Above the highest load ever seen every forecast is a guess.
6. The measuring service was tested with simulated runners, never beside a real one.
7. If the user forgets a repository with under a tenth of the work, the tool seldom notices it (10 of 190 cases). In two recorded pools with 3 or 4 slots it noticed only 2 of 300 cases, even with 15 to 25% of the work missing [T]. The settings therefore ask whether other repositories use the runners. With slots of two sizes a wrong split of the right total, 2 and 6 instead of 3 and 5, is noticed if runner names are used again; if every job gets a runner with a new name, 139 of 292 such cases stay unnoticed [T]. If pools share jobs and `runnerNames` do not tell the pool, two thirds of the numbers that are 20% wrong in one pool stay unnoticed too [T]. A `max-parallel` in a workflow file that is at least as large as the number of slots cannot be seen in the record at all.
8. Release 1 is large for one person.
9. Others are close. Billet, another open-source project, already replays exported GitHub history in its own test code, and more than one project holds the same data and could add a replay soon. Runner Lab must not claim to be the first.
10. Slots of two sizes were calculated only for invented teams, and the memory limit was tried only with a simulated runner. Of all setups with two sizes that a report would show, one in 15 had too few servers on today's servers, one in 9 on new ones that replace them and one in 23 on new ones that replace GitHub's runners; with one size it is one in 29, 15 and 38 [T]. GitHub does not say which of several free runners gets a job; in one public project it looked nearly random. If it always took a large one first, 30 instead of 21 of 450 setups would have too few servers [T]. A job that starts one process per processor core may need more memory on a server with 32 threads than on the runner it comes from [D].

## 17 Choices of the planner, open to objection

**These change what a team is told:**

1. Overflow, more slots per server than ever ran there, slots of two sizes where today's servers have none yet, and machines that the cloud may take back are shown as possible savings, never recommended. Moving jobs from today's own servers to GitHub or a vendor is the answer only if the settings name the jobs that must stay (`selfHostedOnly`). `report` does not ask for them, so without this entry a cheaper setup there is shown but not recommended, and the report names the missing entry (rule 8.5).
2. With two sizes the jobs that fit a small slot get the new label, not the jobs that need a large one. A forgotten label then costs waiting but no failed job (rule 9.6). On a job with much run time it costs more than the division brings: if acme/shop test lacks the label, a bad day takes 80 to 99 minutes instead of 25 to 27; today it takes 51 [T].
3. A setup is recommended if its whole printed range meets the target. Nothing is added for the next month, and so the number is still enough a month later in only 8 of 10 cases (section 9). If 10% had to be left to the target, it would be 9 of 10, for about 8% more servers [T]. The cheaper answer was chosen, because the report names the price of one server more. Another kind of runner has to be at least 10% cheaper, because its speed is not known.
4. Without a target in the settings, today's pull request time with some reserve counts as one, and the report says so. The answer is then never more servers, even with a long queue, unless today's servers do not keep up at all; the headline also names a setup with little waiting (rule 8.4).
5. There is one answer for all repositories that share servers, and the one that needs the most decides. For a single one the report says how many of the shared servers it would need, not what servers of its own would cost (section 3).
6. One working day in 20 may miss the target, in a shorter period none (rule 6.3), and the user cannot change this. In the sample, allowing no such day takes 7 servers instead of 6, allowing two takes 5. Where only waiting times can be shown (one team in eight, section 9), the target is the planner's: on every day 9 of 10 jobs get a slot within 10 minutes, or as fast as today if that is slower. The 10 minutes are a judgement without evidence, and the user cannot change them (rule 8.12).
7. A target closer than 20% to the time without any waiting is raised (rule 8.4). In the sample 22 minutes count as 26.
8. The conditions of the proof, and what is left if it fails twice (section 15).
9. After a change of the slots per server the report starts anew and recommends again after two weeks (rule 6.2). Calculating older days with the older slots needed several special rules.
10. The page shows every calculated setup as completely as the recommended one, also those that miss the target. Which one is in view changes neither the recommendation nor the headline. More minutes can be allowed with one button; they are then the target, and the same rules choose again.
11. `report` asks questions instead of sending the user to a file. It never offers the number of slots that it saw in the record as an answer: the check whether settings and record agree would then compare the record with itself.
12. The terminal shows what the first screen of the page shows, with the same sentences. All tables stand in the page or behind `--all`.
13. For fewer servers than today the page says "Enough for your targets" and not "Recommended", because it would trade the waiting of a team for money. If they save less than a tenth of the whole cost, upkeep included, the answer is today's setup (rule 8.5).
14. Today's setup is judged by its record, not by its replay. If the record meets the target and only the replay does not, the answer is to change nothing, with a warning and a new report after a month. That was so in 24 of 1,395 invented cases, and in 17 of them the next month missed the target [T]. The other way would tell a team to buy a server although its own record shows no need.
15. Without a recommendation the page shows the record and the next step, and no other number of servers, not even as a guess. This also holds until ten working days are complete.
16. Every repository must keep its own target, also a small one, and is judged in minutes. A bad day of a repository with few pull requests depends on few of them, so small repositories can ask for a server more. Only more than five very small ones, with fewer than about 150 pull requests in the period, are judged together (rule 6.4). In invented companies with 40 repositories, judging every one by itself would have taken 16% more servers than this rule [T].

**These concern the project:**

17. Versions 0.x are tags on the open branch, because decisions 4, 10 and 15 exclude each other otherwise. The proof comes after 0.1: 0.1 is useful whatever it says, and collects the days it needs.
18. No promise of support and no fixed times, also not for security reports. One duty stays: a version older than 90 days warns its users, so the owner has to publish at least four times a year, without end.
19. Left out on purpose: a scheduled GitHub workflow for the import (no safe place for the history), a command that exports an "anonymous" archive (it would not be anonymous), a price per saved hour (a saved hour is the sum of several hundred waits that each got some seconds shorter, so nobody gets it back in one piece), three or more sizes of slots as a proposal, two sizes on machines rented per job, a split that the user chooses for a new server, two sizes together with overflow (at least 10% cheaper for 15% of the teams, but 13% of all such setups had too few servers [T]), overflow for pools that share many jobs, different sizes by day and by night, and naming slow servers.

**Left to the builder:** names and split of files inside the folders, internal data structures, the exact wording of sentences as long as they keep their meaning, the order of work inside a milestone.

## 18 How this design was checked

By more than 100 AI agents, each with one task, among them a software architect and specialists for statistics, security, GitHub's platform and the design of user interfaces. No human expert has read it yet.

| What | Result |
|---|---|
| Research: GitHub's interface, prices, statistics, other projects, one real fleet | 8 agents; 3 more compared their claims with the sources |
| Design | three drafts independent of each other, nine critical reviews of the one made from them, four specialists for overflow, on-demand machines, measuring and the size of a slot |
| Six rounds of review of the text by changing readers | 374 findings. The reviewers marked 33 of them as blocking; 39 more could have led to a wrong number or wrong advice. All are corrected |
| Slots of two sizes, added after these rounds and therefore the least tested part | rules by four specialists; three rounds of review with 90, 242 and 28 findings, 10, 5 and 0 of them blocking, and three checks of the last changed words and numbers with 24 more, one of them blocking. All are corrected |
| Replay and `verify` (rules 3 and 4), written several times from the text alone | a program written from the last text agrees with an older one in over a million random cases; with slots of two sizes in 925,000 more. `verify` found all of 42 million results that were broken on purpose. This tests the rules, not the forecasts |
| Reading the record (rules 2, 5 and 7) | With complete data 4 of 5 recorded pools pass. Of 613 invented teams with equal slots 584 pass and 1 is refused, of 920 with slots of two sizes 876 and 11; if every job gets a runner with a new name 514 and 71, 756 and 131. The others can hardly be tested, because their jobs seldom waited; "order known" is left out. With 15 to 25% of the work missing 2,639 of 2,791 are refused, in two recorded pools with 3 or 4 slots only 2 of 300 |
| Recommendation (rules 8 and 10) | 1,178 invented cases with a known best setup and 1,213 whose jobs need very different amounts of memory, results in section 9 |
| Who gains from two sizes (rule 9.6) | if the jobs need very different amounts of memory: at least one server less in 45% of 1,244 invented cases with measured own servers of 64 GB, in 15% of 562 with 128 GB and in 2 of 215 with 256 GB, the median saving is then 22 to 23% of the cost; in 69% of 827 cases where new servers replace GitHub's standard and larger runners, the median saving is then 29% |
| The way of section 6: divide one server, run the report again after ten working days | followed word by word for 128 invented companies with two repositories. The number of servers named at first met its targets in the four weeks after in 28 of 35 companies, and in 54 of 93 where a job had been ended at its memory limit meanwhile; the second report named a sufficient one in 81 of 95 |
| The page of section 6, designed again on 29 December | five working pages compared by reviewers who did not know whose they were (section 4). The final page was then reviewed five times: twice by four agents in the roles of the person who pays, an engineer, a designer and a specialist for accessibility (two of the first four were cut off before the end), and three times by four or five agents who checked the rules, the text for the builder, the page as the owner reads it, its design and its language. 341 findings, 8 of them blocking, none in the last two reviews. What changed after the fifth review was read twice more by others, seven agents, of whom four were cut off before the end; their notes were used: 18 findings, three of them serious, none blocking. The two readings that were cut off were finished by the author on 31 December: one small finding, in a form of the page that is in no sample. All are corrected, and rules 0.3, 5.6, 6 to 8, 10, 11 and 13 changed with them |
| Numbers, sentences and drawings of the page | a second program, written from the rules, agrees in 1,134,000 comparisons. A third one, written by agents from the text of the rules alone and later adapted to its last two changes, agrees for 180,000 random inputs in every answer, target, minute, amount and verdict and in the sentence on how sure the answer is. A fourth one, written by the last reader of the rules, agrees in 150,000 cases more, 32,000 of them at the limits of a rule. All numbers that the page prints or says aloud were calculated again from the data alone, 198 kinds of comparisons and 1.87 million single ones in random situations, without a difference. To test this test, each of the 1,261 places where the program works out a number was made wrong once: all 547 that change a word on the page were noticed. In 13,118 drawings of the chart no word is on top of another, and all 110,922 marks are at their minutes. 2,266 checks with mouse, finger and keyboard in Chrome and 16,800 random actions passed, the most important ones also in Safari's engine and in Firefox. In 2,541 tries with mouse, finger and keyboard on every kind of page, and in 1,234 more in the other two browsers, a button pressed right after a number was typed did what it was pressed for. Never tried: a real screen reader, a real phone, people who see the page for the first time, and the three forms of the page that have not been drawn |
| The next month (section 9) | 465 invented teams with seven targets each and the same load, 474 with 20% more pull requests: 6,572 answers |
| Several repositories (rules 6.4 and 7) | 7,200 invented companies with three targets each and 2,520 with two, with 2 to 40 repositories, for the way of judging, 640 for the test "order known" |
| The marks [T] and [D] | 134 compared with the test or the source: 108 right, 23 corrected, 3 without an official source and confirmed only on saved records |
