# proto-board skills

Agent skills (`SKILL.md` folders) for prototyping interfaces in rounds. You compare the variants side by side, pick one, then turn the pick into code.

| Skill | What it does |
|---|---|
| `proto-board` | One shared board per design thread. Each round's variants render side by side on phone and desktop, and you pick, leave notes or ask for a mix. |
| `design-philosophy` | Standing design principles the boards are judged against. |
| `copywriting` | Rules for interface and page copy, plus a list of the tells that make writing read as machine-made. |
| `grill-board` | Asks planning questions one round at a time and keeps every question and answer on a board. |
| `proto-to-code` | Turns a picked prototype into production code (a Next.js App Router adapter is included). |

## Install
Copy the folders in `skills/` into your agent's skills directory, for example `~/.claude/skills/` for Claude Code.

```bash
git clone <this repo URL> proto-board-skills
cp -R proto-board-skills/skills/* ~/.claude/skills/
```

The boards are built to publish as Claude artifacts. `proto-board` works best alongside a design-quality skill such as [impeccable](https://github.com/pbakaus/impeccable).

## Licence
MIT. Third-party pieces keep their own notices: see `skills/proto-board/CREDITS.md` and `skills/copywriting/reference/tells.md`.
