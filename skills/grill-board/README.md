# grill-board

A Claude Code skill for planning by interview. Claude asks each round of questions in the Claude app's question dialog. It also keeps them on a shared board: an artifact page with a small database, where questions are grouped into topic threads.

**On the board you can:**
- answer questions: pick one, pick several, rank, rate or write
- accept Claude's recommendation in one tap
- add a note to any question
- ask follow-ups inside a thread
- see each thread's current decision, with its history folded below it

**What Claude does:**
- reads only what changed since it last looked
- settles decisions with small writes
- logs each decision to your project's decision doc through a script, so the table stays well-formed

## Files
- `SKILL.md`: the loop and its rules, loaded when the skill triggers.
- `reference/schema.md`: the database shapes, read only when writing to a board.
- `board.html`: the page template. It is copied when a board is published and never read into context.
- `scripts/log_decision.py`: adds rows to a decision log and edits its "Still open" list.

## Needs
- The Claude app, with the `Artifact`, `ArtifactData` and `AskUserQuestion` tools.
- An account where artifact pages can use the `db` capability.
- Python 3 for the logging script.
