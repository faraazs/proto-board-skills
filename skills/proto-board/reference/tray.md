# The tray: focus a variant, change it with tools, send the changes

Every component page built by `pb.mjs` has a **tray**. No variant or board code is needed: the page loads the part picker, the adjuster and the tray script (`template/pb-shared.js`: `adjuster`, `trayFrame`) into the focused variant's frame.

## Focus
- The board is read-only. The corner button on a variant's frame opens it in **focus**. The variant grows from its card: full screen on a phone (≤768 px), a wide viewer on a desktop. On a desktop, **Fit / 100%** shows a desktop frame scaled or at its real size.
- Back closes focus. So do Escape (which first closes an open tool) and the browser's back button.
- The stage keeps room for the dock (about 120 px), and on a desktop for the tool panel, from the start. Opening the dock or a tool never moves the variant.
- The dock slides in with the grow. The variant's frame starts loading only after that, so a heavy variant (a 3D scene compiling shaders) can't hold the dock back.

## The dock
- **The rail.** Undo last, **Select**, one pill per unsent change (a tap undoes that change), and **Send** with its count. While parts are selected, the rail shows the count with **Clear** and **Done** instead of the pills.
- **The tool strip** sits under the rail. A tool panel rises from behind the strip on a phone. On a desktop, it opens beside the variant at full height.
- **Phone panel.** It stops at half and full height. It follows a flick's velocity, resists past the top, and closes when dragged below half. The arrow keys on the handle move it between stops. The header stays fixed and the content scrolls.
- **Hiding the dock.** The pill at the top of the dock hides it: drag it down past half the dock, flick it, or tap it. Only a small tab stays at the bottom edge; drag it up or tap it to bring the dock back. A short slow pull springs back, and dragging past the ends resists. Opening a tool brings the dock back. The state is kept per board in localStorage (`pb-dock:<board>`). The stage's bottom room shrinks with it, but the variant is anchored to the top, so nothing moves.
- Motion is transform and opacity only, from the shared duration tokens. Reduced motion turns it off.

## Tools
Each tool is a module, `{id, label, applies(item), mount(panel, ctx)}`, mounted the first time it opens. `PB.tray.register(m)` adds or replaces one. `PB.tray.slot(id)` returns a tool's slot. A tool registered after its panel opened replaces it there.
- **`arrange: false`** on a tool leaves drags to the variant while the tool is open (a 3D model turns instead of moving). Product has it by default; `arrange: true` takes it back. `ctx.arrange(false | true | null)` switches it inside a tool, and `null` goes back to the tool's own setting.
- **Spacing**: padding, margin and gaps of the picked part(s), on the board's scale. The value shows with its token (`16 · space-4`), or "–" when a group's values differ. There are also drag handles in the frame (see the next section).
- **Arrange**: the extras. Exact moves (Across, Down) and size, layer (Bring forward, Send back), align (left, centre, right, top, middle, bottom) and distribute (across, down). Dragging needs no tool (see Selecting). Everything is CSS-only records.
- **Inputs**: the item's declared params (sliders, toggles, options), filtered to the selected parts' groups.
  - A variant can set one too: `parent.postMessage({pb: "set", key, value}, "*")` from the focused frame, for a declared key only. The value must pass the param: a number within its hard limits (past min or max it widens the slider), `#rrggbb`, one of the options, a boolean, or text (cleaned, cut to `maxLength`). Anything else is ignored. It then goes the way an Inputs change goes. A stream of sets on one key (a drag) is one change, and one Undo last brings back the value from before it. A tool does the same with `ctx.setVal(key, value)`.
  - A late echo is dropped: a set that matches a value the input left within the last second. It still counts while someone is using the variant (a press, or a key or wheel, until 120 ms after), so a colour wheel dragged back to an earlier colour works. So send a set from the pointer, key or wheel event itself, and don't answer `pb:values` with one.
- **View**: the frame (phone or desktop), the theme, a grid overlay, and part outlines.
- **Changes**: every change on the variant (tweaks, input changes, part notes), each with Undo. Undo last never takes a note, and a note's pill in the rail opens it. A note has a small **×** instead (also in the corner of its field, once there is a note to delete). One tap deletes it, and Undo last brings it back with its text, part and thread choice.
- **Product**: objects only (`level: "object"`). It is a slot that product-prototype's tuner mounts into.

`"tray": "auto"` (the default) gives Spacing, Arrange, View and Changes to every item, Inputs when it has params, and Product to an object. `"tray": ["spacing", "inputs"]` in component.json (or board.json, as the default for every item) names the tools instead. `check` fails a name that isn't a tool.

