# The board as a tree: parts, shared values, embedding and narrow briefs

A component board is a tree of parts, built leaves first. This file covers what `components.md` leaves out: how values live in one place, how one component embeds another, what gets rebuilt and republished after a change, and what each session reads.

## Contents
- The tree
- Rebuild and republish only what changed
- One value, one place: params, sources and owners
- Shared modules: draw and check
- Embedding by reference
- A sub-conductor reads its brief, not the board
- Who publishes what

## The tree
```
context (brand.json and other sessions' files)    read at build time, never copied
sources (board.json "sources": alias -> file)     where param values live
params  (board.json "params": the shared file)    params several components use
lib     (board.json "lib": name -> .mjs file)     shared modules: draw, check
components/<id>                                   a component; a composite is one that embeds others
combined                                          every component on one page: a local build for checks, never published
```
A change reaches only what sits above it: a brand edit rebuilds every page, an edit to the chip rebuilds the chip, each composite that embeds it, and the local combined page, and nothing else.

## Rebuild and republish only what changed
- Each page's **hash** is the hash of every file it serves. Children's files are among a composite's files, so a change below changes every hash above it, and nothing beside it.
- `build` makes every page in memory, writes only those whose hash changed, and lists the pages to publish: those whose hash differs from the one in `out/<id>/published.json`. `--all` rewrites everything. A board.json row with no `component.json` is named and skipped by `build`, `inventory`, `stale`, `status` and `brief`; `check` fails it.
- After publishing a page, `set <id> --published` records its hash. Publishing a page whose hash is already published changes nothing, so don't.
- `check` rebuilds everything in memory and fails any page on disk that differs, so a skipped page is proved identical to a full build.
- The **base** (what saved slider values were tuned against) stays narrower: the component's own param values, tokens.json and its variant files. A child's change or a brand edit doesn't orphan saved sliders. A shared param applied from one component does change the base of every component it applies to; their pages offer unsent values back (Restore or Discard).

