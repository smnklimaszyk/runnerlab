# Security

Please report a security problem [privately on GitHub](https://github.com/smnklimaszyk/runnerlab/security/advisories/new), not as an issue.

This program gets a token that can read the Actions of a company's repositories, and it keeps their history. So these matter most:

- the token gets anywhere but to `https://api.github.com`: into a file, into an output, to another address;
- somebody other than the owner of the archive can read it;
- the program changes something at GitHub;
- a name that somebody else can choose, for example of a job or a branch, does something in the terminal or on the disk;
- the npm package is not what this repository builds.

Only the newest version gets corrections. One person looks after this project, so there are no promised times.

[docs/token-and-privacy.md](docs/token-and-privacy.md) describes what the program does with the token and with the history.
