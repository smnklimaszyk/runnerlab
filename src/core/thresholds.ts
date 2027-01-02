// Every threshold of the calculation, with the number of its rule in docs/calculation.md.

/** 1.4: GitHub's own machines have runner ids from here on. */
export const GITHUB_RUNNER_ID = 1_000_000_000
/** 1.6, 1.7: so many percent of the jobs of a run, or of the runs of a list, may be missing if GitHub counts more than it shows. */
export const HIDDEN_PERCENT = 2
/** 1.7: a filtered list of runs ends after so many rows, without an error. */
export const LIST_END = 1000
/** 1.7: if more runs of a list than this are missing, and too many percent, the import ends with exit code 1. */
export const HIDDEN_RUNS = 10
/** 1.10: the runs of one commit within this time, in ms, belong to one push. */
export const PUSH_TIME = 120_000
/** 1.10: an import reads so much more than it writes, in ms, so that pushes do not depend on where it begins. */
export const READ_BEFORE = 3_600_000
/** 2.4: a job cancelled within this time, in ms, after a failure in its run was cancelled because of it. */
export const AFTER_FAILURE = 120_000
/** 2.6: GitHub gives the jobs of a cancelled run so much time to stop, in ms. */
export const TIME_TO_STOP = 300_000
/** 2.6: so long, in ms, the workflows that a branch ran tell which ones a push should have started. */
export const BRANCH_TIME = 604_800_000
/** 2.6: a run began late if its first job was created so much later than the push, in ms. */
export const LATE_START = 600_000
/** 2.6: a workflow can only be new if one of its first so many runs is saved. */
export const FIRST_NUMBER = 2
/** 2.6: the first so many pushes tell when a workflow file was added. More are needed to tell that it was deleted. */
export const SOME_PUSHES = 10
/** 2.6: a name in doneWhen is unknown if more than half of so many newest pushes should have had it, but did not. */
export const NEWEST_PUSHES = 10
/** 5.6: only so many of the newest pushes are looked at for the guess of doneWhen, because jobs get new names. */
export const GUESS_PUSHES = 100
/** 5.6: jobs that ran in at least so many percent of these pushes are guessed to be required. */
export const GUESS_PERCENT = 90
/** 5.6: runner names that differ only in their last part are guessed to be on one server, for at most so many servers. */
export const MOST_SERVERS = 50
/** 6.1: the value of a day is this percent value of the times of its pushes. */
export const DAY_PERCENT = 90
/** 6.1: days with fewer pushes are put together with the next ones. */
export const DAY_PUSHES = 30
/** 6.2: working days in a period. */
export const PERIOD_DAYS = 20
/** 6.2: so many complete working days say how many pushes are usual, because a company can be closed for weeks. */
export const USUAL_DAYS = 40
/** 6.2: a day with fewer than the usual number of pushes ÷ this does not count. Weekends with so many are named. */
export const LOW_DAY = 3
/** 6.2: below this usual number of pushes no day is left out, and no weekend is named. */
export const LOW_DAY_FROM = 3
/** 6.3: with fewer values, or fewer working days than a period has, none is left out. */
export const ALL_COUNT_VALUES = 5
/** 6.3: from so many values on two are left out. */
export const TWO_LEFT_OUT = 29
/** 6.3: for so many further values one more is left out. */
export const ONE_MORE_VALUES = 10
/** 6.7: a longer time than this, in ms, was no wait for a runner. GitHub ends a job that has waited 24 hours for one. */
export const LONGEST_WAIT = 90_000_000
/** 7, history complete: so many percent of the run numbers of a workflow on a day, or of all in the report, may be missing. */
export const MISSING_PERCENT = 2
/** 7, history complete: a workflow or repository with fewer pushes per working day than this is quiet. A gap with fewer missing runs is short. */
export const QUIET_RUNS = 0.5
/** 7, history complete: whether something is quiet is judged over at least so many working days. */
export const QUIET_DAYS = 10
/** 7, history complete: whether nobody worked in a repository before its first saved run is judged over at most so many working days: GitHub keeps runs for 90 days if nobody chose another time. */
export const KEPT_DAYS = 64
/** 7, history complete: runs that an import read at most so much later, in ms, had not been deleted before. */
export const IN_TIME = 345_600_000
/** 7, enough days: so many complete working days are needed for later advice. */
export const ENOUGH_DAYS = 10
/** 7, required jobs known: so many pull requests of a repository must count. */
export const ENOUGH_PUSHES = 10
