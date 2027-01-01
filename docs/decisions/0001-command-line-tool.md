# 1. A command line tool

2026-12-26

**Decision.** Runner Lab is a command line tool that later also writes one HTML file. It is neither a web application nor a GitHub Action.

**Why.** The question "how many runners do we need" comes up a few times a year. A web application would need sign-in, updates and a server that holds a token and the history of a company, all year long. A GitHub Action has no safe place for the history: caches can be read by everybody who can open a pull request, artifacts by everybody who can read the repository.

**The best argument against it.** A web page that a team shares is always current, and nobody has to install anything. The HTML file is the answer to the first half: it can be sent around and opened without the tool.
