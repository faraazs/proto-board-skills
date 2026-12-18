#!/usr/bin/env node
// proto-to-code: check that the site's components still mirror the board's tree. Exit 1 on drift.
// Usage: node map-check.mjs <board dir> <site dir>
// Reads the board (board-graph.mjs, the same graph convert.mjs --board writes from) and
// <site>/components/components.map.json plus the component files it names. Read only. Node 20+, no dependencies.
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { graphOf, mapEntry } from "./board-graph.mjs";

const [boardDir, siteDir] = process.argv.slice(2);
if (!boardDir || !siteDir) { console.log("usage: node map-check.mjs <board dir> <site dir>"); process.exit(2); }
const mapFile = join(siteDir, "components/components.map.json");
if (!existsSync(mapFile)) { console.log(`map-check: no ${mapFile}; run convert.mjs --board first`); process.exit(1); }
const map = JSON.parse(readFileSync(mapFile, "utf8")).components || {};
const g = graphOf(boardDir);
const want = new Map();
for (const id of g.nodes.keys()) want.set(id, mapEntry(g, id));
for (const s of g.sharedNodes.values()) want.set(s.key, mapEntry(g, s.key));

const bad = [];
const regen = new Set();
const read = (rel) => (existsSync(join(siteDir, rel)) ? readFileSync(join(siteDir, rel), "utf8") : null);
const cssOf = (rel) => (read(rel.replace(/\.tsx$/, ".module.css")) || (rel.endsWith(".module.css") ? read(rel) : "") || "").replace(/\/\*[\s\S]*?\*\//g, "");

// 1. twins: every board component has code, every code component has a board component
for (const [id, w] of want) {
  const m = map[id];
  if (!m) { bad.push(`no code twin: ${id} (not in the map)`); regen.add(id); continue; }
  if (!read(m.path)) { bad.push(`no code twin: ${id} (${m.path} missing)`); regen.add(id); continue; }
  if (m.variant !== w.variant) { bad.push(`stale: ${id} is ${m.variant} in code, the board now has ${w.variant}`); regen.add(id); }
  else if (m.madeOf.join() !== w.madeOf.join()) { bad.push(`stale: ${id} is made of ${w.madeOf.join(", ") || "nothing"} on the board, ${m.madeOf.join(", ") || "nothing"} in the map`); regen.add(id); }
}
for (const id of Object.keys(map)) if (!want.has(id)) bad.push(`no board component: ${id} (${map[id].path}) is in the map but not on the board`);

// 2. imports: a parent imports exactly the children the board says it is made of
const idOfDir = new Map(Object.entries(map).map(([id, m]) => [dirname(m.path), id]));
const importsOf = (tsx) => [...tsx.matchAll(/import\s+(?:[^"';]+\s+from\s+)?["']@\/(components\/[^"']+)["']/g)].map((x) => idOfDir.get(dirname(x[1]))).filter(Boolean);
const partsOf = (tsx) => [...(tsx || "").matchAll(/data-part="([^"]+)"/g)].map((x) => x[1]);
const rootClassOf = (tsx) => (/className=\{(?:`\$\{)?styles(?:\.([\w$]+)|\["([^"]+)"\])/.exec(tsx || "") || []).slice(1).find(Boolean);
for (const [id, w] of want) {
  const m = map[id]; if (!m || !m.path.endsWith(".tsx")) continue;
  const tsx = read(m.path); if (!tsx) continue;
  const css = cssOf(m.path);
  const got = new Set(importsOf(tsx).filter((x) => x !== id));
  for (const k of w.madeOf) if (!got.has(k)) bad.push(`missing import: ${id} is made of ${k} on the board, but ${m.path} does not import it`);
  for (const k of got) if (!w.madeOf.includes(k)) bad.push(`extra import: ${m.path} imports ${k}, which ${id} is not made of on the board`);
  // 3. inlined: a child's parts or root class showing up in the parent instead of an import
  const own = g.nodes.get(id)?.own || "";
  for (const k of w.madeOf) {
    const cm = map[k]; if (!cm) continue;
    const ctsx = cm.path.endsWith(".tsx") ? read(cm.path) : null;
    const parts = partsOf(ctsx).filter((p) => !own.includes(`data-part="${p}"`) && tsx.includes(`data-part="${p}"`));
    const childClasses = ctsx ? [rootClassOf(ctsx)].filter(Boolean)
      : [...new Set([...(cssOf(cm.path)).matchAll(/\.(-?[_a-zA-Z][\w-]*)(?=[^{}]*\{)/g)].map((x) => x[1]))];
    const ownHas = (c) => new RegExp(`(class="[^"]*\\b|\\.)${c.replace(/[-$]/g, "\\$&")}(?![\\w-])`).test(own);
    const classes = childClasses.filter((c) => !ownHas(c) && (new RegExp(`\\.${c.replace(/[-$]/g, "\\$&")}(?![\\w-])[^{}]*\\{`).test(css) || new RegExp(`styles(\\.${c.replace(/\$/g, "\\$")}\\b|\\["${c}"\\])`).test(tsx)));
    if (parts.length || classes.length) bad.push(`inlined: ${id} carries ${k}'s ${[parts.length ? `parts ${parts.slice(0, 4).join(", ")}` : "", classes.length ? `classes ${classes.slice(0, 4).map((c) => "." + c).join(", ")}` : ""].filter(Boolean).join(" and ")}; import ${k} instead`);
  }
}
for (const b of bad) console.log(`- ${b}`);
if (regen.size) console.log(`regenerate: node convert.mjs --board ${boardDir} --out <staging> --only ${[...regen].join(",")}`);
const edges = [...want.values()].reduce((a, w) => a + w.madeOf.length, 0);
console.log(bad.length ? `map-check: ${bad.length} problem(s)` : `map-check: ok (${want.size} components, ${edges} edges)`);
process.exit(bad.length ? 1 : 0);
