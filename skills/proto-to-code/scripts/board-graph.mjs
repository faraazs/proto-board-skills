// proto-to-code: the board's component graph, read the same way by convert.mjs --board and map-check.mjs.
// A board folder (proto-board) has board.json, components/<id>/component.json with rounds and variants, and shared/.
// For each component: the variant the board has chosen, the components it embeds (pb-use) and the shared includes
// (pb-include src="shared/…") it reads. Read only. Node 20+, no dependencies.
import { readFileSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";

const words = (s) => String(s).replace(/([a-z0-9])([A-Z])/g, "$1 $2").split(/[^A-Za-z0-9]+/).filter(Boolean);
export const pascal = (s) => { const p = words(s).map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase()).join("") || "Part"; return /^[0-9]/.test(p) ? "P" + p : p; };
export const sha8 = (t) => createHash("sha256").update(t).digest("hex").slice(0, 12);

const INCLUDE = /<pb-include\s+src="([^"]+)"\s*>\s*<\/pb-include>/g;
const USE = /<pb-use\s+([^>]*)>\s*<\/pb-use>/g;
const attrsOf = (t) => Object.fromEntries([...t.matchAll(/([a-z]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));

// A shared include's code twin: shared/grind-dial/dial.html -> components/shared/GrindDialDial/
export const sharedKey = (src) => src.replace(/\.[a-z0-9]+$/i, "");
export const sharedName = (src) => pascal(src.replace(/^shared\//, "").replace(/\.[a-z0-9]+$/i, ""));

export function loadBoard(dir) {
  const B = resolve(dir);
  if (!existsSync(join(B, "board.json"))) throw new Error(`no board.json in ${B}`);
  const board = JSON.parse(readFileSync(join(B, "board.json"), "utf8"));
  const comps = new Map();
  for (const e of board.components || []) {
    const f = join(B, "components", e.id, "component.json");
    if (existsSync(f)) comps.set(e.id, { entry: e, c: JSON.parse(readFileSync(f, "utf8")) });
  }
  return { B, board, comps };
}

// The board's chosen variant: the latest round that has a pick, else the latest round's recommended variant, else
// its first. The same rule proto-board uses for a bare pb-use ref, so a parent's built page and the code agree.
export function pickOf(c) {
  const rounds = c.rounds || [];
  if (!rounds.length) return null;
  const r = rounds[rounds.length - 1];
  const picked = [...rounds].reverse().find((x) => x.picked && x.variants.some((v) => v.label === x.picked));
  const v = picked ? picked.variants.find((x) => x.label === picked.picked) : r.variants.find((x) => x.recommended) || r.variants[0];
  if (!v) return null;
  const n = picked ? picked.n : r.n;
  return { round: n, label: v.label, file: v.file, variant: `r${n}-${v.label}`, how: picked ? "picked" : v.recommended ? "recommended" : "first" };
}

// The variant's own source with its component-local includes filled. Shared includes and pb-use stay as they are.
function localText(B, id, html, depth = 0) {
  return html.replace(INCLUDE, (m, src) => {
    if (src.startsWith("shared/") || src.startsWith("@") || depth > 4) return m;
    const f = join(B, "components", id, src);
    return existsSync(f) ? localText(B, id, readFileSync(f, "utf8"), depth + 1) : m;
  });
}
// A shared include's full text as the build inlines it (its own includes filled, relative to the board).
export function sharedText(B, src, depth = 0) {
  const f = join(B, src);
  if (!existsSync(f)) return null;
  return readFileSync(f, "utf8").replace(INCLUDE, (m, s) => (depth > 4 ? m : (s.startsWith("shared/") ? sharedText(B, s, depth + 1) : null) ?? m));
}

// The graph: id -> { id, name, pick, built, uses: [{id, mode, ref}], shared: [src], url }, plus shared nodes.
export function graphOf(dir) {
  const { B, board, comps } = loadBoard(dir);
  const nodes = new Map();
  for (const [id, { entry, c }] of comps) {
    const pick = pickOf(c);
    if (!pick) continue;
    const raw = existsSync(join(B, "components", id, pick.file)) ? readFileSync(join(B, "components", id, pick.file), "utf8") : "";
    const text = localText(B, id, raw);
    const uses = [];
    for (const m of text.matchAll(USE)) {
      const a = attrsOf(m[1]); if (!a.ref) continue;
      const inline = /(^|\s)inline(\s|$|=)/.test(m[1].replace(/"[^"]*"/g, '""'));
      const [cid, label] = a.ref.split("@");
      if (cid !== id && !uses.some((u) => u.id === cid)) uses.push({ id: cid, mode: inline ? "inline" : "framed", ref: a.ref, label: label || null });
    }
    const shared = [...new Set([...text.matchAll(INCLUDE)].map((m) => m[1]).filter((s) => s.startsWith("shared/")))];
    nodes.set(id, { id, name: pascal(id), pick, title: c.title || entry.title || id, url: entry.url || null,
      built: join(B, "out", id, "v", id, `${pick.variant}.html`), uses, shared,
      own: text.replace(USE, "").replace(INCLUDE, "") }); // its own source: no children, no shared includes
  }
  const sharedNodes = new Map();
  for (const n of nodes.values()) for (const src of n.shared) {
    if (!sharedNodes.has(src)) { const t = sharedText(B, src); sharedNodes.set(src, { src, key: sharedKey(src), name: sharedName(src), text: t, hash: t == null ? null : sha8(t), users: [] }); }
    sharedNodes.get(src).users.push(n.id);
  }
  // used by: who embeds or includes each node
  for (const n of nodes.values()) n.usedIn = [...nodes.values()].filter((p) => p.uses.some((u) => u.id === n.id)).map((p) => p.id);
  return { B, board, nodes, sharedNodes };
}

// The map entry the converter writes for one node (and map-check compares against).
export function mapEntry(g, id) {
  const n = g.nodes.get(id);
  if (n) return { path: `components/${n.name}/${n.name}.tsx`, variant: n.pick.variant, madeOf: [...n.uses.map((u) => u.id), ...n.shared.map(sharedKey)], usedIn: n.usedIn, board: n.url || `${g.B}#${id}` };
  const s = [...g.sharedNodes.values()].find((x) => x.key === id);
  if (!s) return null;
  const markup = hasMarkup(s.text || "");
  return { path: `components/shared/${s.name}/${s.name}${markup ? ".tsx" : ".module.css"}`, variant: `sha-${s.hash}`, madeOf: [], usedIn: s.users, board: s.src };
}
export const hasMarkup = (t) => /<[a-zA-Z]/.test(t.replace(/<style\b[\s\S]*?<\/style>/gi, "").replace(/<script\b[\s\S]*?<\/script>/gi, "").replace(/<link\b[^>]*>/gi, "").replace(/<!--[\s\S]*?-->/g, ""));
