# proto-board

A Claude Code skill for iterating on interface designs in rounds on one shared page.

- One board per project, published as a claude.ai artifact with a small database.
- Each design piece (tokens, elements, components, screens, flows) is a thread with rounds of variants.
- Variants are small HTML/CSS fragments. The page renders them side by side or one at a time, on phone and desktop frames, in light and dark, so changing the view costs no tokens.
- Variants can patch an earlier variant (`base`) and embed other items (`<x-use>`), so bigger screens reuse picked components instead of repeating them.
- You pick and leave notes on the page; Claude reads only what changed.
- A floating Send to Claude button batches your unsent picks, notes and part requests; the session you tell hands each update to a fresh session and the board shows who has it.

Files: `SKILL.md` (the method), `reference/schema.md` (data model), `reference/sends.md` (the routine for a send), `board.html` (the page template, `{{TITLE}}` placeholder).
Pairs with the `impeccable` skill for design quality and `grill-board` for logging decisions.
