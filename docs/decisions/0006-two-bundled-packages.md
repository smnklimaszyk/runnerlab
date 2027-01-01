# 6. Two packages, built into the program

2026-12-27

**Decision.** Only `yaml` and `zod` are used at run time. They are built into the published file, so the npm package has no dependencies and no install script.

**Why.** `yaml` keeps the comments of `runnerlab.yml` when an answer is written into it. `zod` gives one description of the settings from which the check, the types and the page about the settings are made. Both are maintained and have no dependencies themselves. Whoever installs Runner Lab gets exactly the files that were tested, whatever happens later on npm.

**The best argument against it.** `npm audit` does not see packages that are built in, so a security problem in them needs a new version of Runner Lab instead of an update by the user. `THIRD-PARTY-LICENSES.txt` in the package names both with their versions.
