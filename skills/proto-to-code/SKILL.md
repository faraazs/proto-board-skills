---
name: proto-to-code
description: Use when turning a picked prototype (a proto-board variant or other self-contained HTML) into site code. A script writes the skeleton, copy, CSS and a to-do report; the model does only what a script can't. Next.js App Router today.
---

# Prototype to code

The picked prototype is the spec. A script converts everything that follows a rule. The model then works through a checklist of what is left. The model never re-types markup or CSS by hand.

## When
- A variant was picked on a proto-board board (or any self-contained HTML page) and now needs to become components.
- Not for designing. Not for editing the prototype. Fix the prototype on the board first, then convert again.

## Steps
1. Find the BUILT variant: `out/<id>/v/<id>/r<N>-<L>.html` in the board folder (includes and assets resolved). If `out/` is missing, run the proto-board build in a copy of the board folder. Never convert the raw `components/<id>/r*/` file.
2. Pick the adapter for the target stack. Only one exists: [adapters/next-app-router.md](adapters/next-app-router.md). Read it before running anything.
3. Convert into a staging folder, never straight into the repo:
   `node scripts/convert.mjs <variant.html> --out <staging> --site <repo>/site --name <ComponentName>`
4. Read `<staging>/CONVERT.md`. It lists what was converted, what was stripped, and every place a model must act.
5. Copy `components/`, `public/` and the new keys of `content/copy.json` into the repo. Then do the CONVERT.md checklist, in order, ticking each box.
6. Run the repo's gates (typecheck, lint, build).
7. Run the visual check against the built page (below). Fix until it passes, or write down why a difference is intended.

## Board mode (the code tree mirrors the board tree)
`node scripts/convert.mjs --board <board dir> --out <staging> --site <repo>/site [--only id,id]`
- One code component per board component, at `components/<Pascal(id)>/`, from its chosen variant: the latest pick, else the recommended, else the first (the rule a bare `pb-use` follows). Build the board first.
- Each `pb-use` (inline or framed) becomes `<Child />` and an import of the child's own file, never a copy of its markup or CSS. A `shared/` include becomes `components/shared/<Name>/`, imported by every user: a component if it has markup, else a CSS Module. A child's change reaches every parent through the import.
- `components/components.map.json`: per board id, `path`, `variant`, `madeOf`, `usedIn`, `board`. Generated. Never edit it.
- `--only <id>` rewrites that component and its map entry. Parents import it, so they don't change.
- `node scripts/map-check.mjs <board dir> <site>` exits 1 on drift: a board component with no code or code with no board component, a missing or extra import, a child's parts or root class pasted into a parent, a variant older than the board's pick. It prints the `--only` line to run.
- Reports: `CONVERT.md` (the board), `_proto/convert/<Name>.md` (each component).

## What the script does (no model)
- **Tokens.** Checks that every `var(--t-…)` exists in the site's tokens.css. Lists missing ones. Replaces a hex colour with a token when the values match exactly. Inlines the variant's own `:root` aliases when they resolve to tokens.
- **Assets.** Decodes `data:` URLs and copies local files into `public/<component>/`. Reads image sizes, so `<img>` becomes `next/image` with width and height. Identical inline SVGs become one small component.
- **Copy.** Every visible text node and every alt, aria-label, placeholder and title goes into `content/copy.json`, keyed by component and part. The brand name becomes `{brand}`. Text with no letters (prices, dates, symbols) stays inline.
- **Markup to JSX.** `class` to CSS Module `styles.x`, style strings to objects, void tags closed, `for` to `htmlFor`, SVG attributes camel-cased, `value` to `defaultValue`. Comments and `on*` handlers dropped (handlers are listed).
- **CSS.** Rules carry over line for line into `<Name>.module.css`. A rule goes to every component that has all its classes. Rules with no class get scoped under the root class. `:root`, `body` and dark-theme rules are reported, not copied.
- **Stripped.** proto-board runtime, `data-proto-only` elements, font links, and every `<script>`. Each script is saved under `_proto/scripts/` with the events it listens to and whether it builds markup.
- **Split.** Each outermost `data-part` becomes a component. `--split a,b` also splits named nested parts. `--whole` keeps one component (use it for state galleries).
- **Fixtures.** A `<script type="application/json" data-proto-data>` block becomes a typed `fixtures.ts`.
- **States.** `data-state` siblings become one element with a `state` prop union. The first state's markup is kept; the rest are listed.
- **Report.** `CONVERT.md`: measures, contract breaks and the checklist.

## What still needs a model (bounded)
Work only from the skeleton, the prototype file and CONVERT.md. Never from a chat transcript.
- Component names and props: rename parts the script named oddly; lift repeated markup into `.map` over data.
- State and real data: port dropped state markup behind the state prop; replace fixtures with the real source.
- Server or client: everything is written as a server component. Add `"use client"` only where state or events live. Port behaviour from `_proto/scripts/`, not demo code.
- Routing and metadata: compose components in `app/<route>/page.tsx`.
- Forms: real state, validation, errors, submit.
- Accessibility the prototype skipped: labels, roles, heading levels, `useId()` for fixed ids.
- CSS the script flagged: cross-component selectors, unmatched hex colours, rules for script-built markup (`_proto/unused.css`).

## How much the script does (measured)
Bytes of the prototype carried by the script, out of what needs carrying. Proxy, not effort. See the eval for runs.

| Kind | Example | By script |
|---|---|---|
| Content section | fine-print, plan-stack, image scene | 97–100% |
| Contract-following card with states and data | test fixture | 83% |
| Interactive field gallery (static markup plus scripts) | field r2 | 52% |
| Component whose markup a script builds | grind-dial | 3% |

The earlier guesses (content 80%, interactive 50–60%, data flow 30%) held for content and static interactive parts. Script-built components are near zero: the markup does not exist until the script runs.

## Visual check (UI acceptance test)
`node scripts/visual-check.mjs <prototype.html> <built page URL or file> --out <dir>`
- Renders both at 375 and 1440 px in headless Chrome, motion frozen, fonts loaded.
- Fails (exit 1) when more than 1% of pixels differ, or more than 25% of any 32 px square. Also fails when `data-part` names, headings or landmarks differ. Writes `a`, `b` and `diff` PNGs.
- Options: `--widths 375,1440`, `--threshold 0.01`, `--tile 0.05` (a 32 px square; catches a recoloured line of text), `--scope <selector>`, `--allow-net`.
- Network is blocked except localhost and files. Prototypes load Google Fonts, so pass `--allow-net` when comparing with a page that self-hosts the same fonts; otherwise font fallback alone fails the check.
- Chrome comes from `$CHROME_PATH` or `~/.claude/bin/headless-chrome`. The script closes it and deletes its profile.
- The converted markup keeps `data-part`, so the structure check works on the built site.

## Rules
- Write only into the staging folder (the scripts refuse other paths).
- A board that fails the `proto-board` skill's build-upward check (a level, what it's made of, no copies) goes back first.
- Light theme only; dark rules are reported.
- A prototype that breaks the contract (parts named by `data-part`, tokens only via `var(--t-…)`, states as `data-state`, fake data in one `data-proto-data` block, prototype-only controls marked `data-proto-only`, motion via motion tokens) still converts. CONVERT.md lists each break under "Prototype contract". Send those back to the board.
