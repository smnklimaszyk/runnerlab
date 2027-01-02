# 4. Files instead of a database

2026-12-26

**Decision.** The history is compressed text files that are never changed after they were written.

**Why.** There is nothing to damage: a killed import leaves complete files, and a file with a fault is noticed by its name. Merging two histories is a copy. Everybody can look into them with `gunzip`. A million jobs take less than 40 MB. A report reads everything anyway, so an index would not help.

**The best argument against it.** SQLite is as robust, needs no program of its own in Node, and would answer free questions, for example "which jobs waited longest on Tuesday". For such questions there is `report --json` and the text files.
