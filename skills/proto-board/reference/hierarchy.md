# Build upward from existing pieces

The one rule for every board in every project, every skill that draws on one (product-prototype, proto-to-code) and every session that starts a board or a thread. Small pieces make components, components make pages, and pages make the site. A piece is drawn once, by its owner, and everything above it includes it by reference, so the shared pool of pieces and skills stays the one place to improve them.

## The rule
1. **Every item has a level:** `token`, `element`, `component`, `object` (a 3D product or prop), `page` or `flow`. A piece embeds pieces of its own level or smaller, never larger. `object` ranks with `component`.
2. **Every item says what it's made of.** The build reads most of it from the item's variants:
   - the components it embeds (`<pb-use ref="…">`);
   - the brand pieces it names (`@wordmark`, `{{brand.…}}`);
   - the products it names (`@product:…`).
   For pieces from outside the board, such as a product-prototype model, the item declares them in component.json `"reuses"`, in the forms `inventory` prints: `@f`, `@product:<id>`, a component on this board, `<board path>/<id>` for another board in the repository, or `product-prototype:<id>` for a product in the repository or one of the skill's leaves (the bare container of a kind, by its folder name). check fails an entry that names nothing that exists. An item made of nothing that exists yet says so with `"reuses": []`.
3. **Include, never redraw.** Use an existing piece through its reference: `pb-use`, `@brand` and `@product` refs, `pb-include`, or a product-prototype model through `lib/pp.mjs` (below). Never copy its markup, code or geometry into a board or a lib, even adapted.
4. **A missing hook is a request, not a copy.** When the owner's piece can't do what the board needs (add an engraving, put an object beside it), the board shows a labelled stub in that place ("Engraved cap: waiting on product-prototype's engrave hook"). The session asks the owning skill's session for the hook, through skill-smith, and the board switches to it once the hook is installed.

## A product's model on any board
`node ~/.claude/skills/product-prototype/scripts/board.mjs lib <board>` writes `lib/pp.mjs` and sets board.json's `"lib": {"pp": "lib/pp.mjs"}`. A variant then reads `PBLib.pp`: `PP.model(T, spec, {labelSvg, renderer})` returns the product as a three.js group in mm for the variant's own scene, `PP.mount(el, spec, label, {extras})` draws the product with the board's objects beside it, and `PPengrave` has the engraving. The spec is the product's built `out/spec.json`. Record it with `"reuses": ["product-prototype:<id>"]`. Run the command again after product-prototype changes; never edit the file.

## Start step: before a new board, item or thread
1. `node pb.mjs inventory <board>` lists what exists: this board's items with their levels and what they're made of; every other board in the repository and its items; brand pieces; products; product-prototype's products (each one a model `PP.mount` draws); the hooks skills offer; and what `uses.json` says other boards use. `--repo <dir>` reads another checkout.
2. Write down what the new item reuses: `node pb.mjs level <board> <id> <level> --reuses "a,b"` (comma-separated). Embed those pieces in round 1.
3. Draw new only what isn't in the list, at the smallest level that fits. If two items will need it, make it its own item first.

## What check fails
- An item with no level, or with nothing it's made of and no `reuses`.
- An item that embeds a larger level than its own.
- A `reuses` entry that names nothing that exists.
- A variant or a board lib that copies a function a skill owns (product-prototype's `crimp()` or `screwCap()`, for example). It compares code as 12-token runs with names blanked, so a renamed or reordered copy still matches. The list of owned modules and how to include each one is `OWNED` in `scripts/pieces.mjs`; a skill that adds a hook adds its file there. A lib the owning skill writes itself (product-prototype's `lib/pp.mjs` from `board.mjs`, marked on its first line) is the include, not a copy, as long as its functions match the owner's word for word (a dynamic import swapped for what the page provides still counts as the same).
- A brand piece drawn by hand: the logo pasted in, or the brand name typed as text (this existed before).
Delete the copy and include the piece. Don't silence the check.

These are `pb.mjs check` failures. `build` still builds, so a board mid-migration can still be published, but it isn't done until check passes. Copies between two boards' own components stay a warning (`… all define …`): one of them should embed the other. The single-page board (`board.html`) has no build, so there the rule is followed by hand.

## Existing boards
Boards made before this rule fail check until each item has a level and says what it's made of. The board's orchestrator runs `pb.mjs inventory`, sets each level, and moves copies to references, one round at a time. Each item's own owner does its item.
