# 8. Everything stays on the user's computer

2026-12-26

**Decision.** No server of ours, no telemetry, no search for updates. The program talks to `api.github.com` and to nobody else.

**Why.** The history shows when people work and what a company builds. Nobody should have to trust us with it, or ask a data protection officer about us before trying the tool.

**The best argument against it.** We do not learn how many people use it, which systems it fails on, or that somebody still uses a version with a mistake. So every report has the version and its date, and one that is older than 90 days says so. For the rest we depend on people who write an issue.
