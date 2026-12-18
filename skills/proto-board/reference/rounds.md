# Rounds: look rounds, testing before you write, and lessons from practice

Read this when you make a round: before writing variants, and before testing them.

## Light first
Render, test and critique in light only. Keep the dark tokens and the Theme switch where they exist, and don't rebuild or re-check dark styling each round; do that only when the project or the user asks for dark (the operator, 2026-12-14: "Let's not worry about dark mode styling for now so we don't waste tokens on rebuilding it every time. If it's already set up for us to iterate on it later we should keep it."). A component board shows light by default; board.json `"theme": "dark"` opens dark.

## Writing a variant
- Once a `tokens` item exists, CSS uses its variables (`var(--…)`) and never repeats them.
- A variant that changes one part of another uses `base: "<variant id>"` and carries only what differs (`html` replaces, `css` appends).
- Put real content in fragments (names, posts, places), never lorem ipsum. It fits the product's users and place: never the stock cast models reach for (Priya, Okafor, Marcus, Acme, Lumen), and never made-up statistics or quotes.
- Mark pieces worth branching with `data-part` and `data-part-label`, nested ones too (a calendar's rows, months and day cells); Select a part steps down through them.
- Give each variant its system as `system` (colour roles, type scale, spacing, corners, asset ideas; shape in the schema (named in SKILL.md)) when the variants differ in look. The board sets them side by side under the round in **Compare systems**. Without it the board reads colours, fonts, spacing and corners from the variant's `:root` variables and marks the column "read from its CSS".
- For motion (hide-on-scroll bars, transitions), set `motion: true` and put a short script in `js`. Use transform and opacity only, and respect reduced motion. Keep everything else static.
- **Ready to build.** A variant that may be picked for a site gets built by `proto-to-code`, which turns it into components by script. What decides how much the script can do (measured on the site board: 100% of a static content section, 52% of the field gallery, 3% of the dose dial, whose markup a script draws):
  - **Static markup.** Write the HTML itself. A script may change state, classes and attributes, but doesn't build or inject the markup.
  - **Named parts.** Semantic sections (`header`, `main`, `section`, `nav`, `footer`), and every piece named with `data-part`.
  - **Tokens.** Colours, type, space and motion through `var(--…)`. A local name that points at a token (`--accent: var(--t-color-accent)`) is fine; a raw brand hex isn't. Never name your own variables `--t-…`.
  - **States.** One part, with `data-state="…"` on it. A gallery that shows states side by side repeats the same `data-part` with a different `data-state` on each copy, and the script makes one component with a `state` prop. Text that differs between states belongs in the fake data, not in each copy.
  - **Fake data** in one `<script type="application/json" data-proto-data>` block that the markup reads. **Copy** as plain text nodes, not drawn into SVG paths or CSS `content`.
  - **Board-only pieces** (state labels, switchers, fake-data controls, notes) marked `data-proto-only`.
  A variant that breaks these still renders on the board; it takes more model work to build, and the conversion report lists each break.
- **Content items are shared:** `x-use` always pulls the content item's *current* variant, so editing it changes how earlier rounds render too. Add new markup hidden by default (`display:none`) and let only the new round's CSS show it.

## Branching a part
**Branch selected parts.** The user can click "Select a part" on a variant, click a piece of it and say what should change; that writes a `parts` doc. Parts that came in a send (they carry `send` or `session`) go through the sends routine (named in SKILL.md). Treat each other open one as a request for its own thread: lift the part into a new component item (`from` set), round 1 with the current part as A plus alternatives, mark the `parts` doc `threaded`, and embed the new item with `x-use` in the source screen's next round (write pattern in the schema (named in SKILL.md)).

## Look rounds
**Look rounds** (type, colour, tone) are their own item, run beside the screen rounds, and become the `tokens` item only once picked. For a brand look, use the `brandboard` skill: one full sheet per direction on this board (level `sheet`). In the round's brief, name the rut first: the look this kind of product always ships, its predictable opposite, and the literal reading of the product's name. No variant is the first two, and at most one is the third. Then list about six things the users know by heart from their own world (publications, places, rituals, signage, the screens they read daily), each with a line on its ground, colours, type and one signature detail, and build the variants from the strongest, across at least three material families. When a round converges or stalls, take a move from `design-philosophy/reference/canon.md`. Check every screen round twice: once for a first visit (the tourist) and once for someone returning (the purist).

## Test before writing
**Test before writing.** Render each screen variant as a local page at phone size (390×844) and desktop, in light (and dark only when the project or the user asks for it), and step through every motion and tap state before it goes on the board: submit with an error, change each button label, open each menu and sheet. Anything that moves without the user moving it is a bug. Play each motion once at quarter speed (it grows from the right place, old and new never show at once, fade and movement end together), and check each screen at 320px wide for overflow, overlap or shrunken tap targets. Bugs turned up in every round so far. Headless Chrome screenshots of a local page work better than the browser pane, which is too small for a phone frame.

## Lessons from practice
- In test scripts, tap only the first visible, non-inert match; `querySelector().click()` also fires on hidden buttons and proves paths no one can tap.
- In motion variants, catch errors inside the rAF loop and expose them (`window.__gerr`); one bad frame otherwise stops the loop silently.
- Give a test stub of the board's database 300–600 ms of write and snapshot lag; an instant stub hides real bugs.
- A colour or mode round is CSS-only `base` patches of a few hundred bytes: have the shared JS read a CSS custom property (`--mode`) rather than a flag baked into the JS. `js` and `motion` are inherited through `base`.
- Check every colour against every surface it touches, in each theme you ship, using composited colours rather than the tokens; light-mode accents converge near OKLCH L 0.5, so compare candidates pairwise.
- A board doc is capped at 256 KB. Budget images up front, and upload big ones as assets rather than base64.
- List the board's item ids before choosing new ones. A settled item can't take a new waiting round, so a new topic gets a new item.
- When merging pieces from several screens, scope their CSS first; the tokens CSS is injected in no fixed order, so overrides use doubled selectors (`:root:root`).
- Read the spec's step order before drawing a flow, and run `impeccable detect` on variants before the first push.
- When a round comes down to one fork, ask it as the single question in the wrap-up instead of drawing more variants.
