# Decisions

Every engineering decision already made, one file each. Read them before asking anything: **a question answered here is not a question.** Product decisions are in `../ASSUMPTIONS.md`; this folder holds how we build.

- One decision per file, `<slug>.md` (lowercase words joined by `-`). Two agents adding two decisions add two files, so they never conflict.
- Each file: a title, the decision in a few lines, then **Why**. Mark the source: `(owner, YYYY-MM-DD)` for the owner's own answer, `(task NN)` for a decision taken while building a task.
- An owner's decision is never reversed without the owner. A decision the owner changes is rewritten in place, with the new source.
- `Open` at the top of a file: waiting for the owner. Do not build on it until it is answered.
