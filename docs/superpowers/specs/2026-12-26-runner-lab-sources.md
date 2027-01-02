# Runner Lab: official sources

Part of the design of 2026-12-26. It gives the page behind every mark [D] in the rules and the design, and behind some facts without a mark. A plain number is a rule, § a section of the design. All pages were read on 26 or 27 December 2026. They change without notice, so the builder reads them again before writing code against them.

**Without an official source,** seen only in saved records of public projects: the copies in a partial re-run (1.1), the meaning of a job's `created_at` (1.2), and the range of ids and the group name of GitHub's own runners (1.4).

## Reading the record

| Used in | Fact | Page |
|---|---|---|
| 1.2 | A repeated attempt has a start time of its own (`run_started_at`) | <https://github.com/github/rest-api-description> |
| 1.3 | A job without a runner has no `runner_id` | <https://github.com/github/rest-api-description> |
| 1.5 | Labels do not distinguish upper and lower case | <https://docs.github.com/en/actions/how-tos/manage-runners/self-hosted-runners/apply-labels> |
| 1.5 | A job can name a runner group without any label | <https://docs.github.com/en/actions/how-tos/manage-runners/larger-runners/use-larger-runners> |
| 1.6 | A waiting run can be cancelled before it begins, so it has no jobs | <https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency> |
| 1.7 | Filtered lists of runs end at 1,000 rows | <https://docs.github.com/en/rest/actions/workflow-runs> |
| 1.8 | The headers of an answer are the right source for the number of requests left; 5,000 requests an hour | <https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api> |
| 1.10 | Mergify names the branches of its queue `mergify/merge-queue/…` | <https://docs.mergify.com/merge-queue/rules> |
| 1.10 | Trunk names them `trunk-merge/…` | <https://docs.trunk.io/merge-queue/getting-started/configure-ci-status-checks> |
| 1.10, 2.6 | The events `merge_group`, `pull_request`, `pull_request_target` and `push` | <https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows> |
| 2.2 | `max-parallel` limits the jobs of one matrix that run at once | <https://docs.github.com/en/actions/reference/workflows-and-actions/contexts> |
| 2.4 | `cancel-in-progress` cancels the older run when a newer one comes | <https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency> |
| 2.4 | After a failure GitHub cancels the other jobs of the same matrix; nothing is said about other jobs | <https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax> |
| 2.8 | A runner must have all labels of the job | <https://docs.github.com/en/actions/how-tos/manage-runners/self-hosted-runners/use-in-a-workflow> |
| 1.4, 9.2 | The label of a larger runner is its name, which its owner chooses | <https://docs.github.com/en/actions/how-tos/manage-runners/larger-runners/use-larger-runners> |
| 1.4, 9.2 | Cores and memory of the larger runners | <https://docs.github.com/en/actions/reference/runners/larger-runners> |
| 5.3 | The labels of a recorded job are those of `runs-on` in the workflow file, not those of the runner | <https://docs.github.com/en/rest/actions/workflow-jobs> |
| 5.6 | The required checks of a branch can be read with `Metadata: read` | <https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens> |
| 7 | The states of a job | <https://docs.github.com/en/rest/actions/workflow-jobs> |

## Behaviour of runners

| Used in | Fact | Page |
|---|---|---|
| 3.2, 10.8 | Standard runners of all labels share one maximum: Free 20, Pro 40, Team 60, Enterprise 500 jobs; fewer for macOS | <https://docs.github.com/en/actions/reference/limits> |
| 3.4 | Nothing is said about the order of waiting jobs | <https://docs.github.com/en/actions/reference/runners/self-hosted-runners> |
| 3.6 | A job for own runners is cancelled after 24 hours in the queue | <https://docs.github.com/en/actions/reference/limits> |
| 3.7 | Actions Runner Controller wants `minRunners` + the jobs assigned to it, at most `maxRunners` | <https://docs.github.com/en/actions/how-tos/manage-runners/use-actions-runner-controller/deploy-runner-scale-sets> |
| 3.10, §11 | The token of a run sees only its own repository | <https://docs.github.com/en/actions/concepts/security/github_token> |
| 8.1 | Jobs on the runner with one processor (`ubuntu-slim`) end after 15 minutes | <https://docs.github.com/en/actions/reference/runners/github-hosted-runners> |
| 8.5 | GitHub warns against own runners for public repositories | <https://docs.github.com/en/actions/reference/security/secure-use> |
| 9.2, 9.3 | Size of the standard Linux runner: 2 cores and 8 GB in private repositories, 4 and 16 GB in public ones | <https://docs.github.com/en/actions/reference/runners/github-hosted-runners> |
| 3.5, §16 | Nothing is said about which of several free runners gets a job | <https://docs.github.com/en/actions/reference/runners/self-hosted-runners> |
| 9.6, §6, §14 | A runner registered with `--no-default-labels` has only the labels it is given | <https://docs.github.com/en/actions/how-tos/manage-runners/self-hosted-runners/use-in-a-workflow> |
| §14 | Labels are changed in the settings page or by the API, not with the `config` script; for runners of an organisation only by an owner | <https://docs.github.com/en/actions/how-tos/manage-runners/self-hosted-runners/apply-labels> |
| §6, §14 | GitHub removes an own runner that was not connected for more than 14 days | <https://docs.github.com/en/actions/how-tos/manage-runners/self-hosted-runners/remove-runners> |
| §14 | `runs-on` stands in the reusable workflow, not in the job that calls it | <https://docs.github.com/en/actions/reference/workflows-and-actions/reusing-workflow-configurations> |
| §14 | Actions Runner Controller: several labels per scale set since version 0.14.0 | <https://github.blog/changelog/2026-03-19-actions-runner-controller-release-0-14-0/> |
| §14 | systemd: `MemoryMax=` ends a program of the service that goes over it | <https://www.freedesktop.org/software/systemd/man/latest/systemd.resource-control.html> |
| §14 | systemd: with `OOMPolicy=continue` the service then goes on | <https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html> |
| §14 | A Docker container gets its memory limit with `--memory` | <https://docs.docker.com/engine/containers/resource_constraints/> |
| §14 | A Docker container has a control group of its own | <https://docs.docker.com/engine/containers/runmetrics/> |
| §16 | Jest starts as many processes as the machine has processor cores, less one | <https://jestjs.io/docs/cli> |
| §11 | A job for an own runner waits until one is free; there is no way over to GitHub's runners | <https://docs.github.com/en/actions/reference/runners/self-hosted-runners> |

