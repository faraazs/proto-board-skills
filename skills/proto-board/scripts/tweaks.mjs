// Tray tweaks: the board's spacing scale (for Adjust's snapping) and the CSS a list of tweak records makes.
// One home for both: pb.mjs puts the scale in each component page's data and writes tweakCSS into the page, where
// it previews tweaks in the variant frames; a variant entry's "tweaks" in component.json is built in with the same
// function, so the next round shows exactly what was dragged. reference/tray.md.

// tokens.json "grid": {steps: "space" | "linear" | "powers-of-2", base: 4, max: 128, scale: [px…]}, all optional.
// "space" (the default) snaps to the board's own space tokens; "linear" to every multiple of base; "powers-of-2" to
// 2, 4, 8, 16…; "scale" lists the stops outright. 0 is always a stop. names maps a px value to its space token.
export function gridOf(t = {}) {
  const g = t.grid && typeof t.grid === "object" ? t.grid : {}, base = +g.base > 0 ? +g.base : 4, max = +g.max > 0 ? +g.max : 128
  const names = {}
  for (const [k, v] of Object.entries(t.space || {})) { const s = String(v).trim(), n = parseFloat(s); if (/^\d+(\.\d+)?px$/.test(s) && !(n in names)) names[n] = `space-${k}` }
  const steps = Array.isArray(g.scale) ? "scale" : ["linear", "powers-of-2"].includes(g.steps) ? g.steps : Object.keys(names).length ? "space" : "linear"
  let scale = []
  if (steps === "scale") scale = g.scale.map(Number).filter((n) => Number.isFinite(n) && n >= 0)
  else if (steps === "space") scale = Object.keys(names).map(Number)
  else if (steps === "linear") for (let v = base; v <= max; v += base) scale.push(v)
  else for (let v = 2; v <= max; v *= 2) scale.push(v)
  scale = [...new Set([0, ...scale])].sort((a, b) => a - b)
  return { steps, base, scale, names, snap: g.snap !== false }
}

// The space tokens a non-"space" grid leaves off its stops, for check to warn about.
export const offGrid = (t = {}) => { const g = gridOf(t); return g.steps === "space" ? [] : Object.entries(g.names).filter(([px]) => !g.scale.includes(+px)).map(([px, n]) => `${n} (${px}px)`) }

// tweak records: {variant, round, size, targets, label, part, prop, from, to, token}, the one change record for the
// tray's Spacing, Arrange and Inputs (reference/tray.md). One edit is one record, however many parts it touches:
// targets lists their selectors ([data-part="x"] or a path); an older record's single "sel" still reads as one target.
// prop is a spacing side (padding-*, margin-*, row-gap, column-gap), an Arrange prop (width, height, z-index, with
// static: true adding position:relative so it takes; translate-x and translate-y are moves: they add up per part, and
// "to" is one px number or one per target, as align and distribute write), or an input's --p-* variable on :root.
// own (moves only, optional): [x, y] per target, where the part's own CSS already puts it. The moves start from there;
// without it they start from 0. A later round's own already counts the moves built into that round, so it starts afresh.
// Plain selectors only; a token writes var(--t-<token>, <px>) so the value follows the token. Each record is one rule
// with a selector list, in record order, so a later edit wins; the moves come last, one rule per resulting offset.
// Self-contained: the page runs it from its toString().
export function tweakCSS(list) {
  const PX = /^(padding|margin)-(top|right|bottom|left)$|^(row|column)-gap$|^(width|height)$/, UNITS = /^(px|em|rem|%|deg|ms|s|vw|vh|fr|mm|pt)$/
  const okSel = (x) => typeof x === "string" && !!x && !/[{}<;\\]/.test(x), out = [], moves = new Map()
  const okOwn = (o) => Array.isArray(o) && o.length === 2 && o.every((v) => Number.isFinite(v) || (typeof v === "string" && /^(-?[\d.]+%|calc\(-?[\d.]+% [+-] [\d.]+px\))$/.test(v)))
  const sum = (o, m) => (typeof o === "string" ? (m ? `calc(${o} + ${m}px)` : o) : o ? `${Math.round((o + m) * 100) / 100}px` : `${m}px`)
  for (const t of list || []) {
    if (!t || t.revert) continue
    const tg = (Array.isArray(t.targets) ? t.targets : [t.sel]).filter(okSel), p = t.prop || ""; if (!tg.length) continue
    if (p === "translate-x" || p === "translate-y") { const k = p === "translate-x" ? 0 : 1
      tg.forEach((s, i) => { const v = Array.isArray(t.to) ? +t.to[i] : +t.to; if (!Number.isFinite(v)) return; const own = Array.isArray(t.own) && okOwn(t.own[i]) ? t.own[i] : null, m = moves.get(s)
        if (!m || (own && t.round > m.round)) moves.set(s, { by: [k ? 0 : v, k ? v : 0], own, round: t.round }); else m.by[k] += v }); continue }
    let d = ""
    if (/^--p-[a-z0-9-]+$/.test(p)) { if (tg.join() !== ":root") continue
      const v = typeof t.to === "boolean" ? (t.to ? "1" : "0") : typeof t.to === "number" && Number.isFinite(t.to) ? `${t.to}${UNITS.test(t.unit || "") ? t.unit : ""}` : typeof t.to === "string" ? (t.type === "text" ? `"${t.to.replace(/[\u0000-\u001f;{}<>"\\]/g, "").replace(/\/\*/g, "/\\2a ").replace(/\*\//g, "*\\2f ")}"` : t.to.replace(/[;{}<>"'\\]/g, "")) : null
      if (v == null) continue; d = `${p}:${v} !important` }
    else if (!Number.isFinite(+t.to) || typeof t.to === "boolean") continue
    else if (p === "z-index") d = `z-index:${Math.round(+t.to)} !important${t.static ? ";position:relative !important" : ""}`
    else if (PX.test(p)) d = `${p}:${/^space-[a-z0-9-]+$/.test(t.token || "") ? `var(--t-${t.token}, ${+t.to}px)` : `${+t.to}px`} !important`
    else continue
    out.push(`${tg.join(",")}{${d}}`)
  }
  const by = new Map(); for (const [s, { by: [x, y], own }] of moves) { if (!x && !y && !own) continue; const k = `${sum(own && own[0], x)} ${sum(own && own[1], y)}`; if (!by.has(k)) by.set(k, []); by.get(k).push(s) }
  for (const [v, ss] of by) out.push(`${ss.join(",")}{translate:${v} !important}`)
  return out.join("\n")
}
