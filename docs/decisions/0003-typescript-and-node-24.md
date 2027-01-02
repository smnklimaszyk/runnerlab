# 3. TypeScript and Node 24

2026-12-26

**Decision.** Strict TypeScript, Node 24 or newer, published on npm as one JavaScript file.

**Why.** It is the language of the people who maintain it. The calculation of prices and the choice between setups will run in the terminal and in the HTML file, and must be the same code in both. Node 24 runs TypeScript without a build, so tests and scripts need none, and it gets fixes until April 2028. Node 22 can do that too, but its fixes end in April 2027.

**The best argument against it.** A program in Go would be one file without Node, and faster. A report over 500,000 jobs takes about 5 seconds as it is, and Node is on most computers of the people who ask this question.