## Cost

| Used in | Fact | Page |
|---|---|---|
| 10.4 | Azure charges full minutes only and rounds down | <https://azure.microsoft.com/en-us/pricing/details/virtual-machines/linux/> |
| 10.5 | Prices by system, cores and architecture; every job is rounded up to a full minute | <https://docs.github.com/en/billing/reference/actions-runner-pricing> |
| 10.5 | Monthly allowance: Free 12, Pro and Team 18, Enterprise Cloud 300 USD, on Team and Enterprise also for larger runners; standard runners are free in public repositories, for GitHub Pages and for Dependabot | <https://docs.github.com/en/billing/concepts/product-billing/github-actions> |
| 8.1, 10.5 | The larger runner with 2 cores and 8 GB exists for Linux only | <https://docs.github.com/en/actions/reference/runners/larger-runners> |
| 8.1, 10.5 | Up to 1,000 jobs at once on larger runners | <https://docs.github.com/en/actions/reference/limits> |
| 10.7 | The charge for own runners is postponed; public repositories stay free, and the allowance is used up first | <https://github.com/resources/insights/2026-pricing-changes-for-github-actions> |

## Measuring

| Used in | Fact | Page |
|---|---|---|
| §10 | GitHub's own figures are run times, queue times and failures, not processor or memory | <https://docs.github.com/en/actions/concepts/metrics> |
| 12.3 | The worker of a job is started by the listener | <https://github.com/actions/runner/blob/main/src/Runner.Listener/JobDispatcher.cs> |
| 12.4 | `memory.peak` contains the file cache | <https://docs.kernel.org/admin-guide/cgroup-v2.html> |
| 12.6 | The name of the service contains the name of the runner | <https://github.com/actions/runner/blob/main/src/Runner.Listener/Configuration/ServiceControlManager.cs> |
| 12.7 | The name of a step may use values of earlier steps | <https://docs.github.com/en/actions/reference/workflows-and-actions/contexts> |

## Data, token and retention

| Used in | Fact | Page |
|---|---|---|
| §4 | Whoever can open a pull request can read the caches of the base branch | <https://docs.github.com/en/actions/reference/workflows-and-actions/dependency-caching> |
| §4 | Whoever can read the repository can download its artifacts | <https://docs.github.com/en/actions/how-tos/manage-workflow-runs/download-workflow-artifacts> |
| §5 | Since 1 October 2026 the retention setting also covers runs | <https://github.blog/changelog/2026-10-01-actions-retention-now-covers-checks-runs-and-statuses/> |
| §5 | Retention of 90 days by default, 1 to 90 for public and 1 to 400 for private repositories; a change does not count for older runs | <https://docs.github.com/en/organizations/managing-organization-settings/configuring-the-retention-period-for-github-actions-artifacts-and-logs-in-your-organization> |
| §5 | A longer retention can raise the bill for storage | <https://github.blog/changelog/2026-08-27-actions-retention-will-cover-checks-workflow-runs-and-statuses/> |
| §5 | By default an organisation accepts fine-grained tokens of at most 366 days | <https://docs.github.com/en/organizations/managing-programmatic-access-to-your-organization/setting-a-personal-access-token-policy-for-your-organization> |
| §8 | A run can be repeated for 30 days | <https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs> |
| §13 | `Actions: read` is enough for runs and jobs, `Metadata: read` for the list of repositories | <https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens> |
| §13 | The login of `gh` expires after hours | <https://docs.github.com/en/github-cli/github-cli/authenticating-with-github-cli> |
| §13 | An API version that is no longer supported answers `410` | <https://docs.github.com/en/rest/about-the-rest-api/api-versions> |

## Release and security

| Used in | Fact | Page |
|---|---|---|
| §13 | A pushed tag starts a workflow, also from a branch that is not merged | <https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows> |
| §13 | A staged package is public only after an approval with a second factor | <https://docs.npmjs.com/staged-publishing> |
| §13 | npm connects a workflow only with a package that exists | <https://github.blog/changelog/2026-10-02-npm-staged-publishing-now-supports-creating-new-packages/> |
| §13 | A new connection between npm and a workflow expires after 2 days without a publish | <https://docs.npmjs.com/trusted-publishers> |
| §13 | Dependabot dismisses some alerts for development packages by default in public repositories | <https://docs.github.com/en/code-security/concepts/supply-chain-security/dependabot-auto-triage-rules> |
| §13, §15 | Dependabot looks at the default branch | <https://docs.github.com/en/code-security/concepts/supply-chain-security/dependabot-alerts> |
| §13 | `style` attributes are blocked by the policy of the page | <https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/style-src> |
