# Drawn components

Read this when a component's variant draws its figure in script (a character, a mascot, a rig, a chart drawn into an `<svg>`) rather than in markup. A drawn figure works on the board like any other component in two ways:
- the operator can select a part of it (a foot, a strand of hair) and leave a note on that part;
- sliders tune the drawing, and their values persist and ride with sends.

Both need the drawing to say what its parts are and which numbers are tunable.

## Name the parts
- Put `data-part` on each group someone might point at, and `data-part-label` with the words a person would use: `<g data-part="her-foot-l" data-part-label="Her left foot">`.
- Nest the groups the way the figure nests: figure › leg › foot › shoe. Select a part starts on the nearest named group, and "Larger part" and "Smaller part" step along that chain. The note is titled with the chain, for example "A: Her › Left leg › Her left foot".
- A figure drawn more than once (poses on a sheet) gives each copy its own ids (`her-3-foot-near`) and the same `data-part-base` (`her-foot-near`). A slider declared on the base then shows whichever copy is picked.
- Ids are stable and unique within a variant. Name both sides (`-l`, `-r`) and both figures (`her-`, `him-`), because a note on "foot" can't say which one.
- Name what people comment on, not every path. A dozen to a few dozen parts per figure is normal; a stroke or a highlight inside a part needs no name of its own.
- `check` warns about each script that draws (`createElementNS`, or SVG markup in a string) and names no parts.

## Make the numbers tunable
- Read each tunable number or switch with `pbv("key", fallback, "part")`. Every variant has `pbv`: it returns the slider's value once the param is declared, and the fallback until then. The third argument is the `data-part` the number moves.
- Redraw when the values change: `addEventListener("pb:values", draw)`. Values persist per page (`tune/<id>`), survive a refresh, and ride with every send.
- `pb.mjs params <board> <id>` lists a declaration for every `pbv` call no param declares yet, as described below. `--write` adds them to component.json. `check` warns while any `pbv` key is undeclared.
  - A number fallback becomes a range: from 0 (or below, for a negative fallback) up past twice the fallback, with step 1, 0.1 or 0.01 by the fallback's size. A `true` or `false` fallback becomes a toggle.
  - Each declaration goes under its part, and the group takes the part's `data-part-label`. Narrow the ranges by hand once they're written.
- Keys are short and say what moves: `foot-len`, `toe-up`, `head-tilt`, `strand-sway`. One key per number. A value two parts share is one key, read in both places.

## On the page
When the operator selects a part that has sliders, the panel shows that part's sliders, nearest part first. So picking her foot shows the foot's sliders even when the foot sits inside her leg. The note overlay also gets a button, for example "Her left foot: 2 sliders", that jumps to them. Selecting a part with no sliders of its own leaves the panel as it was.

## Example
```js
function draw() {
  const len = pbv("foot-len", 14, "her-foot-l"), toe = pbv("toe-up", 3, "her-foot-l"), tilt = pbv("head-tilt", -4, "her-head")
  svg.innerHTML = `<g data-part="her" data-part-label="Her">
    <g data-part="her-head" data-part-label="Her head" transform="rotate(${tilt} 60 30)">…</g>
    <g data-part="her-leg-l" data-part-label="Her left leg">…
      <g data-part="her-foot-l" data-part-label="Her left foot"><path d="M55 140 h${len} l0 ${-toe} z"/></g></g></g>`
}
draw(); addEventListener("pb:values", draw)
```
