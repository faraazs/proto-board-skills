# Grill board schema

All paths are in the board artifact's database. Ids are short and stable: threads `t-<slug>`, questions `q01`, notes any id.

## `meta/board`
`{title, project, intro, currentRound, lastReadAt}`. `lastReadAt` is an ISO time you set after each read, so the next read can fetch only what changed.

## `threads/<id>`
```json
{"title": "Backend", "order": 7, "decision": "Neon (US East) + Cloudflare Worker + R2."}
```
- `decision` is one line: the thread's current answer, in the user's terms. Leave it out until something is decided.
- The page treats a thread as **waiting** while any of its questions is open.
- Questions with no `thread` are grouped as "Round N", so boards made before threads still work.

## `questions/<id>`
```json
{
  "n": "Q7", "round": 1, "order": 7,
  "thread": "t-backend", "parent": "q04",
  "title": "Backend",
  "body": "Short paragraphs. Blank lines split them; '- ' lines become a list; **bold** and `code` work.",
  "kind": "single | multi | rank | scale | text",
  "options": [{"id": "neon", "label": "Neon", "hint": "One short line", "rec": true}],
  "rec": "One line: the recommendation and its main reason.",
  "recValue": 4,
  "recRanking": ["a", "b"],
  "scale": {"min": 1, "max": 5, "minLabel": "Low", "maxLabel": "High"},
  "status": "open | settled",
  "settled": "One sentence: what was decided."
}
```
- `options` are required for `single`, `multi` and `rank`. Use 2–4 when the question also goes to the app dialog.
- `parent` is optional. Set it when the question continues another one; the parent may sit in a different thread.

## `answers/<question id>`
Written by the page or by you.
```json
{"choice": "neon", "choices": [], "ranking": [], "scale": 4, "text": "", "note": "", "accepted": true, "source": "page | app", "updatedAt": "ISO"}
```
`accepted: true` means the user took the recommendation. When you record a chat answer, use `source: "app"` and put the user's words in `text`. The user may be writing the same doc on the page, so read it first and pin the write.

## `notes/<id>`
Thread messages. The page adds `you` notes from each thread's box; you add `claude` replies.
```json
{"thread": "t-backend", "author": "you | claude", "text": "Two sentences at most.", "after": "q07", "link": "docs/COSTS.md", "at": "ISO"}
```
- `after` places the note right after that question in the thread's history.
- Notes without `after` are listed at the end, by `at`.
- `link` is shown as plain text ("See docs/COSTS.md"), so it can be a repo path.

## Write patterns (cheap)
- **Settle a question:** `update` `{status, settled}` only.
- **Change a thread's decision:** `update` `{decision}` only.
- **Change one sentence in a long field:** `str_replace` on that field.
- **Read changes:** `query` `answers` where `updatedAt > lastReadAt`, and `notes` where `at > lastReadAt` and `author == "you"`.
- **More than two docs:** use `batch`, with every existing doc pinned by `if_version`.