## One value, one place: params, sources and owners
A param in component.json, or in the shared params file:
```json
{ "key": "w", "label": "Width", "group": "Size", "type": "range", "at": "geo#badge.w",
  "min": 40, "max": 90, "step": 1, "unit": "mm", "part": "trim", "owner": "product-dims" }
```
- **type**: `range` (the default: a number, with `min`, `max`, `step`, `unit`, `hard`), `toggle` (true or false), `options` (`options: [{value, label}]`, values strings or numbers), `color` (`#rrggbb`; optional `options: [{value, label}]` become one-tap swatches, followed by a picker that takes any hex; the board adds no colour rule of its own, so the variant refuses what it can't use) or `text` (a string, with an optional `maxLength`; one field, and the variant follows about 150 ms after typing stops). `apply` and `check` refuse a colour that isn't `#rrggbb`, and text is cleaned like other strings. Units: px, em, rem, %, deg, ms, s, vw, vh, fr, mm, pt.
- **control** (optional, range only): `"slider"` (the default) or `"stepper"`, a − / + pair around the number for counts and small fine values (columns, dots, a 0.5 mm nudge). The value, checks and sends are the same either way; a tuner that doesn't know `control` shows a slider.
- **Every control is a param.** A slider written into a variant (`<input type=range>`) sits in a sandboxed frame, so the board can't save or send it and it resets on refresh. `check` fails range and colour inputs in a variant unless they carry `data-part` (a slider that is part of the product) or `data-proto-only` (a prototype switch). `pb.mjs params <board> <id>` prints the declarations for what the latest round draws with but doesn't declare: hand-made sliders, checkboxes and number inputs (by id or name, with their own min, max, step and value), and `var(--p-name, fallback)` uses (range, unit and step from the fallback). `--write` adds them to component.json. Then replace each input with `var(--p-…)` in CSS, or `window.PBValues` in script, redrawing on `pb:values`. Values then persist per page (`tune/<id>`) and ride with every send.
- **at**: `"<alias>#<path>"`. The alias is a name in board.json `sources` (a JSON file in the board, its path relative to the board folder) or a context tag. The path is dot keys, and `[coffee]` (or `[id=hair]`) for the array element whose `id` is `hair`: `brand#categories[coffee].packaging.recipeOklch.hue`. Use ids, never indexes, so the owner can reorder the array. The value is read from there at build time; a param with `at` has no `value`, and `check` fails one that has both.
- **css** (optional): `--p-<name>` for CSS-driven variants. A toggle sets it to 1 or 0, and text is set quoted, ready for `content` (without `"`, `\`, `;{}<>`; `/*` and `*/` are escaped and show as typed). Toggles, options, colours and text also set `data-p-<key>` on the variant's root; for text that is the plain words, with no quotes added. Every type also reaches the variant in `pb:values`.
- **part**: the `data-part` the param moves. With params on more than one part, the page shows a part filter, and a check chip that names a part opens it. component.json `"parts": {"fill": "Fill block"}` names them in the filter. With more than 16 controls the page opens on the first part.
- **when**: `"family == coffee"` shows the param only while that holds (the rules' grammar; a value that isn't a number or a param key is a word, and true and false are booleans). Use it so a component shows only the controls for what it previews.
- **applies**: in the shared params file only: the component ids that show the param. The value is held once, so it can't drift between components.
- On a phone the page keeps a small copy of the picked (else recommended) variant pinned above the sliders, so the drawing stays in view while you move them. Checks run again when a font finishes loading.
- **owner**: the session whose file holds the value. `apply` writes a value only when the param has no owner or its owner is the component's own owner; a value in a context is always someone else's. Otherwise it appends `{component, key, at, from, to, base}` to `proposals/<owner>.json` and says so; tell that owner.
- `apply` changes a source file's text at that one value and nowhere else, so the owner's formatting survives.

## Shared modules: draw and check
board.json `"lib": {"draw": "lib/draw.mjs", "check": "lib/check.mjs"}`. Each is a single module with no imports, written once.
- A component lists the modules its variants draw with (`"lib": ["draw"]`). The build gives each variant `window.PBLib.<name>` before the variant's own module scripts run. Write the variant's script as `<script type="module">`, draw from `window.PBValues`, and redraw on the `pb:values` event:
  ```html
  <script type="module">
  const paint = (v) => { document.getElementById("out").innerHTML = PBLib.draw.draw(v) }
  paint(window.PBValues); addEventListener("pb:values", (e) => paint(e.detail))
  </script>
  ```
  Variant frames are sandboxed and can't load a module by path (tested on a published artifact), so the build imports each module from a `data:` URL made from the one file.
- `"reads": ["brand#name.brand", "brand#categories[coffee].packaging"]` gives the variants those context or source values as `window.PBContext` (`{brand: {name: {brand}, categories: [{id: "hair", packaging}]}}`), for a module script's draw call, where `{{…}}` text can't reach. Only the listed paths are copied, so the rest of the file (prices, legal) never reaches a page. A param whose `at` falls inside a read path updates `PBContext` before each `pb:values` event, so a colour slider redraws from both.
- `"check": "check"` names the module the page runs on every change: `export function check(values, measure)` returns `[{id, label, bad, why, part}]`, shown as chips beside the `rules`. `measure(text, {family, size, weight, letterSpacing, stretch})` returns the text's width in the units of `size`, using fonts the page loaded from component.json `"fonts": [<Google Fonts css url>]`. A build-time proof can call the same `check` with its own `measure`: the rules are written once.

## Embedding by reference
A variant never pastes another part's source.
- `<pb-include src="art/leaf.svg"></pb-include>`: a static fragment (a drawing, a block of copy) in its own file, relative to the component folder, or under the board's `shared/` when several components use it. The build inlines it. Keep large drawings in includes: the variant file stays a few hundred bytes, so a session edits layout without reading the drawing.
- `<pb-use ref="field" inline></pb-use>`: the child compiled into this variant: its markup in a `<div class="pbi-field" data-pb-use="field">`, its CSS scoped under that class (theme selectors still key off the page root), and its fonts, modules and scripts with it. Use it whenever the child sits inside the parent's layout: a field in a form, a chip in a card, the logo in a header. A child's script that queries the document should look inside its own wrapper, `[data-pb-use="field"]`, since it now shares the parent's document. Two copies of one child need unique ids.
- Inside an `<svg>` (a label drawn in millimetres), the same inline pb-use becomes a `<g>`: `<pb-use ref="band" inline x="2" y="3" w="56" h="8"></pb-use>`. The child must draw in an `<svg>`; its contents go into `<g class="pbi-band" data-pb-use="band">`, and its root's `data-*` attributes (`data-part`, `data-part-label`) move onto that `<g>`, so the label's checks and Select a part see the piece as one part with its own parts inside.
  - `x`, `y` (default 0) and `transform` place it in the parent's units. `w` and `h` are the slot size, defaulting to the child's viewBox. Each is a number in the parent's units, or `var(--p-…)` / `calc(…)`: those are worked out on the page as plain numbers (a param's own unit is dropped, so 30mm is 30 on a mm label) and again whenever a slider moves.
  - The `<g>` carries the slot as `data-slot-w` and `data-slot-h` (and `--slot-w`/`--slot-h`), always plain numbers. A piece draws every copy from them and redraws when sliders move: `function draw(){ for (const g of document.querySelectorAll('[data-pb-use="band"]')) layout(g, +g.dataset.slotW, +g.dataset.slotH) } draw(); addEventListener("pb:values", draw)`. On its own page it finds no `[data-pb-use]`, so it falls back to its own `<svg>` and viewBox.
  - The piece isn't scaled or clipped to the slot: it draws for the slot it's given.
  - Its styles (scoped), fonts, libs and scripts move to the end of the page, once per piece however many copies there are, because `<link>` and module scripts don't run inside SVG. So one script draws every copy. Images inside go in as `<image href="pb-asset:…">`.
  - A pb-use inside an `<svg>` without `inline` stops the build, as does a child with no `<svg>`.
- `<pb-use ref="badge" w="280" h="110" title="Badge"></pb-use>`: the child in its own frame of that size, for a child shown whole, as a specimen beside the parent. `w` and `h` are required, so the space is kept before it loads. The theme passes down to it.
- Either way, `ref="badge"` takes the child's latest pick, else its recommended variant, else its first; `ref="badge@B"` takes a label from its latest round. `brief` lists what the board has to reuse (`reuse`, each with its `embed` line).
- `<pb-asset src="shots/a.webp" alt="…" width="…" height="…"></pb-asset>`, or `url(pb-asset:shots/a.webp)` in CSS: an image, video or font shipped as a page file `a/<content hash>.<ext>` and referenced by a relative path, never pasted as a `data:` URL (a page of 34 renders as data: URLs came to 1.27 MB). `src` is relative to the component folder, `shared/…`, or `@<tag>/…` for a folder context, like `pb-include`. A changed image changes the hash of every page that ships it, and nothing else.
- `<pb-include src="@icons/set-a/48-light.svg"></pb-include>`: a file another session's build owns (drawings, renders), read from git at a commit and never copied. board.json `"context"` names the folder: `{"tag": "icons", "owner": "<session>", "git": {"repo": "…", "ref": "refs/heads/…", "dir": "docs/design/icons/tree/dist"}}`. A missing file stops the build. A folder context stays out of the build stamp, so moving its ref rebuilds only the pages whose included files changed.
- Framed children ship as `v/use/<id>--r<n>-<label>.html` and assets as `a/…`, the same paths in every page, so the local combined page carries the same bytes. A loop of `pb-use` stops the build.
- A screen made outside its component folder (in another worktree, by a script, exported from a tool) still has to come in as a variant that reads `var(--t-…)` and embeds its children with `pb-use`. Pasting the rendered result in hides the copies from `check` and `brief`, and a token or child change never reaches it.

## A sub-conductor reads its brief, not the board
`pb.mjs brief <board> <id>` prints what that component's session needs: its files to edit, its params with where each value lives and who owns it, its rules, the tokens and context values its variants use, its children (`ref`, chosen variant, hash, owner) and modules (name, hash), its last rounds, and the commands. It doesn't print other components' files, board.json or out/. Brief a sub-conductor with that output, the send and `sub-conductor.md`; it reads a child's or a module's file only to change it, and then only with its owner's agreement.

## Who publishes what
A sub-conductor publishes its own component's page after it changes that component's files, and records it with `set <id> --published`. A page whose own files didn't change, only its children or the context, is a rebuild, not an edit: the orchestrator publishes those (composites) once the sub-conductors in a batch have reported, from one `build`. If both reach the same page at once, `publish_files` refuses the second on its stale `base_version`: re-read the version, `build` and publish again.
