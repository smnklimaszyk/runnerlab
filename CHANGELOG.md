# Changelog

## 0.1.0 (2027-01-02)

The first version. It saves the history of GitHub Actions and shows what was recorded. It gives no advice yet.

- `runnerlab import` saves the runs and jobs of repositories before GitHub deletes them. It can be stopped and repeated at any time.
- `runnerlab report` shows how long pull requests took, how many jobs ran at once, how long they waited before they started and when, and which jobs used most minutes. `--json` prints the same for scripts.
