# 7. What is saved, and what is not

2026-12-27

**Decision.** Of every run and job only the fields that a calculation needs are saved, under GitHub's names. No accounts, no commits, no titles, and branches only as the beginning of a SHA-256. The list is in [token-and-privacy.md](../token-and-privacy.md#what-is-saved).

**Why.** The history of a company stays for years, on many computers. What is not in it cannot get lost. GitHub's own names and words are kept, so that everybody can compare a row with GitHub.

**The best argument against it.** GitHub deletes the runs, so a field that is missing today is missing for ever. If a later rule needs one, it can only be calculated for new days. That is why this list was made after the rules for all versions up to 1.0 were written, not only for those of 0.1.