## Selecting and arranging
- One click picks a part: a click inside a picked part picks a smaller one, and Alt-click picks the smallest.
- **A pick can be moved at once.** The picked part (or group) gets its handles straight away: drag it to move it, drag its corner to resize it. Both snap to the grid's `base`, Alt drags free, and the arrow keys nudge by one step. These write the same records as Arrange. Spacing swaps these handles for its own.
- **The chip** above the dock names the picked part. Its back step selects the parent (named on the chip), **Inside** a smaller part, and **Note** opens the part's note over the variant. Nothing opens over the part on a plain pick. When the part has its own inputs, the note's "N sliders" button opens Inputs on them.
- **Touch**: only the picked part and its handle drag (the handle is bigger on touch). A swipe that starts anywhere else scrolls. A part taller than 70% of the frame moves by its grip only, so it still scrolls.
- **Phone**: a long-press starts selecting, and then each tap adds or drops a part. The Select toggle does the same.
- **Desktop**: Shift-, Cmd- or Ctrl-click toggles a part. On macOS, Ctrl-click opens the context menu, so use Shift or Cmd. A drag on empty space selects the parts it fully covers.
- Each selected part gets an outline and a number in an overlay. Nothing in the layout moves.
- There is no "click the left half" zone: on small parts the wrong half is too easy to hit, and it would take over plain taps.

## Spacing drags (the adjuster)
- In Spacing, the overlay shows padding (green), margin (violet) and gap (blue) as bands, with each value in px and its token. A value off the scale shows in a brick chip.
- Handles: the four padding edges, the gap between the first two children of a flex or grid box, and a grip that changes margin-left and margin-top.
- A drag snaps to the scale, and Alt drags in whole px. A click on a value chip makes it active, and the arrow keys then step it.

## The scale: tokens.json `grid`
```json
"grid": { "steps": "space", "base": 4, "max": 128, "scale": [0, 4, 8, 16], "snap": true }
```
Every key is optional. With no `grid`, the board snaps to its `space` tokens (plus 0).
- `steps` is one of:
  - `"space"`;
  - `"linear"`: every multiple of `base` up to `max`;
  - `"powers-of-2"`.
- `scale` lists the stops outright.
- `snap: false` turns snapping off.
- `base` is Arrange's step.

The operator picks the scale: show the same screen on two scales and record the pick. `check` warns about each space token the grid leaves off. `scripts/tweaks.mjs` (`gridOf`) is the one place the scale is worked out.

## One change record
`{variant, round, size, targets, label, part, prop, from, to, token}`
- `targets` lists selectors. Each is `[data-part="x"]` when that name is unique, else a path from `body` or from the nearest id. A group edit is one record with N targets. An old `{sel}` record still works (`pb.mjs upgrade --write` converts it).
- `prop` is one of:
  - `padding-*`, `margin-*`, `row-gap`, `column-gap`, `width` or `height`: px, where `from` is the built value;
  - `z-index`: `static: true` adds `position: relative`;
  - `translate-x` or `translate-y`: an additive move, where `to` is a number or one number per target (align, distribute). `own` is there when the parts' own CSS already has a `translate`: `[x, y]` per target, and the moves start from it. A record without `own` starts from 0;
  - `--p-*` on `:root`: an input, `variant: "all"`, with its `param` key.
- `text` (optional, up to 60 characters) is what the Changes list and the send show instead of `prop from → to`, such as a product tool's own wording.
- `token` is the space token for `to`, or null. A sent change that is then undone is sent again as a `revert` record, or as `to = from`.
- Records are saved with the page's drafts (`picks/<id>`), so a reload shows them again. They are listed in Changes, counted by Send, and sent in `tweaks`. Input values also go in `changes`, for `pb.mjs apply`.
- `tweakCSS` (`scripts/tweaks.mjs`) writes them for both the preview and the build. Each record becomes one rule with a selector list. Moves are summed per target into one `translate`. A token is written as `var(--t-space-5, 24px)`.

## Using a send's tweaks (sub-conductor)
1. Start the next round from the variant they were made on (`base`, or a copy of it).
2. Paste the send's `tweaks` into that variant's entry in `component.json` as `"tweaks": [ … ]`. The build adds them as one `<style data-pb-tweaks>`, so the round shows exactly what was changed, with no hand-written CSS. Records with `variant: "all"` belong on every variant, or apply them with `pb.mjs apply` (the send's `changes`).
3. When you next edit that variant's CSS, fold each record into its own rule, using `var(--t-space-*)`, and drop it from `tweaks`.
4. proto-to-code converts the built variant, so records still in `tweaks` reach the site. Fold them first for clean code.

The send is a compact change list: records and values, never markup. Read it, not the page.

## Limits
- Component pages only. `board.html` and the local combined page have no tray.
- An embedded child (`pb-use` in its own frame) is changed on its own page.
- Drawn SVG parts have no padding. A part with `position: absolute` moves by translate in Arrange, or by margin in Spacing.
