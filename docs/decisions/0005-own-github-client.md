# 5. An own client for GitHub

2026-12-26

**Decision.** One file, [client.ts](../../src/github/client.ts), sends all requests. It can only send `GET`, and only to `https://api.github.com`.

**Why.** People give this program a token of their company. They can read this file in a few minutes and see that it writes nothing and sends the token nowhere else. The rules for limits, pauses and redirects are those of GitHub's documentation.

**The best argument against it.** Octokit, GitHub's own library, has done limits and repeated requests for years, and is kept up to date when GitHub changes something. It is also several packages more that would see the token. If GitHub's rules become more complicated than one file can hold, this should be decided again.
