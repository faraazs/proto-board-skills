// refs.mjs: the one resolver for @refs that name a shared record. proto-board's pb.mjs, product-prototype and
// catalog-review all use this file; no skill keeps its own copy. Brand pieces (@wordmark, @icon:…) are filled by pb.mjs
// from the brand source; this file covers @product refs, read from the product index
// (tools/product-review/products.index.json, written by product-review-skills).
//
//   @product:<family>                 finasteride
//   @product:<family>/<variant>       enclomiphene/12.5mg (dots and hyphens inside, never at the end)
//   field: a dot path in the record. A variant field that's missing falls back to the family (warnings are inherited).
//
// Price guard: a field whose path names price, cost, wholesale, margin or supplier is refused, whatever the index holds.
//
// CLI:
//   node refs.mjs get   <index.json> <@ref> [field]     the value, as JSON
//   node refs.mjs list  <index.json>                    every product and variant, one line each
//   node refs.mjs check <index.json> <file>…            every @product ref in the files; exits 1 on a bad one
//   node refs.mjs uses  <out.json> <board>…             merge boards' out/refs.json into one {ref: [{page, url, commit}]}
//   (pb.mjs build does this by itself for a board that uses @product: see updateUses)
import { readFileSync, writeFileSync, existsSync, renameSync, mkdirSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

export const PRODUCT = /@product:([a-z][a-z0-9-]*)(?:\/([a-z0-9]+(?:[.-][a-z0-9]+)*))?/;
export const PRODUCT_G = new RegExp(PRODUCT.source, "g");
export const PRIVATE = /price|cost|wholesale|margin|supplier/i;
const FIELD = /^[A-Za-z_][\w-]*(?:\.[\w-]+)*$/;

export function parseProduct(ref) {
  const m = String(ref).match(new RegExp(`^${PRODUCT.source}$`));
  return m ? { family: m[1], variant: m[2] || null } : null;
}

// One lookup. Returns {value} or {error}, never throws.
export function lookup(index, ref, field) {
  const p = parseProduct(ref); if (!p) return { error: `"${ref}" isn't an @product ref` };
  const prods = (index && index.products) || {};
  const fam = prods[p.family]; if (!fam) return { error: `no product ${p.family}` };
  const v = p.variant ? (fam.variants || {})[p.variant] : null;
  if (p.variant && !v) return { error: `${p.family} has no variant ${p.variant} (has ${Object.keys(fam.variants || {}).join(", ") || "none"})` };
  if (!field) return { value: p.variant ? { ...fam, ...v, variants: undefined, family: p.family, variant: p.variant } : { ...fam, family: p.family } };
  if (!FIELD.test(field)) return { error: `field "${field}": a dot path such as strength or warnings.0` };
  if (PRIVATE.test(field)) return { error: `field "${field}" names prices or suppliers, which never go on a page` };
  const at = (o) => field.split(".").reduce((x, k) => (x == null ? undefined : x[k]), o);
  let val = v ? at(v) : undefined; if (val === undefined) val = at(fam);
  if (val === undefined && field === "page") return { error: `${p.family} has no page yet (the index gives each product a "page" once it's published)` };
  return val === undefined ? { error: `${ref} has no field ${field}` } : { value: val };
}

// Every @product ref in a piece of HTML, with the field when it sits in <pb-ref … field="…">.
export function productRefsIn(html) {
  const out = [];
  for (const m of html.matchAll(/<pb-ref\b([^>]*)>/g)) {
    const a = m[1], ref = (a.match(/\bref\s*=\s*(?:"|')([^"']*)(?:"|')/) || [])[1], field = (a.match(/\bfield\s*=\s*(?:"|')([^"']*)(?:"|')/) || [])[1];
    if (ref) out.push({ ref, field: field || null, tag: "pb-ref" });
  }
  for (const m of html.matchAll(/\b(?:href|src)\s*=\s*(?:"|')(@product:[^"']*)(?:"|')/g)) out.push({ ref: m[1], field: "page", tag: "link" });
  return out;
}

export const listProducts = (index) => Object.entries((index && index.products) || {}).flatMap(([id, f]) =>
  [`@product:${id}  ${f.name || ""}${f.cat ? ` · ${f.cat}` : ""}`, ...Object.entries(f.variants || {}).map(([s, v]) => `@product:${id}/${s}  ${v.strength || ""} ${v.form || ""}`.trimEnd())]);

// Merge boards' out/refs.json ({ref: [{page, url, commit}]}) into one file, sorted, so a product page lists its users.
export function mergeUses(boards) {
  const all = {};
  for (const b of boards) { const f = join(resolve(b), "out", "refs.json"); if (!existsSync(f)) continue;
    for (const [ref, uses] of Object.entries(JSON.parse(readFileSync(f, "utf8")))) for (const u of uses) {
      const list = (all[ref] ||= []); if (!list.some((x) => x.page === u.page && x.url === u.url)) list.push(u) } }
  return Object.fromEntries(Object.keys(all).sort().map((k) => [k, all[k].sort((a, b) => String(a.page).localeCompare(b.page))]));
}

// Replace one board's entries in a shared uses file, keeping every other board's. Each entry carries its board key, so a
// ref the board stopped using drops out on its next build. Returns true when the file changed.
export function updateUses(file, board, refs) {
  const cur = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {}, next = {}
  for (const [ref, uses] of Object.entries(cur)) { const keep = uses.filter((u) => u.board !== board); if (keep.length) next[ref] = keep }
  for (const [ref, uses] of Object.entries(refs)) for (const u of uses) (next[ref] ||= []).push({ ...u, board })
  const body = JSON.stringify(Object.fromEntries(Object.keys(next).sort().map((k) => [k, next[k].sort((a, b) => String(a.page).localeCompare(b.page))])), null, 1) + "\n"
  if (existsSync(file) && readFileSync(file, "utf8") === body) return false
  mkdirSync(dirname(file), { recursive: true }); const t = file + ".tmp"; writeFileSync(t, body); renameSync(t, file); return true
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, a, ...rest] = process.argv.slice(2), idx = () => JSON.parse(readFileSync(a, "utf8"));
  if (cmd === "get") { const r = lookup(idx(), rest[0], rest[1]); if (r.error) { console.error(r.error); process.exit(1) } console.log(JSON.stringify(r.value, null, 1)) }
  else if (cmd === "list") console.log(listProducts(idx()).join("\n"));
  else if (cmd === "check") { const I = idx(); let bad = 0;
    for (const f of rest) for (const r of productRefsIn(readFileSync(f, "utf8"))) { const x = lookup(I, r.ref, r.field); if (x.error) { bad++; console.log(`FAIL ${f}: ${x.error}`) } }
    console.log(bad ? `${bad} bad ref(s)` : "every @product ref resolves"); process.exit(bad ? 1 : 0) }
  else if (cmd === "uses") { const m = mergeUses(rest), t = a + ".tmp"; writeFileSync(t, JSON.stringify(m, null, 1) + "\n"); renameSync(t, a); console.log(`${Object.keys(m).length} refs from ${rest.length} board(s) -> ${a}`) }
  else { console.error("usage: refs.mjs get|list|check|uses … (see the top of this file)"); process.exit(2) }
}
