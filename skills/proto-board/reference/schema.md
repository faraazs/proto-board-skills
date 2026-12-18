# Proto board schema

Writes go through `db_write` with the board's slug: up to 50 `ops` per call, all or none, data inline. Every op on a doc that exists needs its `ifVersion` (from your last read or write). Prefer one call per round. Where a session has the older `ArtifactData` tool instead, the same writes are `action: "batch"` with `writes`, `collection` + `doc_id` in place of `path`, and `if_version` in place of `ifVersion`.

## Collections
| Path | Fields | Written by |
|---|---|---|
| `meta/board` | `title`, `intro`, `fonts` (Google Fonts CSS URLs), `theme` (`light` \| `dark`: the project's default preview theme, applied once per new value, after which the toggle is the viewer's), `lastReadAt` (ISO), `inbox` (`{name}`: the session that takes the board's sends) | Claude |
| `items/<id>` | `title`, `level` (`sheet` \| `tokens` \| `element` \| `component` \| `screen` \| `flow`), `order` (number), `uses` (item ids), `decision`, `status` (`open` \| `settled`), `owner` (`{name, id}`: the session working on it; the page shows "With <name>"), `page` (the item's own component page, `https://claude.ai/artifact/…`, copied from the build record; the header shows "Open page ↗" and every "Uses" mention of the item links to it; no `page`, no link) | Claude |
| `rounds/<item>-r<n>` | `item`, `n`, `brief`, `status` (`open` \| `closed`) | Claude |
| `variants/<item>-r<n>-<label>` | `item`, `round` (n), `label` (A, B…), `html`, `css`, `base` (variant id), `recommended` (bool), `why`; for motion: `motion` (bool), `js`, `height` (px, small levels only); `system` (below) | Claude |
| `picks/<item>-r<n>` | `item`, `round`, `variant` (id or null), `note`, `at`, `sentAt` (the `at` it had when sent) | the page (user) |
| `notes/<id>` | `item`, `author` (`claude` \| `you`), `text`, `after` (round n) | either |
| `parts/<variant id>-<slug>-<t>` | `item`, `round`, `variant`, `part` (the `data-part` id, or empty), `label`, `path` (CSS path inside the variant), `text` (first 140 chars), `note` (what to change), `status` (`open` \| `threaded` \| `declined`), `at`, `send` (the send that carried it); Claude adds `session` (`{name, id}`) when an update starts, then `thread` (the new item id) once it exists, or `reply` (why not) | the page (user), then Claude |
| `sends/<id>` | `at`, `status` (`open` \| `claimed` \| `done`), `count`, `board`, `note`, `picks` (`[{id, at}]`), `parts` (ids); Claude adds `by`, `claimedAt`, `updates`, `doneAt` (the send routine) | the page (user), then Claude |

Items may carry `from: {item, variant, part, label}` when they were branched from a part; the page shows "Branched from …".

Ids: short kebab-case (`tokens`, `btn-primary`, `post-row`, `screen-feed`).

## Rendering rules the page follows
- **Tokens:** the `tokens` item's current variant supplies CSS for every frame. Write it as `:root{--…}` plus `[data-theme="dark"]{--…}` (a dark-first project mirrors it: dark on `:root`, light under `[data-theme="light"]`); the preview theme toggle sets `data-theme` on the frame's root.
- **Current variant** of an item: its latest pick, else the latest round's recommended variant, else the first.
- **`base`:** `html` replaces the base's html when present; `css` is appended to the base's css. Chains up to 6 deep.
- **`<x-use item="id"></x-use>`:** replaced by that item's current variant (html and css), recursively.
- Frames are sandboxed with no scripts. Screens and flows render in phone (390×844) and desktop (1280×800) frames, scaled to fit, and follow the frame toggle. Tokens, elements and components render at real size in the card, sized to their content, so write them to fit about 300px wide.
- **Sheets** (the `brandboard` skill): one 1600-wide frame per variant, as tall as its content; give the variant `height` (build.py measures it) so select mode, which can't measure, still sizes it.
- **Motion:** a variant with `motion: true` runs its own `js` in a frame sandboxed with scripts but no same-origin access, so it can animate on scroll, tap or load but can't touch the board. A form in it gets its submit events and is never sent. Its `js` and `motion` **are** inherited through `base` (a colour-only patch can be a few hundred bytes), but `x-use` pulls in only html and css. Small levels can't be measured in that frame, so give them `height`. Screen and flow frames scroll, so a long list in the fragment lets the user try scroll behavior.
- An item is "waiting on you" when it isn't settled and its latest round is open.
- **Compare systems:** when two or more of a round's variants have a system, a folded "Compare systems" table sits under the variants: one column per variant, rows for colour, type, spacing, corners and assets, shown in the board's preview theme. `system` is inherited through `base`. Without it, the page reads the variant's first `:root{}` block (and `[data-theme="dark"]`): hex, rgb, hsl and oklch values as colours, font stacks as type, px values named like `--space-*`, `--gap`, `--s4` as spacing and `--r`, `--radius-*` as corners.
  `system` shape: `{"colors":[{"name","light","dark"}], "type":[{"name","font","size","lh","weight","track"}], "space":[px…], "radius":[{"name","px"}], "assets":[{"kind","idea","css"?}]}`. An asset's `css` is a literal background shown as a swatch (one with `var(` is skipped, since the board has no brand variables). Fonts load from `meta/board.fonts`.
- **History:** every past round, picked or not, lists all its variants as thumbnails once the history is opened; a tap opens that round full screen, where a round switcher steps through the thread and Pick is off for closed rounds. `x-use` pieces in an old round show their item's *current* pick, not the one from that round.
- **Touch screens:** big frames (screens, flows, sheets) take no taps, so the page scrolls over them; a tap opens the variant full screen, a sheet at actual size centred where you tapped, with Fit and Actual size to switch and the stage scrolling both ways. Write sheet and screen interactions so they work at actual size.

- **Select a part:** every non-tokens variant has a "Select a part" button. In that mode its frames reload with scripts and a small picker: hovering outlines the nearest `[data-part]` element (else the nearest block at least 60×24) with its label, and a click opens a "What should change" field under the card. Parts nest: a click inside the selected part selects the next smaller piece toward the pointer, a click on a neighbour selects it at the same level, and Alt-click (Option on a Mac) selects the smallest piece. The panel shows the trail of named parts and has Larger part and Smaller part buttons, which also work on phones. "Use the page" pauses picking, so the variant's own zooms, tabs or menus can be used first (for example, zoom a calendar into a month, then select a week). A wrapper the same size as its child, or around the same words, counts as one level. Unnamed pieces are labelled with a quote of their text; mark the pieces people will want to name (rows, cells, steps) with `data-part` and `data-part-label`. Sending writes a `parts` doc. Only one variant is in select mode at a time.
- **Send to Claude:** a floating button, bottom right, counts the operator's unsent rows: picks and notes on open rounds newer than both their `sentAt` and `meta/board.lastReadAt`, and open parts with no `send`. A tap opens a list of them with an optional note; Send flushes any note still being typed, writes one `sends` doc, marks the rows, copies "board sent: <title>" and says where to say it. A line above the button follows the latest send (waiting, claimed, sessions started, done). The button hides in select mode and when there's nothing to send.
- **Authoring parts:** mark the pieces a user may want to branch with `data-part="price-card"` and `data-part-label="Price card"` on their outer element. Unnamed elements are still selectable; their label is a quote of their text.

## Write patterns
Round 1 of a new item (`db_write` `ops`):
```json
[
 {"op":"set","path":"items/btn-primary","data":{"title":"Primary button","level":"element","order":10,"uses":["tokens"],"status":"open"}},
 {"op":"set","path":"rounds/btn-primary-r1","data":{"item":"btn-primary","n":1,"brief":"Main call to action: Post, Join, Invite.","status":"open"}},
 {"op":"set","path":"variants/btn-primary-r1-A","data":{"item":"btn-primary","round":1,"label":"A","html":"<button class=b>Post</button>","css":".b{height:44px}","recommended":true,"why":"Highest contrast at one control height."}}
]
```
Data goes inline; there is no file upload, so build a big variant's JSON with a script and keep each doc under 256 KB.
To fix a typo or one rule in a variant already on the board, use `db_str_replace` on its `html` or `css` field, never a resend.

Patch variant: `{"item":"btn-primary","round":2,"label":"A","base":"btn-primary-r1-B","css":".b{border-radius:999px}"}`

Branch a part (after reading an open `parts` doc): one `db_write` with the new item (`level: "component"`, `from`), its `rounds/<id>-r1`, variant A carrying the part's current markup and CSS lifted from the source variant (the baseline, labelled as such in `why`), B and C as alternatives that answer the note, and `update` on the `parts` doc: `{"status":"threaded","thread":"<new id>"}`. If the part is already an `x-use` item, add a round to that item instead and point `thread` at it. To decline, `update` with `{"status":"declined","reply":"<one sentence>"}`. In the source screen's next round, replace the part's markup with `<x-use item="<new id>"></x-use>` so the screen follows the part's pick.

Delta read: `db_query` `sends` where `status == "open"` (if any, follow the send routine in SKILL.md); `db_query` `picks` where `at > lastReadAt`; `db_query` `notes` where `author == "you"` and newer than `lastReadAt`; `db_query` `parts` where `status == "open"`; then `update` `meta/board.lastReadAt`.

Settle: `update` `items/<id>` with only `status` and `decision`; `update` the round's `status` to `closed`.
