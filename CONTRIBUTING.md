# Contributing

One person works on this project and decides about it. Please open an issue before you write more than a small correction, so that no work is lost.

## A number looks wrong

This is the most useful thing that you can report. An [issue](https://github.com/smnklimaszyk/runnerlab/issues) needs

- the number of the rule in [docs/calculation.md](docs/calculation.md) that you think is broken, or that is wrong itself;
- the version (`runnerlab --version`) and the field `calculation` of `runnerlab report --json`;
- a small case made by hand: a few runs and jobs with their times, what you expect, and what comes out.

**Never send the archive, a report, or your `runnerlab.yml`.** They have names of your company, and times at which people worked. The same is true for the lines that the program prints when it crashes: look through them first.

## Working on the code

You need Linux or macOS, Node 24 or newer, and [pnpm](https://pnpm.io/installation). The tests are not made for Windows: there CI only installs the packed program and uses it.

```sh
pnpm install
pnpm test
```

[AGENTS.md](AGENTS.md) has the other commands, the boundaries between the folders, and what the code does not show. It is written for people as well.

A change needs

- a test that failed before it. A rule of the calculation needs a case made by hand that carries its number;
- the pages in `docs/` that it makes wrong. `pnpm docs:write` writes the generated parts;
- a line in [CHANGELOG.md](CHANGELOG.md) under `## Unreleased` at the top, if a user can notice it.

CI checks types, lint, format, the generated documentation and all tests, and installs the packed program on Linux, macOS and Windows with the newest Node 24 and Node 26.

By contributing you agree that your work is published under the [Apache License 2.0](LICENSE).

## How a version is published

For the owner. Every step is done by hand:

1. The version in `package.json`, and the same version with today's date as the first heading of `CHANGELOG.md`. `pnpm docs:write` afterwards, because the README shows both.
2. This commit goes into a pull request. CI runs only for pull requests and tags, so wait here until it is green, then merge.
3. In a fresh copy of the merged commit: `pnpm install --frozen-lockfile`, then `pnpm test:package`.
4. `npm login`, then `npm stage publish`. This needs npm 11.15 or newer and an account with two-factor authentication. The package is then uploaded, but nobody can install this version yet. The very first version is a special case: npm shows a public placeholder `0.0.0-stage` for it, or it asks for `npm publish` instead, which wants the second factor at once.
5. A look at the staged package on npmjs.com, and its approval with the second factor.
6. The tag `v` + version on the same commit, and a release on GitHub with the text of `CHANGELOG.md`: the program sends people with an old version there.
