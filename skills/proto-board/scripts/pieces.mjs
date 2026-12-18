// Build upward from existing pieces (reference/hierarchy.md): the levels a board item can have, the skills' modules that
// own a piece a board must include by reference, and a copy detector that finds a board file re-implementing one of them.
import { readFileSync, existsSync, readdirSync } from "node:fs"
import { join, basename, relative } from "node:path"
import { homedir } from "node:os"

// Smallest first. A piece may embed pieces of its own level or below, never above.
export const LEVELS = ["token", "element", "component", "object", "page", "flow"]
export const RANK = { token: 0, element: 1, component: 2, object: 2, page: 3, flow: 4 }

// Modules that own a piece, and how a board includes it instead of copying. A skill that adds a hook adds its file here.
let SKILLS = join(homedir(), ".claude/skills")
export const useSkills = (dir) => { SKILLS = dir; owned = null }   // tests point it at a staged copy
// product-prototype's own leaves (branches/**/product.json): a board may show one bare, as product-prototype:<folder>.
export function skillLeaves() {
  const out = new Map(), walk = (d) => { let es = []; try { es = readdirSync(d, { withFileTypes: true }) } catch { return }
    for (const e of es) { const p = join(d, e.name); if (e.isDirectory()) walk(p); else if (e.name === "product.json") out.set(basename(d), relative(SKILLS, d)) } }
  walk(join(SKILLS, "product-prototype", "branches")); return out
}
export const OWNED = [
  { skill: "product-prototype", files: ["template/viewer.js", "template/engrave.js", "template/proof.js", "template/tune-core.js"],
    use: "PP.mount(el, spec, {extras}) with the product's spec (closure.engrave for marks); ask product-prototype for a missing hook",
    generated: /^\/\/ lib\/pp\.mjs: written by product-prototype's board\.mjs/ },
]

// Code is compared as 12-token runs with identifiers blanked, so renamed variables and moved lines still match. A named
// function of at least 150 runs counts as copied when 45% of its runs appear in the board file; unrelated files share
// well under 10% (measured 2026-12-14 on two real boards against product-prototype's modules).
const K = 12, MIN = 150, SHARE = 0.45
const KW = new Set("function return const let var if else for while of in new this Math true false null".split(" "))
const toks = (s) => (s.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "").match(/[A-Za-z_$][\w$]*|\d+(?:\.\d+)?|[^\s\w]/g) || []).map((x) => (/^[A-Za-z_$]/.test(x) && !KW.has(x) ? "I" : x))
const runs = (t) => { const s = new Set(); for (let i = 0; i + K <= t.length; i++) s.add(t.slice(i, i + K).join(" ")); return s }
function fns(src) {   // named functions (function f(…){…}, const f = (…) => {…}) with their bodies, by brace matching
  const out = [], re = /(?:function\s+([A-Za-z_$][\w$]*)\s*\(|(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:function\b[^(]*)?\([^)]*\)\s*(?:=>)?\s*\{)/g
  for (const m of src.matchAll(re)) { const open = src.indexOf("{", m.index + m[0].length - 1); let d = 0, i = open
    for (; i < src.length; i++) { const c = src[i]; if (c === "{") d++; else if (c === "}" && --d === 0) break }
    out.push({ name: m[1] || m[2], body: src.slice(m.index, i + 1) }) }
  return out
}
// Word for word, but a module the owner writes for a board may swap a dynamic import for what the page provides
// (product-prototype's board.mjs: three.js from window.PPThree, model export refused), so those count as the same.
const flat = (s) => s.replace(/await (?:import\([A-Z_]+\)|globalThis\.\w+|Promise\.reject\(new Error\((?:"[^"]*"|\\"[^"]*\\")\)\))/g, "await IMPORT").replace(/\s+/g, " ").trim()
let owned = null
function ownedFns() {
  if (owned) return owned; owned = []
  for (const o of OWNED) for (const f of o.files) { const p = join(SKILLS, o.skill, f); if (!existsSync(p)) continue
    for (const fn of fns(readFileSync(p, "utf8"))) { const r = runs(toks(fn.body)); if (r.size >= MIN) owned.push({ ...o, file: f, name: fn.name, runs: r, flat: flat(fn.body) }) } }
  return owned
}
// The owned functions a piece of board text copies: [{skill, file, name, share, use}]
export function copiesIn(text) {
  const mine = runs(toks(text)), whole = flat(text), out = []
  for (const f of ownedFns()) { let n = 0; for (const x of f.runs) if (mine.has(x)) n++; if (n / f.runs.size >= SHARE) out.push({ skill: f.skill, file: f.file, name: f.name, share: Math.round((100 * n) / f.runs.size), use: f.use, verbatim: whole.includes(f.flat) }) }
  return out
}
