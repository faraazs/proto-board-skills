#!/usr/bin/env node
/*
 * pb.mjs: a component board on disk -> one artifact page per component (the boards) and a local combined page, built, checked and
 * tuned by script so no page content passes through the model (reference/components.md).
 *
 *   node pb.mjs build  <board> [--all]               pages into <board>/out/<id>/ and out/combined/ (local only, never published); writes only pages whose hash changed and lists those to publish
 *   node pb.mjs check  <board> [--served <id>=<list_files.json>]   sources and built pages agree; rules, ranges, sizes, links
 *   node pb.mjs apply  <board> <id> <changes.json> [--force] [--dry-run]   slider values -> component.json, then rebuild
 *   node pb.mjs round  <board> <id> --brief "…" A=<file> B=<file> … [--recommend A --why "…"]   register a new round
 *   node pb.mjs set    <board> <id|combined> --slug <slug> --url <url> | --published   record where a page is published, or that its current build is
 *   node pb.mjs status <board>                       one line per component: round, base, slug, owner
 *   node pb.mjs upgrade <board> [--write]            what each item needs for the tray (reference/components.md, Upgrading a
 *                                                    board); --write fixes the safe ones in component.json and board.json only
 *   node pb.mjs brief  <board> <id>                  what that component's sub-conductor needs, and nothing of the rest of the board
 *   node pb.mjs stale  <board>                       pages to rebuild or republish (after a brand, token or child change), one per line
 *   node pb.mjs tokens <board> --seed                write starter tokens (space, radius, control height, durations, eases) into an empty tokens.json
 *   node pb.mjs params <board> <id> [--write]         controls the latest round draws with but doesn't declare (hand-made
 *                                                    inputs, undeclared var(--p-…)) as param declarations; --write adds them
 *   node pb.mjs brand  <board>                        the brand pieces a variant names with @ref (logo, glyphs, icons, tokens)
 *   node pb.mjs inventory <board>                    the pieces that exist (components by level, brand, products, skill models): read before a new item
 *   node pb.mjs level  <board> <id> <level> [--reuses "@product:x,product-prototype:vial"]   set an item's level and what it reuses
 *   node pb.mjs mark   <board> <id> blocked --reason "…" | unblock | ready --from <send.json> | unready --from <send.json>
 *                                                    readiness: only blocked is a session's to set; ready comes from the operator's send
 *   node pb.mjs sends  <board> <id> <sends.json> --as <name> [--for <owner>]   what to do with each send on that page: claim it, work on it, or leave it
 *   node pb.mjs mirror <board> <id> <send.json>      the db_write ops that copy a component send's pick, notes and parts onto the
 *                                                    aggregated board (board.json "aggregate": {slug}), so the two never disagree
 *
 * <board> is a folder: board.json, tokens.json, components/<id>/component.json and each round's variant files.
 * Variants read tokens as --t-* and slider values as --p-* CSS custom properties, so a slider redraws with no rebuild.
 * The page's database is an inbox only (drafts, tune values, sends). The files on disk are the record: the
 * component's sub-conductor applies what was sent, rebuilds and republishes.
 */
import { readFileSync, readdirSync, writeFileSync, existsSync, mkdirSync, copyFileSync, rmSync, statSync, renameSync, openSync, closeSync } from "node:fs"
import { join, resolve, dirname, basename, relative, extname } from "node:path"
import { fileURLToPath } from "node:url"
import { createHash } from "node:crypto"
import { execFileSync } from "node:child_process"
import { sendFor } from "./sends.mjs"
import { lookup, productRefsIn, updateUses, listProducts } from "./refs.mjs"
import { gridOf, offGrid, tweakCSS } from "./tweaks.mjs"
import { LEVELS, RANK, OWNED, copiesIn, useSkills, skillLeaves } from "./pieces.mjs"

const HERE = dirname(fileURLToPath(import.meta.url)), TPL = join(HERE, "../template")
const die = (m) => { console.error("pb: " + m); process.exit(2) }
const readJSON = (p) => { try { return JSON.parse(readFileSync(p, "utf8")) } catch (e) { die(`${p}: ${e.message}`) } }
// Write to a temporary file beside the target, then rename, so a reader never sees half a file
const writeAtomic = (p, data) => { const t = `${p}.tmp-${process.pid}`; writeFileSync(t, data); renameSync(t, p) }
// A lock file made with O_EXCL: one writer at a time edits a shared file; a lock older than 10 s is taken as abandoned
function withLock(p, fn) {
  const lock = p + ".lock", nap = new Int32Array(new SharedArrayBuffer(4))
  for (let i = 0; ; i++) {
    try { closeSync(openSync(lock, "wx")); break } catch (e) {
      if (e.code !== "EEXIST") throw e
      try { if (Date.now() - statSync(lock).mtimeMs > 10000) { rmSync(lock, { force: true }); continue } } catch {}
      if (i > 400) die(`${p} is locked by another pb.mjs (${lock}); if none is running, delete the lock`)
      Atomics.wait(nap, 0, 0, 25)
    }
  }
  try { return fn() } finally { rmSync(lock, { force: true }) }
}
const writeJSON = (p, o) => writeAtomic(p, JSON.stringify(o, null, 2) + "\n")
const sha = (...parts) => { const h = createHash("sha256"); for (const p of parts) h.update(p).update("\0"); return h.digest("hex") }
// the template version: every page and publish.json carry it; check fails a page built with another one (rebuild, republish)
const tplOf = (...files) => sha(...files.map((f) => readFileSync(join(TPL, f), "utf8"))).slice(0, 10)
const TPL_V = tplOf("component.js", "pb.css", "pb-shared.js", "../scripts/tweaks.mjs"), TPL_C = tplOf("combined.js", "pb.css", "pb-shared.js")   // the local combined page has its own
const tplFor = (id) => (id === "combined" ? TPL_C : TPL_V)
const pageTpl = (dir) => { try { const m = /"template":"([0-9a-f]+)"/.exec(readFileSync(join(dir, "index.html"), "utf8")); return m ? m[1] : null } catch { return null } }
const [cmd, boardArg, ...rest] = process.argv.slice(2)
const flag = (n, d) => { const i = rest.indexOf(n); return i < 0 ? d : rest[i + 1] }
const has = (n) => rest.includes(n)
if (rest.includes("--skills")) useSkills(resolve(rest[rest.indexOf("--skills") + 1]))   // check against staged skills (tests)
if (!cmd || !boardArg) die("usage: pb.mjs build|check|inventory|level|apply|round|set|status|brief|mirror|stale|tokens <board> … (each one: the comment at the top of pb.mjs)")
const B = resolve(boardArg), OUT = join(B, "out")
const board = readJSON(join(B, "board.json"))
if (!board || !Array.isArray(board.components)) die(`${join(B, "board.json")}: "components" must be a list of items, such as [{ "id": "button", "title": "Button" }]`)
const tokens = existsSync(join(B, board.tokens || "tokens.json")) ? readJSON(join(B, board.tokens || "tokens.json")) : {}
// ---------- context: outside sources a board reads but doesn't own (reference/components.md "Context") ----------
// board.json "context": [{tag, owner, git: {repo, ref, path}} | {tag, owner, file}, with an optional "fallback" file].
// Read at build time, never copied. Its content hash is the page's build stamp, not part of the tune base, so an
// edit there marks pages stale for one rebuild without orphaning the sliders anyone has saved.
const CTX_TAG = /^[a-z][a-z0-9-]{0,30}$/
function readContext(x) {
  if (!CTX_TAG.test(x.tag || "")) die(`context tag "${x.tag}": lower-case letters, digits and hyphens`)
  let text, commit = null, fallback = false
  try {
    if (x.git) {
      const g = (...a) => execFileSync("git", ["-C", resolve(B, x.git.repo), ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
      commit = g("rev-parse", "--short=12", `${x.git.ref}^{commit}`).trim()
      if (x.git.dir) {   // a folder of files (drawings, renders): pb-include "@<tag>/<path>" reads one at this commit
        const list = g("ls-tree", "-r", "--name-only", commit, "--", x.git.dir.replace(/\/$/, "") + "/").split("\n").filter(Boolean)
        if (!list.length) die(`context ${x.tag}: no files under ${x.git.dir} at ${commit}`)
        const bytes = (rev) => execFileSync("git", ["-C", resolve(B, x.git.repo), "show", rev], { stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 << 20 })   // a Buffer, for pb-asset
        return { tag: x.tag, owner: x.owner || null, commit, fallback: false, hash: sha(commit, ...list).slice(0, 12), data: null, dir: { g, bytes, commit, root: x.git.dir.replace(/\/$/, ""), files: new Set(list) } }
      }
      text = g("show", `${commit}:${x.git.path}`)
    } else if (x.file) text = readFileSync(resolve(B, x.file), "utf8")
    else die(`context ${x.tag}: give "git" {repo, ref, path} or "file"`)
  } catch (e) {
    const why = String(e.stderr || e.message).split("\n")[0]
    if (!x.fallback || !existsSync(resolve(B, x.fallback))) die(`context ${x.tag}: ${why}`)
    console.error(`pb: context ${x.tag}: ${why}; using fallback ${x.fallback}`); text = readFileSync(resolve(B, x.fallback), "utf8"); commit = null; fallback = true
  }
  // A good read refreshes the fallback copy, so a later read that fails falls back to the newest brand, not an old one
  if (!fallback && x.fallback && (!existsSync(resolve(B, x.fallback)) || readFileSync(resolve(B, x.fallback), "utf8") !== text)) { mkdirSync(dirname(resolve(B, x.fallback)), { recursive: true }); writeAtomic(resolve(B, x.fallback), text) }
  let data; try { data = JSON.parse(text) } catch (e) { die(`context ${x.tag}: ${e.message}`) }
  if (x.tag === "brand" && data.schema !== 1) die(`context brand: schema ${data.schema} isn't one this pb.mjs reads (1)`)
  return { tag: x.tag, owner: x.owner || null, commit, fallback, hash: sha(text).slice(0, 12), data }
}
const context = (board.context || []).map(readContext)
const ctx = Object.fromEntries(context.map((x) => [x.tag, x.data]))
// a folder context is left out: the files a page includes from it are among its files, so only the pages using a changed file rebuild
// The file that holds the category icon setting is left out the same way: a page that uses an icon, or a text from that
// file, holds it in its own bytes, so an unrelated change there rebuilds nothing.
const setTag = String(board.categoryIconSet || "").split(".")[0], stamped = (x) => !x.dir && (x.tag !== setTag || x.tag === "brand" || x.tag === "products")
const stampOf = () => (context.some(stamped) ? context.filter(stamped).map((x) => `${x.tag}:${x.hash}${x.fallback ? "(fallback)" : ""}`).join(" ") : null)
// In page data: the content hash only, so moving the context's ref to a commit that doesn't change its file rebuilds nothing.
// url: an optional page for the context (board.json context[].url), shown as a link on every page.
const contextInfo = () => context.filter((x) => !x.dir).map((x) => { const e = (board.context || []).find((y) => y.tag === x.tag) || {}; return { tag: x.tag, owner: x.owner, ...(stamped(x) ? { hash: x.hash } : {}), ...(PAGE_URL.test(e.url || "") ? { url: e.url, label: e.label || null } : {}) } })
const PAGE_URL = /^https:\/\/claude\.ai\/artifact\/[A-Za-z0-9_-]+\/?$/
// brand.json -> tokens: color.roles[] -> --t-color-<name>, categories[].glaze -> --t-color-glaze-<id>,
// type[] -> --t-type-<role> (its "stack"). A missing dark value uses the light one. Brand wins over the board's tokens.json.
const SLUG = /^[a-z0-9][a-z0-9-]*$/
function brandTokens(b) {
  const light = {}, dark = {}, type = {}
  if (!b) return null
  for (const r of b.color?.roles || []) if (SLUG.test(r.name || "") && r.light) { light[r.name] = r.light; dark[r.name] = r.dark || r.light }
  for (const c of b.categories || []) if (SLUG.test(c.id || "") && c.glaze?.light) { light[`glaze-${c.id}`] = c.glaze.light; dark[`glaze-${c.id}`] = c.glaze.dark || c.glaze.light }
  for (const t of b.type || []) if (SLUG.test(t.role || "") && (t.stack || t.font)) type[t.role] = t.stack || `'${t.font}'`
  return { color: { light, dark }, type }
}
function mergeTokens(own, brand) {
  if (!brand) return { tokens: own, overrides: [] }
  const out = JSON.parse(JSON.stringify(own || {})), overrides = []
  const put = (path, obj) => { let o = out; for (const k of path) o = o[k] ||= {}; for (const [k, v] of Object.entries(obj)) { if (k in o && o[k] !== v) overrides.push(`--t-${path[0] === "color" ? "color-" : path[0] + "-"}${k}${path[1] ? ` (${path[1]})` : ""}`); o[k] = v } }
  put(["color", "light"], brand.color.light); put(["color", "dark"], brand.color.dark); put(["type"], brand.type)
  return { tokens: out, overrides }
}
const merged = mergeTokens(tokens, brandTokens(ctx.brand)), TOK = merged.tokens
// ---------- brand refs ----------
// @name stands for one brand piece, read from the brand source at build time, so no page redraws or copies the logo.
// src="@wordmark" / href="@favicon" in any tag, <pb-brand ref="@wordmark" h="24"> for an <img>, var(@color:accent) in CSS.
// Names come from brand.json: wordmark.img keys (@wordmark, @f, @app-icon …), categories[].icon.print.files
// (@glyph:<id>-white), categories[].icon.sets (@category-icon:<id>, always inline), uiIcons.names (@icon:<slot>), color.roles (@color:<role>), type roles (@type:<role>).
const kebab = (k) => String(k).replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase()
// a file the brand lists (a repo path), read at the brand context's commit, or beside a file context
function brandFile(path) {
  const x = context.find((y) => y.tag === "brand"), e = (board.context || []).find((y) => y.tag === "brand") || {}
  if (!x || !/^[\w./-]+$/.test(path) || path.split("/").includes("..")) return null
  try {
    if (e.git && x.commit) return execFileSync("git", ["-C", resolve(B, e.git.repo), "show", `${x.commit}:${path}`], { stdio: ["ignore", "pipe", "pipe"], maxBuffer: 16 << 20 })
    if (e.file) { const f = resolve(B, dirname(e.file), "..", path); return existsSync(f) ? readFileSync(f) : null }
  } catch { return null }
  return null
}
const svgURI = (buf) => buf ? `data:image/svg+xml;base64,${Buffer.from(buf).toString("base64")}` : null
let _refs = null
function brandRefs() {
  if (_refs) return _refs
  const b = ctx.brand, out = new Map(); if (!b) return (_refs = out)
  for (const [k, v] of Object.entries(b.wordmark?.img || {})) if (/^data:image\//.test(v)) out.set(`@${kebab(k)}`, { kind: "logo", what: `logo: ${k}`, url: () => v })
  for (const c of b.categories || []) for (const [k, f] of Object.entries(c.icon?.print?.files || {})) if (SLUG.test(c.id || "")) out.set(`@glyph:${c.id}-${kebab(k)}`, { kind: "glyph", what: `print glyph, ${c.id} ${k}${c.icon?.print?.status ? ` (${String(c.icon.print.status).split(":")[0]})` : ""}`, url: () => svgURI(brandFile(f)) })
  for (const c of b.categories || []) if (SLUG.test(c.id || "") && c.icon?.sets) out.set(`@category-icon:${c.id}`, { kind: "category icon", what: `category icon, ${c.id}`, category: c.id })
  const ui = b.uiIcons; for (const [slot, name] of Object.entries(ui?.names || {})) if (/^[a-z0-9-]+$/.test(name)) out.set(`@icon:${slot}`, { kind: "icon", what: `UI icon ${name} (${ui.library || "?"})`, url: () => svgURI(brandFile(`brand/ui-icons/${name}.svg`) || (existsSync(join(ICON_DIR, `${name}.svg`)) ? readFileSync(join(ICON_DIR, `${name}.svg`)) : null)) })
  for (const r of b.color?.roles || []) if (SLUG.test(r.name || "")) out.set(`@color:${r.name}`, { kind: "token", what: `colour ${r.light || ""}${r.dark ? " / " + r.dark : ""}`, css: `var(--t-color-${r.name})` })
  for (const t of b.type || []) if (SLUG.test(t.role || "")) out.set(`@type:${t.role}`, { kind: "token", what: `type ${t.font || t.stack || ""}`, css: `var(--t-type-${t.role})` })
  return (_refs = out)
}
// @category-icon:<id>: the file categories[].icon.sets has for the set in use. The set is a setting kept outside the
// board: board.json "categoryIconSet": "<context tag>.<dot path>". A name that is used and can't be filled stops the build.
function categoryIconSet() {
  const at = board.categoryIconSet, [tag, ...path] = String(at || "").split("."), known = (ctx.brand?.categoryIconSets || []).map((s) => s.id)
  if (!at) return { why: 'board.json has no "categoryIconSet" ("<context tag>.<dot path>", the setting that says which set is in use)' }
  if (!ctx[tag]) return { why: `categoryIconSet "${at}": no context called ${tag} in board.json` }
  const id = path.reduce((o, k) => (o == null ? o : o[k]), ctx[tag])
  if (typeof id !== "string" || !id) return { why: `categoryIconSet "${at}": no value there` }
  return known.includes(id) ? { id, at } : { why: `categoryIconSet "${at}" is "${id}", which isn't in the brand's categoryIconSets (${known.join(", ") || "none"})` }
}
const _icons = {}
function categoryIcon(id, stop) {   // the file's text; stop(why) ends the build, naming the component, file and tag
  if (!ctx.brand) stop("this board has no brand context")
  const has = (ctx.brand.categories || []).filter((x) => SLUG.test(x.id || "")), c = has.find((x) => x.id === id); if (!c) stop(`the brand has no category "${id}" (${has.map((x) => x.id).join(", ") || "none"})`)
  if (id in _icons) return _icons[id]
  const set = categoryIconSet(); if (set.why) stop(set.why)
  const f = (c.icon?.sets || {})[set.id]; if (!f) stop(`category ${id} has no "${set.id}" icon in the brand's categories[].icon.sets`)
  const svg = brandFile(f); if (!svg || !svgSpan(String(svg))) stop(`${svg ? "no <svg> in" : "can't read"} ${f}`)
  return (_icons[id] = oneColour(String(svg), (why) => stop(`${f} ${why}`)))
}
// Where a tag was written, as "<component>: <file>: ": the variant's own file, one it includes, or a piece compiled into it
function writtenIn(cid, v, tag) {
  const inText = (id, text, name) => { if (text.includes(tag)) return `${id}: ${name}: `; for (const [, src] of text.matchAll(INCLUDE)) { const at = inText(id, includeText(id, src), /^(@|shared\/)/.test(src) ? src : `components/${id}/${src}`); if (at) return at } return null }
  const look = (id, x) => { const text = readFileSync(join(compDir(id), x.file), "utf8"), at = inText(id, text, `components/${id}/${x.file}`); if (at) return at
    for (const m of fillIncludes(id, text).matchAll(USE)) { const t = useTarget(attrsOf(m[1]).ref), k = look(t.cid, t.v); if (k) return k } return null }
  return look(cid, v) || `${cid}: components/${cid}/${v.file}: `
}
// One name per colour, so #000, #000000, black and rgb(0, 0, 0) count as one
const NAMED = { black: "000000", white: "ffffff", red: "ff0000", lime: "00ff00", blue: "0000ff", yellow: "ffff00", aqua: "00ffff", cyan: "00ffff", fuchsia: "ff00ff", magenta: "ff00ff", gray: "808080", grey: "808080", silver: "c0c0c0", maroon: "800000", olive: "808000", green: "008000", purple: "800080", teal: "008080", navy: "000080", orange: "ffa500" }
function colourName(v) {
  v = v.toLowerCase(); if (NAMED[v]) return "#" + NAMED[v]
  const n = v.match(/^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)(?:[\s,\/]+(?:1(?:\.0+)?|100%))?\s*\)$/); if (n) return "#" + n.slice(1).map((x) => Math.min(255, +x).toString(16).padStart(2, "0")).join("")
  return v.replace(/^#([0-9a-f]{3,4})$/, (m, x) => "#" + [...x].map((c) => c + c).join("")).replace(/^(#[0-9a-f]{6})ff$/, "$1")
}
// An icon file made safe to put in a page: the <svg> alone, with no script, event attribute or script link, and its one
// colour handed to the text around it: a color the file sets goes too, or currentColor would be that. What a mask or clip
// is painted with stays: there it isn't a colour.
function oneColour(text, stop) {
  const sp = svgSpan(text); let s = text.slice(sp[0], sp[3]).replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|foreignObject|title|desc|metadata)\b[^>]*?(?:\/>|>[\s\S]*?<\/\1\s*>)/gi, "")
  s = s.replace(/<[a-z][^\s>\/]*(?:\s(?:"[^"]*"|'[^']*'|[^"'>])*)?>/gi, (t) => t.replace(/\son[\w-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "").replace(/\s(?:xlink:)?href\s*=\s*(?:"(?!#)[^"]*"|'(?!#)[^']*'|[^\s"'>]+)/gi, ""))
  const masks = [], seen = new Set(), PAINT = /(\b(?:fill|stroke)\s*(?::\s*|=\s*(?:"|')\s*))([^"';}]+?)(?=\s*["';}])/gi
  s = s.replace(/<(mask|clipPath)\b[\s\S]*?<\/\1\s*>/gi, (m) => `\u0000${masks.push(m) - 1}\u0000`)
  const KEEP = /^(none|currentColor|inherit|transparent|context-\w+|url\(.*|var\(.*)$/i, live = /currentColor/i.test(s), gone = (v) => { v = v.replace(/\s*!\s*important\s*$/i, "").trim(); if (live && v && !KEEP.test(v)) seen.add(colourName(v)); return "" }
  const noColor = (css) => css.replace(/(^|[;{\s])color\s*:([^;}]*);?/gi, (m, a, v) => a + gone(v))
  s = s.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (m, a, css, z) => a + noColor(css) + z)
    .replace(/<[a-z][^\s>\/]*(?:\s(?:"[^"]*"|'[^']*'|[^"'>])*)?>/gi, (t) => t.replace(/\scolor\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi, (m, x, y, z) => gone(x ?? y ?? z)).replace(/(\sstyle\s*=\s*)("[^"]*"|'[^']*')/gi, (m, a, q) => a + q[0] + noColor(q.slice(1, -1)) + q[0]))
  s = s.replace(PAINT, (m, pre, v) => { const [, c, imp] = v.match(/^([\s\S]*?)(\s*!\s*important)?$/i); if (KEEP.test(c)) return m; seen.add(colourName(c)); return pre + "currentColor" + (imp || "") })
  if (seen.size > 1) stop(`is drawn in ${seen.size} colours (${[...seen].join(", ")}); a category icon has one, the text's`)
  return s.replace(/^<svg\b[^>]*>/i, (t) => (/\sfill\s*=/i.test(t) ? t : t.replace(/^<svg/i, '<svg fill="currentColor"'))).replace(/\u0000(\d+)\u0000/g, (m, i) => masks[i])
}
// One icon on the page: its ids (and what points at them) and its styles are its own, n is its place on the page.
function iconTag(svg, n, name, cls, h) {
  const own = `pb-ci${n}`, ids = new Set([...svg.matchAll(/\sid\s*=\s*(?:"|')([^"']+)(?:"|')/g)].map((m) => m[1])), to = (id) => (ids.has(id) ? `${own}-${id}` : id)
  svg = svg.replace(/(\sid\s*=\s*(?:"|'))([^"']+)/g, (m, p, id) => p + to(id)).replace(/(url\(\s*(?:"|'|&quot;)?#)([^"')&]+)/g, (m, p, id) => p + to(id)).replace(/(\shref\s*=\s*(?:"|')#|xlink:href\s*=\s*(?:"|')#)([^"']+)/g, (m, p, id) => p + to(id))
    .replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (m, a, css, z) => a + scopeCSS(css.replace(/<!\[CDATA\[|\]\]>/g, "").replace(/#([\w-]+)(?=[^{}]*\{)/g, (x, id) => "#" + to(id)), `.${own}`) + z)
  return svg.replace(/^<svg\b([^>]*)>/i, (m, a) => {
    const at = (k) => (a.match(new RegExp(`\\s${k}\\s*=\\s*(?:"|')([^"']*)`, "i")) || [])[1], sized = h || !at("width") ? `height:${h ? `${+h}px` : "1em"};width:auto` : "", css = [at("style"), sized].filter(Boolean).join(";")
    const keep = a.replace(/\s(?:class|style|role|focusable|aria-[\w-]+|xmlns(?::\w+)?)\s*=\s*(?:"[^"]*"|'[^']*')/gi, "").replace(sized ? /\s(?:width|height)\s*=\s*(?:"[^"]*"|'[^']*')/gi : /$^/, "")
    return `<svg class="${[cls && escH(cls), at("class"), own].filter(Boolean).join(" ")}" data-brand="${name}" aria-hidden="true" focusable="false"${css ? ` style="${css}"` : ""}${keep}>`
  })
}
const brandName = () => (typeof ctx.brand?.name === "string" ? ctx.brand.name : ctx.brand?.name?.brand) || ""
// every @ref a variant writes, where pb expands them: attribute values, <pb-brand ref>, and var(@…) in CSS
const REF_SITES = /(\b(?:src|href|ref)\s*=\s*(?:"|'))(@[a-z][a-z0-9:-]*)((?:"|'))|var\(\s*(@(?:color|type):[a-z][a-z0-9-]*)\s*\)/g
const refsIn = (html) => [...html.matchAll(REF_SITES)].map((m) => m[2] || m[4])
// @product refs (scripts/refs.mjs, the shared resolver), read from board.json context tag "products" (the product index):
// <pb-ref ref="@product:finasteride/1mg" field="strength"></pb-ref> becomes the value, HTML-escaped (a list joins with
// ", "; as="json" makes a <script type="application/json" data-ref>); href="@product:finasteride" is its page.
// A ref that doesn't resolve is left as written, and check fails it.
function fillProducts(html) {
  const I = ctx.products
  html = html.replace(/<pb-ref\b([^>]*)>\s*(?:<\/pb-ref>)?/g, (m, a) => {
    const ref = (a.match(/\bref\s*=\s*(?:"|')([^"']*)(?:"|')/) || [])[1], field = (a.match(/\bfield\s*=\s*(?:"|')([^"']*)(?:"|')/) || [])[1]
    if (!I || !ref || !field) return m
    const r = lookup(I, ref, field); if (r.error) return m
    if (/\bas\s*=\s*(?:"|')json(?:"|')/.test(a)) return `<script type="application/json" data-ref="${escH(ref)}.${escH(field)}">${jsonScript(r.value)}</script>`
    return escH(Array.isArray(r.value) ? r.value.join(", ") : typeof r.value === "object" ? JSON.stringify(r.value) : String(r.value))
  })
  return html.replace(/(\bhref\s*=\s*(?:"|'))(@product:[^"']*)((?:"|'))/g, (m, pre, ref, post) => { const r = I && lookup(I, ref, "page"); return r && !r.error ? `${pre}${escH(r.value)}${post}` : m })
}
function fillRefs(cid, html, v) {
  html = fillProducts(html)
  const refs = brandRefs(), alt = escH(brandName()); let n = 0
  html = html.replace(/(<pb-brand\b((?:"[^"]*"|'[^']*'|[^"'>])*)>)\s*(?:<\/pb-brand>)?/g, (m, tag, rest) => {   // its attributes in any order
    const at = {}; for (const [, k, x, y, z] of rest.matchAll(/([^\s=>"'\/]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) at[k] ??= x ?? y ?? z
    const name = at.ref || "", h = (String(at.h || "").match(/^[\d.]+/) || [])[0], cls = at.class
    if (name.startsWith("@category-icon:")) return iconTag(categoryIcon(name.slice(15), (why) => die(`${writtenIn(cid, v, tag)}${tag}: ${why}`)), ++n, name, cls, h)
    const r = refs.get(name), u = r && r.url && r.url(); if (!u) return m
    return `<img src="${u}" alt="${r.kind === "logo" ? alt : ""}" data-brand="${name}"${cls ? ` class="${escH(cls)}"` : ""}${h ? ` style="height:${+h}px;width:auto"` : ""}>`
  })
  // a category icon still in a <pb-brand> would show nothing, so the build stops (check names any other @name)
  const left = [...html.matchAll(/<pb-brand\b(?:(?:"[^"]*"|'[^']*'|[^"'>])*>|[^<>]*)/gi)].find((m) => /@category-icon/i.test(m[0])); if (left) die(`${writtenIn(cid, v, left[0])}${left[0]}: write it as <pb-brand ref="@category-icon:<category>" h="24">`)
  return html.replace(REF_SITES, (m, pre, name, post, css) => {
    if (css) { const r = refs.get(css); return r && r.css ? r.css : m }
    if (pre.trim().startsWith("ref")) return m
    const r = refs.get(name), u = r && (r.url ? r.url() : null); return u ? `${pre}${u}${post}` : m
  })
}
// A brand piece made by hand: the brand's name typed as text where a logo goes, or a logo data URI pasted in.
// Components that draw the brand itself (component.json "drawsBrand": true) are exempt.
function handMadeBrand(c, own) {
  if (c.drawsBrand) return []
  const out = [], name = brandName().toLowerCase(); if (!name) return out
  // an element whose whole text is the brand's name is a logo spot ("<span class=wm><b>f</b>oreverizing</span>")
  const spots = /<(h[1-6]|header|a|div|span|p|b|strong|em|i|figure|li|button)\b[^>]*>((?:(?!<\1\b)[\s\S]){0,400}?)<\/\1>/gi, flat = name.replace(/\s+/g, "")
  for (const m of own.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, "").matchAll(spots)) { const t = m[2].replace(/<[^>]+>/g, "").replace(/&[a-z]+;|\s+/gi, "").toLowerCase(); if (t === flat) out.push(`the brand name typed as text (${m[0].slice(0, 60).replace(/\s+/g, " ")}): use <pb-brand ref="@wordmark">`) }
  for (const [k, v] of Object.entries(ctx.brand?.wordmark?.img || {})) if (typeof v === "string" && v.length > 200 && own.includes(v.slice(22, 222))) out.push(`a copy of the ${k} logo pasted in: use @${kebab(k)}`)
  return out
}
// {{tag.path}} in a variant's HTML takes a string or number from that context, HTML-escaped.
const CTX_TEXT = /\{\{\s*([a-z][a-z0-9-]*(?:\.[A-Za-z0-9_-]+)+)\s*\}\}/g
const fillText = (html) => html.replace(CTX_TEXT, (m, path) => { const v = path.split(".").reduce((o, k) => (o == null ? o : o[k]), ctx); return typeof v === "string" || typeof v === "number" ? escH(v) : m })
const compDir = (id) => join(B, "components", id)
const loadComp = (id) => { const c = readJSON(join(compDir(id), "component.json")); if (c.id !== id) die(`components/${id}/component.json has id "${c.id}"`); return c }
const ids = () => board.components.map((c) => c.id)
const ID = /^[a-z0-9][a-z0-9-]{0,40}$/
for (const [i, c] of board.components.entries()) if (!c || typeof c.id !== "string" || !c.id) die(`board.json components: row ${i + 1} has no id (${String(JSON.stringify(c)).slice(0, 80)}); give it one, or delete the row`)
for (const c of board.components) if (!ID.test(c.id) || c.id === "use" || c.id === "combined") die(`component id "${c.id}": lower-case letters, digits and hyphens, and not "use" or "combined"`)
// A row with no component.json yet (or any more): check fails it, the others skip it by name; all go on with the rest.
// Only commands that never write board.json are here, so the row stays in it.
const noFolder = ["build", "check", "inventory", "stale", "status", "brief"].includes(cmd) ? ids().filter((id) => !existsSync(join(compDir(id), "component.json"))) : [], noFolderMsg = (id) => `no components/${id}/component.json for its board.json row`
{ const one = cmd === "build" ? flag("--only") : cmd === "brief" ? rest[0] : null; if (noFolder.includes(one)) die(`${one}: ${noFolderMsg(one)}`) }
if (cmd !== "check") for (const id of noFolder) (cmd === "stale" || cmd === "brief" ? console.error : console.log)(`${id}: skipped, ${noFolderMsg(id)}`)   // stale's and brief's own output is read by line or as JSON
if (noFolder.length) board.components = board.components.filter((c) => !noFolder.includes(c.id))

// ---------- params and rules (the same contract as product-prototype's tuner: reference/components.md) ----------
// A param is a range (a number), a toggle (true/false) or options (one of options[].value). Its value lives in one
// place: "at" ("<alias>#<dot.path>", the alias from board.json "sources" or a context tag), else its own "value".
// A board's shared params file (board.json "params") holds params used by several components, each naming them in
// "applies". A param whose "owner" isn't the component's owner, or whose value lives in a context, is never written
// by apply: the change goes to proposals/<owner>.json for that owner.
const UNITS = new Set(["px", "em", "rem", "%", "deg", "ms", "s", "vw", "vh", "fr", "mm", "pt"])
const TYPES = new Set(["range", "toggle", "options", "color", "text"])
const HEX = /^#[0-9a-f]{6}$/i
export const textValue = (v, max) => String(v).replace(/[\u0000-\u001f<>]/g, "").slice(0, max > 0 ? max : 200)
const typeOf = (p) => p.type || "range"
const cssValue = (p, v) => (typeOf(p) === "toggle" ? (v ? "1" : "0") : typeOf(p) === "text" ? `"${String(v).replace(/[\u0000-\u001f;{}<>"\\]/g, "").replace(/\/\*/g, "/\\2a ").replace(/\*\//g, "*\\2f ")}"` : typeof v === "string" ? v.replace(/[;{}<>"'\\]/g, "") : UNITS.has(p.unit) ? `${v}${p.unit}` : `${v}`)
const sources = board.sources || {}
const AT = /^([a-z][a-z0-9-]*)#([A-Za-z0-9_.\-\[\]=]+)$/
// A path is dot keys and [id] (or [id=x]) steps; [coffee] is the array element whose id is "coffee", so a reorder
// of the array can't move the value. Returns [key | {id}], or null when the path doesn't read that way.
function parsePath(path) {
  if (Array.isArray(path)) return path
  const out = [], re = /^(?:\.?([A-Za-z0-9_-]+)|\[(?:id=)?([A-Za-z0-9_-]+)\])/; let s = String(path)
  if (s.startsWith(".")) return null
  while (s) { const m = s.match(re); if (!m) return null; out.push(m[1] != null ? m[1] : { id: m[2] }); s = s.slice(m[0].length) }
  return out.length ? out : null
}
const pathText = (segs) => segs.map((k, i) => (typeof k === "string" ? (i ? "." : "") + k : `[${k.id}]`)).join("")
const step = (x, k) => (x == null ? undefined : typeof k === "string" ? x[k] : Array.isArray(x) ? x.find((e) => e && e.id === k.id) : undefined)
const getPath = (o, path) => (parsePath(path) || []).reduce(step, o)
const setPath = (o, path, v) => { const ks = [...parsePath(path)], last = ks.pop(); let x = o; for (const k of ks) { const n = step(x, k); if (n == null || typeof n !== "object") die(`can't write ${pathText(parsePath(path))}: ${typeof k === "string" ? k : `[${k.id}]`} is missing`); x = n } if (typeof last !== "string") die(`can't write ${pathText(parsePath(path))}: it ends in an [id] step`); x[last] = v }
// Change one value in a JSON file's text and leave every other byte as its owner wrote it.
function patchJSONText(text, path, value) {
  let i = 0
  const ws = () => { while (/\s/.test(text[i])) i++ }
  const str = () => { const a = i++; while (text[i] !== '"') i += text[i] === "\\" ? 2 : 1; i++; return JSON.parse(text.slice(a, i)) }
  function skip() { ws(); const ch = text[i]; if (ch === "{" || ch === "[") { const close = ch === "{" ? "}" : "]"; i++; ws(); if (text[i] === close) { i++; return } for (;;) { ws(); if (ch === "{") { str(); ws(); i++ } skip(); ws(); if (text[i] === ",") { i++; continue } i++; return } } if (ch === '"') return void str(); while (i < text.length && !/[,}\]\s]/.test(text[i])) i++ }
  function find(keys) {
    ws(); if (!keys.length) { const a = i; skip(); return [a, i] }
    const ch = text[i], want = keys[0]; i++
    for (let n = 0; ; n++) {
      ws(); if (text[i] === (ch === "{" ? "}" : "]")) die(`can't find ${pathText(path)} in the file's text`)
      let hit; if (ch === "{") { if (typeof want !== "string") die(`can't find ${pathText(path)}: [${want.id}] is used on an object`); const k = str(); ws(); i++; hit = k === want }
      else if (typeof want === "string") hit = String(n) === want
      else { const a = i; skip(); let el; try { el = JSON.parse(text.slice(a, i)) } catch { el = null } hit = el && el.id === want.id; if (hit) i = a }
      if (hit) return find(keys.slice(1)); skip(); ws(); if (text[i] === ",") i++
    }
  }
  const [a, b] = find(path), out = text.slice(0, a) + JSON.stringify(value) + text.slice(b)
  if (JSON.stringify(getPath(JSON.parse(out), path)) !== JSON.stringify(value)) die(`patching ${pathText(path)} went wrong; nothing written`)
  return out
}
const srcCache = {}
const slugOf = (x) => String(x).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "owner"
function atRef(at) {
  const m = String(at || "").match(AT); if (!m || !parsePath(m[2])) return null
  if (m[1] in sources) { const file = resolve(B, sources[m[1]]); if (!(file in srcCache)) srcCache[file] = existsSync(file) ? readJSON(file) : die(`source ${m[1]}: no ${file}`); return { alias: m[1], path: m[2], file, data: srcCache[file], context: false } }
  if (m[1] in ctx) return { alias: m[1], path: m[2], file: null, data: ctx[m[1]], context: true }
  return { alias: m[1], path: m[2], missing: true }
}
const sharedFile = board.params ? resolve(B, board.params) : null
const sharedDoc = sharedFile ? readJSON(sharedFile) : null
const sharedParams = sharedDoc ? (Array.isArray(sharedDoc) ? sharedDoc : sharedDoc.params || []) : []
// The params one component shows, each with its value read from where it lives.
function paramsOf(c) {
  const own = (c.params || []).map((p) => ({ ...p, shared: false }))
  const shared = sharedParams.filter((p) => (p.applies || []).includes(c.id)).map((p) => ({ ...p, shared: true }))
  return [...own, ...shared].map((p) => {
    if (!p.at) return p
    const r = atRef(p.at); if (!r || r.missing) return { ...p, value: undefined, atError: !r ? `at "${p.at}" isn't "<alias>#<dot.path>"` : `at "${p.at}": no source or context called ${r.alias}` }
    return { ...p, value: getPath(r.data, r.path), fromContext: r.context }
  })
}
export function clean(changes, params) {
  const out = {}, by = Object.fromEntries(params.map((p) => [p.key, p]))
  for (const [k, v] of Object.entries(changes || {})) {
    const p = by[k]; if (!p) continue
    if (typeOf(p) === "toggle") { if (typeof v === "boolean" && v !== p.value) out[k] = v; continue }
    if (typeOf(p) === "options") { if ((p.options || []).some((o) => o.value === v) && v !== p.value) out[k] = v; continue }
    if (typeOf(p) === "color") { if (typeof v === "string" && HEX.test(v) && v.toLowerCase() !== String(p.value).toLowerCase()) out[k] = v.toLowerCase(); continue }
    if (typeOf(p) === "text") { if (typeof v === "string") { const t = textValue(v, p.maxLength); if (t !== p.value) out[k] = t } continue }
    if (typeof v !== "number" || !Number.isFinite(v)) continue
    const lo = p.hard?.[0] ?? -Infinity, hi = p.hard?.[1] ?? Infinity // a typed value may pass the slider's range, never the hard limits
    let x = Math.min(hi, Math.max(lo, v)); if (p.step) x = Math.round(x / p.step) * p.step
    x = Math.round(x * 1e4) / 1e4; if (x !== p.value) out[k] = x
  }
  return out
}
const RULE = /^\s*([a-z][\w.-]*)\s*(<=|>=|<|>|==|!=)\s*(-?[\d.]+|[a-z][\w.-]*)\s*$/i
export function evalRules(rules, vals) {
  return (rules || []).map((r) => {
    const m = String(r.if).match(RULE); if (!m) return { ...r, bad: true, why: `rule "${r.if}" can't be read` }
    const a = vals[m[1]], b = /^-?[\d.]+$/.test(m[3]) ? +m[3] : vals[m[3]]
    const bad = a == null || b == null ? false : { "<": a < b, "<=": a <= b, ">": a > b, ">=": a >= b, "==": a === b, "!=": a !== b }[m[2]]
    return { id: r.id, label: r.label, bad, why: r.why }
  })
}
// The tray's tools (reference/tray.md): component.json "tray", else board.json "tray", else "auto". "auto" lets the
// page choose from the item's level and params; a list names them. The page's registry (template/component.js TOOLS)
// holds the same names.
export const TRAY_TOOLS = ["spacing", "arrange", "inputs", "view", "changes", "product"]
function trayOf(c) {
  const t = c.tray ?? board.tray ?? "auto"
  if (t === "auto") return { tray: "auto" }
  if (!Array.isArray(t) || !t.length || t.some((x) => typeof x !== "string")) return { tray: "auto", bad: `tray is "auto" or a list of tools (${TRAY_TOOLS.join(", ")})` }
  const unknown = t.filter((x) => !TRAY_TOOLS.includes(x)); if (unknown.length) return { tray: "auto", bad: `tray names ${unknown.join(", ")}, not a tool (${TRAY_TOOLS.join(", ")})` }
  return { tray: [...new Set(t)] }
}
function checkComp(c) {
  const errs = [], keys = new Set()
  errs.push(...readsOf(c).errs)
  for (const p of paramsOf(c)) {
    if (!/^[a-z][\w.-]*$/i.test(p.key)) errs.push(`param key "${p.key}"`)
    if (keys.has(p.key)) errs.push(`param ${p.key}: two params have this key`); keys.add(p.key)
    if (p.css != null && !/^--p-[a-z0-9-]+$/.test(p.css)) errs.push(`param ${p.key}: css must be --p-<name>`)
    if (!TYPES.has(typeOf(p))) errs.push(`param ${p.key}: type must be range, toggle, options, color or text`)
    if (p.control != null && !(typeOf(p) === "range" && ["slider", "stepper"].includes(p.control))) errs.push(`param ${p.key}: control is "slider" or "stepper", on a range`)
    if (p.atError) { errs.push(`param ${p.key}: ${p.atError}`); continue }
    if (p.at && "value" in (p.shared ? sharedParams.find((x) => x.key === p.key) : (c.params || []).find((x) => x.key === p.key)) ) errs.push(`param ${p.key}: has both "at" and "value"; keep one`)
    if (typeOf(p) === "toggle") { if (typeof p.value !== "boolean") errs.push(`param ${p.key}: a toggle's value must be true or false`); continue }
    if (typeOf(p) === "options") { if (!(p.options || []).length || !(p.options || []).every((o) => o && "value" in o && o.label)) errs.push(`param ${p.key}: options need [{value, label}]`); else if (!p.options.some((o) => o.value === p.value)) errs.push(`param ${p.key}: value isn't one of its options`); continue }
    if (typeOf(p) === "color") { if (typeof p.value !== "string" || !HEX.test(p.value)) errs.push(`param ${p.key}: a color's value is #rrggbb`); if (p.options != null && (!Array.isArray(p.options) || !p.options.every((o) => o && typeof o.value === "string" && HEX.test(o.value) && o.label))) errs.push(`param ${p.key}: color options are [{value: "#rrggbb", label}]`); continue }
    if (typeOf(p) === "text") { if (typeof p.value !== "string") errs.push(`param ${p.key}: a text's value is a string`); else if (p.maxLength != null && (!Number.isInteger(p.maxLength) || p.maxLength < 1 || p.value.length > p.maxLength)) errs.push(`param ${p.key}: maxLength is a whole number at least the value's length`); continue }
    for (const k of ["value", "min", "max"]) if (typeof p[k] !== "number") errs.push(`param ${p.key}: ${k} must be a number`)
    if (p.min >= p.max) errs.push(`param ${p.key}: min must be below max`)
    if (p.value < (p.hard?.[0] ?? p.min - 1e9) || p.value > (p.hard?.[1] ?? p.max + 1e9)) errs.push(`param ${p.key}: value outside its hard limits`)
  }
  for (const r of c.rules || []) if (!RULE.test(String(r.if))) errs.push(`rule ${r.id}: "${r.if}" isn't "key op number|key"`)
  for (const p of paramsOf(c)) if (p.when != null && !RULE.test(String(p.when))) errs.push(`param ${p.key}: when "${p.when}" isn't "key op value"`)
  if (c.parts != null && (typeof c.parts !== "object" || Array.isArray(c.parts) || Object.values(c.parts).some((v) => typeof v !== "string"))) errs.push(`parts must be {"<part>": "<label>"}`)
  for (const [k, v] of Object.entries(c.binds || {})) if (!bindOk(k, v)) errs.push(`bind ${k}: must map --name to --p-… or --t-…, with "on" a plain selector`)
  for (const n of [...(c.lib || []), ...(c.check ? [c.check] : [])]) if (!LIBN.test(n) || !board.lib?.[n]) errs.push(`lib ${n}: not in board.json "lib"`)
  for (const u of c.fonts || []) if (!ALLOWED.test(u)) errs.push(`font ${u}: only Google Fonts and the allowed CDNs load in artifacts`)
  if (c.readiness != null) { const r = c.readiness; if (typeof r !== "object" || Object.keys(r).some((k) => !["ready", "blocked"].includes(k)) || (r.blocked != null && typeof r.blocked !== "string") || (r.ready != null && !(r.ready && typeof r.ready.at === "string" && r.ready.by === "operator (page)"))) errs.push(`readiness is {blocked: "<reason>"} and/or {ready: {at, by: "operator (page)"}}, set with pb.mjs mark`) }
  { const t = trayOf(c); if (t.bad) errs.push(t.bad) }
  if (!(c.rounds || []).length) errs.push("no rounds")
  return errs
}

// ---------- tokens -> CSS ----------
function tokenCSS(t) {
  const flat = (o, pre, acc = {}) => { for (const [k, v] of Object.entries(o || {})) { if (k === "light" || k === "dark" || (!pre && k === "grid")) continue; if (v && typeof v === "object") flat(v, `${pre}${k}-`, acc); else acc[`--t-${pre}${k}`] = String(v) } return acc }
  const base = flat(t, ""), light = flat(t.color?.light || {}, "color-"), dark = flat(t.color?.dark || {}, "color-")
  const safe = (v) => String(v).replace(/[;{}<>]/g, "")
  const decl = (o) => Object.entries(o).map(([k, v]) => `${k}:${safe(v)}`).join(";")
  return `:root{${decl(base)};${decl(light)}}:root[data-theme=dark]{${decl(dark)}}@media(prefers-color-scheme:dark){:root:not([data-theme=light]){${decl(dark)}}}`
}

// ---------- lib: shared modules (board.json "lib": {name: file}) ----------
// One source file per module. A component lists the ones its variants draw with ("lib": ["draw"]) and the one its
// page checks with ("check": "check"). Sandboxed variant frames can't load a module by path (tested on a published
// artifact: path and classic script loads fail), so each variant carries its libs inline (libInline, below), made
// from that one file at build time; the page imports lib/<name>.mjs by path. A lib must be a single
// module with no imports of its own.
const LIBN = /^[a-z][a-z0-9-]{0,30}$/
const libSrc = {}
function libText(name) {
  if (name in libSrc) return libSrc[name]
  const f = board.lib?.[name]; if (!LIBN.test(name) || !f) die(`lib ${name}: not in board.json "lib"`)
  const t = readFileSync(resolve(B, f), "utf8"); if (/^\s*import\b|\bimport\s*\(/m.test(t)) die(`lib ${name}: imports another module; a lib must stand alone`)
  return (libSrc[name] = t)
}
// Each lib runs as inline module code in its own block, not as an import: the Claude desktop app's artifact viewer
// left frames blank with a data: module import that Chrome ran (labels board, 2026-12-14). Exports are read from the
// source: `export` before a top-level function, class, const or let. Any other export form stops the build.
function libInline(name) {
  const t = libText(name), names = []
  const code = t.replace(/^export\s+(async\s+function\*?|function\*?|class|const|let)\s+([A-Za-z_$][\w$]*)/gm, (m, kw, id) => { names.push(id); return `${kw} ${id}` })
  const left = code.match(/^\s*export\b.*$/m); if (left) die(`lib ${name}: "${left[0].trim().slice(0, 60)}": write each export as export function / class / const / let <name>`)
  if (/^export\s+(?:const|let)\s*[{[]/m.test(t)) die(`lib ${name}: destructured exports aren't supported`)
  if (!names.length) die(`lib ${name}: exports nothing`)
  return `{\n${code.replace(/<\/(script)/gi, "<\\/$1")}\nwindow.PBLib=Object.assign(window.PBLib||{},{${JSON.stringify(name)}:{${names.join(",")}}})}\n`
}
function libPrelude(c) {
  const names = c.lib || []; if (!names.length) return ""
  return `<script type="module">${names.map(libInline).join("")}dispatchEvent(new Event("pb:lib"))</script>`
}

// ---------- embedding by reference ----------
// <pb-include src="art/comb.svg"></pb-include>: a static fragment (drawing, copy block) kept in its own file, relative
// to the component folder or, starting "shared/", to the board's shared/ folder. Inlined at build time, so the
// variant's own source stays small and a sub-conductor reads the fragment only when it changes it.
// <pb-use ref="mark" w="240" h="80"></pb-use>: a live child component, its own scripts and all, in a frame of the
// size given (so nothing jumps). ref="mark" is the child's latest pick, else its recommended variant, else its first;
// ref="mark@B" is a label in its latest round. The child's built file ships as v/use/<id>--r<n>-<L>.html, the same
// path in every artifact, and the parent's hash includes it, so a child's change rebuilds its parents and nothing else.
// A framed child gets allow-same-origin, as the page gives its variant frames: an opaque-origin frame can't load the
// page's own files (pb-asset images), tested on a published page.
// <pb-use ref="field" inline></pb-use>: the child's markup compiled into the parent instead of a frame, so a field can
// sit in a parent's form or a chip in a card. Its CSS is scoped under .pbi-<id>, its scripts and modules come along,
// and the same Uses / Used by links and hash propagation apply. No w or h: it takes the parent's layout.
// Inside an <svg> (a label drawn in mm), an inline pb-use becomes a <g class="pbi-<id>"> instead: the child's first
// <svg> is unwrapped into it, and its root data-* attributes (data-part, data-part-label) move onto the <g>.
// x, y and transform place it; w and h are the slot size, in the parent's units (mm on a label) or as var(--p-…),
// defaulting to the child's viewBox. The <g> carries them as --slot-w/--slot-h (and data-slot-w/-h when plain numbers),
// so a piece fits its text to the slot. Its styles, fonts and scripts move to the end of the page, once per child,
// because <link> and module scripts don't run inside SVG; a piece's script finds its copies by [data-pb-use="<id>"].
// <pb-asset src="@brand/r6/frame-00.webp" alt="…"></pb-asset>, or url(pb-asset:shots/a.webp) in CSS: an image, video or
// font shipped as its own page file a/<content hash>.<ext> and referenced by a relative path, never inlined as data:.
const INCLUDE = /<pb-include\s+src="([^"]+)"\s*>\s*<\/pb-include>/g
const USE = /<pb-use\s+([^>]*)>\s*<\/pb-use>/g
const attrsOf = (t) => Object.fromEntries([...t.matchAll(/([a-z]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]))
const CTX_DIRS = () => Object.fromEntries(context.filter((x) => x.dir).map((x) => [x.tag, x.dir]))
function includeText(cid, src) {   // "@<tag>/<path>": a file of a folder context, read from git at its commit, never copied
  if (src.startsWith("@")) {
    const [tag, ...rest] = src.slice(1).split("/"), d = CTX_DIRS()[tag], rel = rest.join("/")
    if (!d) die(`${cid}: pb-include ${src}: no folder context "${tag}" in board.json`)
    if (!/^[\w./-]+$/.test(rel) || rest.includes("..")) die(`${cid}: pb-include src "${src}" must be a plain path`)
    const full = `${d.root}/${rel}`; if (!d.files.has(full)) die(`${cid}: pb-include ${src}: no ${full} at ${d.commit}`)
    return d.g("show", `${d.commit}:${full}`)
  }
  const f = includePath(cid, src); if (!existsSync(f)) die(`${cid}: pb-include ${src}: no ${f}`); return readFileSync(f, "utf8")
}
function includePath(cid, src) {
  if (!/^[\w./-]+$/.test(src) || src.split("/").includes("..")) die(`${cid}: pb-include src "${src}" must be a plain path inside the board`)
  return src.startsWith("shared/") ? join(B, src) : join(compDir(cid), src)
}
const fillIncludes = (cid, html, depth = 0) => html.replace(INCLUDE, (m, src) => { if (depth > 4) die(`${cid}: pb-include nests more than 4 deep`); return fillIncludes(cid, includeText(cid, src), depth + 1) })
function useTarget(ref) {
  const [cid, label] = ref.split("@"), entry = board.components.find((e) => e.id === cid); if (!entry) die(`pb-use ref "${ref}": no component ${cid}`)
  const c = loadComp(cid), r = c.rounds[c.rounds.length - 1], picked = [...c.rounds].reverse().find((x) => x.picked && x.variants.some((v) => v.label === x.picked))
  const v = label ? r.variants.find((x) => x.label === label) : picked ? picked.variants.find((x) => x.label === picked.picked) : r.variants.find((x) => x.recommended) || r.variants[0]
  if (!v) die(`pb-use ref "${ref}": no variant ${label} in ${cid}'s round ${r.n}`)
  const rn = label || !picked ? r.n : picked.n
  return { cid, c, round: rn, v, as: `v/use/${cid}--r${rn}-${v.label}.html`, how: label ? "named" : picked ? "picked" : v.recommended ? "recommended" : "first" }
}
const usesOf = (c, round) => { const out = []; for (const v of round.variants) { const t = fillIncludes(c.id, readFileSync(join(compDir(c.id), v.file), "utf8")); for (const m of t.matchAll(USE)) out.push(attrsOf(m[1]).ref) } return [...new Set(out.filter(Boolean))] }
// Uses / Used by: the components this one's latest round puts in a pb-use, and those whose latest round puts this one in.
// Links only (title and page url from board.json), so a page changes only when that set or a url changes.
function linksOf(c) {
  const last = (x) => x.rounds[x.rounds.length - 1], link = (id) => { const e = board.components.find((x) => x.id === id); return { id, title: loadComp(id).title, url: PAGE_URL.test(e?.url || "") ? e.url : null } }
  const uses = [...new Set(usesOf(c, last(c)).map((ref) => ref.split("@")[0]))].filter((id) => id !== c.id)
  const usedBy = board.components.map((e) => e.id).filter((id) => id !== c.id && usesOf(loadComp(id), last(loadComp(id))).some((ref) => ref.split("@")[0] === c.id))
  return { uses: uses.map(link), usedBy: usedBy.map(link) }
}
// Made of / used in, all the way down and up: trees of {id, title, url, children}. A piece reached twice (two parents use
// it) is listed again with repeat: true and no children, so the tree stays finite and the reader sees it once in full.
const directUses = (id) => [...new Set(usesOf(loadComp(id), loadComp(id).rounds.at(-1)).map((r) => r.split("@")[0]))].filter((x) => x !== id && board.components.some((e) => e.id === x))
const usesFile = () => { const pc = (board.context || []).find((x) => x.tag === "products"); return board.uses ? resolve(B, board.uses) : pc && pc.git && pc.git.repo ? join(resolve(B, pc.git.repo), "docs", "design", "uses.json") : null }
// Pieces beyond this board, in the board's own repository: other boards' components (as <board path>/<id>) and
// product-prototype products (product.json folders, as product-prototype:<id>). --repo <dir> names another folder.
let repoCache = null
function repoPieces() {
  if (repoCache) return repoCache; repoCache = { boards: [], products: new Map() }
  const ri = rest.indexOf("--repo"); let root = ri >= 0 ? resolve(rest[ri + 1]) : null, files = []
  try { if (!root) root = execFileSync("git", ["-C", B, "rev-parse", "--show-toplevel"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim()
    files = execFileSync("git", ["-C", root, "ls-files", "--", "*board.json", "*product.json"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\n").filter(Boolean) } catch { return repoCache }
  for (const f of files) { const abs = join(root, f)
    if (/(^|\/)product\.json$/.test(f)) { repoCache.products.set(basename(dirname(abs)), relative(root, dirname(abs))); continue }
    if (!/(^|\/)board\.json$/.test(f) || /\/out\//.test(f) || resolve(dirname(abs)) === resolve(B)) continue
    try { const bj = readJSON(abs); if (!Array.isArray(bj.components)) continue
      repoCache.boards.push({ dir: basename(dirname(abs)), path: relative(root, dirname(abs)), title: bj.title || "", comps: bj.components.map((e) => { let level = null; try { level = readJSON(join(dirname(abs), "components", e.id, "component.json")).level || null } catch {} return { id: e.id, level } }) }) } catch {}
  }
  return repoCache
}
// Does a "reuses" entry name a piece that exists? @brand and @product refs, a component on this board,
// <board path>/<id> on another board in the repo (path from the repo root), product-prototype:<product id>
function reuseKnown(r) {
  if (r.startsWith("@product:")) return !!ctx.products && listProducts(ctx.products).includes(r.slice(9))
  if (r.startsWith("@")) return brandRefs().has(r)
  if (r.startsWith("product-prototype:")) return repoPieces().products.has(r.slice(18)) || skillLeaves().has(r.slice(18))
  if (r.includes("/")) { const i = r.lastIndexOf("/"), d = r.slice(0, i), id = r.slice(i + 1); return repoPieces().boards.some((b) => b.path === d && b.comps.some((c) => c.id === id)) }
  return board.components.some((e) => e.id === r)
}
// What an item is made of (reference/hierarchy.md): the components it embeds, the brand and product pieces it names, and
// what its component.json "reuses" declares (pieces from outside the board, such as a product-prototype model)
function madeOf(c) {
  const html = c.rounds.at(-1).variants.map((v) => { try { return fillIncludes(c.id, readFileSync(join(compDir(c.id), v.file), "utf8")) } catch { return "" } }).join("\n")
  return [...new Set([...directUses(c.id), ...refsIn(html), ...productRefsIn(html).map((r) => r.ref), ...[...html.matchAll(CTX_TEXT)].map((m) => m[1].split(".").slice(0, 2).join(".")), ...(Array.isArray(c.reuses) ? c.reuses : [])])]
}
const directUsers = (id) => board.components.map((e) => e.id).filter((x) => x !== id && directUses(x).includes(id))
function treeOf(id, next, seen = new Set([id])) {
  return next(id).map((x) => { const e = board.components.find((y) => y.id === x), node = { id: x, title: loadComp(x).title, url: PAGE_URL.test(e?.url || "") ? e.url : null }
    if (seen.has(x)) return { ...node, repeat: true, children: [] }; seen.add(x); return { ...node, children: treeOf(x, next, seen) } })
}
const flatIds = (t) => t.flatMap((n) => [n.id, ...flatIds(n.children)])
// board.json "code": the site's components.map.json (proto-to-code writes it), relative to the board. A component in it is built.
// A send's readiness {ready: true|false} or {blocked: "…"|null}: ready only ever comes from here, a send from the page.
function readyFrom(cur, send) {
  const want = send.readiness || {}, r = { ...(cur || {}) }
  if (want.ready === true) r.ready = { at: send.at || new Date().toISOString(), by: "operator (page)" }; else if (want.ready === false) delete r.ready
  if (typeof want.blocked === "string" && want.blocked.trim()) r.blocked = want.blocked.trim(); else if (want.blocked === null) delete r.blocked
  return Object.keys(r).length ? r : undefined
}
function markReady(id, send) {
  if (send.component && send.component !== id) die(`this send is for ${send.component}, not ${id}`)
  const f = join(compDir(id), "component.json"), raw = readJSON(f); raw.readiness = readyFrom(raw.readiness, send); if (!raw.readiness) delete raw.readiness
  writeFileSync(f, JSON.stringify(raw, null, 1) + "\n")
}
function codeMap() { const f = board.code ? resolve(B, board.code) : null; if (!f || !existsSync(f)) return {}; try { return readJSON(f) } catch { return {} } }
// Readiness: stored facts are only readiness.ready (the operator's, from a send) and readiness.blocked (a reason).
// Built comes from the code map, waiting from the made-of tree; everything else is designing.
function readinessOf(id, code = codeMap()) {
  const own = (x) => { const r = loadComp(x).readiness || {}; return code[x] ? "built" : r.blocked ? "blocked" : r.ready ? "ready" : "designing" }
  const r = loadComp(id).readiness || {}, me = own(id)
  if (me === "built") return { state: "built", label: "Built" }
  if (me === "blocked") return { state: "blocked", label: "Blocked", reason: r.blocked }
  const below = [...new Set(flatIds(treeOf(id, directUses)))], blocked = below.filter((x) => own(x) === "blocked"), notYet = below.filter((x) => !["ready", "built"].includes(own(x)))
  const names = (xs) => xs.map((x) => loadComp(x).title)
  if (me === "ready" && notYet.length) return { state: "waiting", label: `Waiting on ${names(notYet).join(", ")}`, on: notYet, ...(blocked.length ? { blockedBelow: blocked } : {}) }
  if (me === "ready") return { state: "ready", label: "Ready for dev" }
  return { state: "designing", label: "Designing", ...(blocked.length ? { blockedBelow: blocked } : {}) }
}
const ASSET_EXT = /\.(webp|png|jpe?g|gif|svg|avif|mp4|webm|woff2?)$/i
const ASSET = /<pb-asset\s+([^>]*?)\s*(?:\/>|>\s*<\/pb-asset>)/g, ASSET_URL = /pb-asset:(@?[\w./-]+)/g
const attrsAll = (t) => Object.fromEntries([...t.matchAll(/([a-z][a-z0-9-]*)="([^"]*)"/g)].map((m) => [m[1], m[2]]))
function assetBytes(cid, src) {
  if (!ASSET_EXT.test(src)) die(`${cid}: pb-asset ${src}: only images, video and fonts (${ASSET_EXT.source})`)
  if (src.startsWith("@")) {
    const [tag, ...rest] = src.slice(1).split("/"), d = CTX_DIRS()[tag], rel = rest.join("/")
    if (!d) die(`${cid}: pb-asset ${src}: no folder context "${tag}" in board.json`)
    if (!/^[\w./-]+$/.test(rel) || rest.includes("..")) die(`${cid}: pb-asset src "${src}" must be a plain path`)
    const full = `${d.root}/${rel}`; if (!d.files.has(full)) die(`${cid}: pb-asset ${src}: no ${full} at ${d.commit}`)
    return d.bytes(`${d.commit}:${full}`)
  }
  const f = includePath(cid, src); if (!existsSync(f)) die(`${cid}: pb-asset ${src}: no ${f}`); return readFileSync(f)
}
// Content-addressed, so the same image used twice ships once, and a changed image changes the page's hash.
// Every variant file sits two folders down (v/<id>/…, v/use/…), so "../../a/…" reaches the page's own a/ folder.
function assetRef(cid, src, files) {
  const buf = assetBytes(cid, src), as = `a/${sha(buf).slice(0, 16)}${extname(src).toLowerCase()}`
  if (!files.some((f) => f.as === as)) files.push({ as, content: buf })
  return `../../${as}`
}
const fillAssets = (cid, html, files) => html
  .replace(ASSET, (m, a) => { const at = attrsAll(a); if (!at.src) die(`${cid}: pb-asset needs src`); const url = assetRef(cid, at.src, files)
    const more = Object.entries(at).filter(([k]) => k !== "src").map(([k, v]) => ` ${k}="${escH(v)}"`).join("")
    return /\.(mp4|webm)$/i.test(at.src) ? `<video src="${url}"${more}></video>` : `<img src="${url}"${more}${"alt" in at ? "" : ' alt=""'}>` })
  .replace(ASSET_URL, (m, src) => assetRef(cid, src, files))
// Scope a child's CSS under its wrapper: ".a" -> ".pbi-x .a"; ":root"/"html" with everything attached to it (a class,
// [data-theme], :has(), :is() …) -> ":root… .pbi-x", so theme selectors still key off the page's root. @media/@supports/@container/@layer
// blocks are scoped inside; @keyframes, @font-face and other at-rules pass through.
// where the root's own compound ends: the first space, combinator or pseudo-element outside brackets (with the scope
// after ::before, Chrome drops the whole rule)
function rootEnd(x) {
  let d = 0, i = 0
  for (; i < x.length; i++) { const c = x[i]; if (c === "\\") i++; else if (c === "(" || c === "[") d++; else if (c === ")" || c === "]") d--; else if (!d && (/[\s>+~]/.test(c) || /^:(:|(before|after|first-line|first-letter)(?![\w-]))/i.test(x.slice(i)))) break }
  return i
}
function scopeSel(sel, scope) {
  const parts = []; let d = 0, cur = ""
  for (const ch of sel) { if (ch === "(" || ch === "[") d++; else if (ch === ")" || ch === "]") d--; if (ch === "," && !d) { parts.push(cur); cur = "" } else cur += ch }
  parts.push(cur)
  return parts.map((x) => x.trim()).filter(Boolean).map((x) => {
    if (/^\[data-theme/.test(x)) x = ":root" + x   // a bare theme selector keys off the page's root
    if (/^(:root|html)(?![\w-])/.test(x)) { const i = rootEnd(x), more = x.slice(i).trim(); return `${x.slice(0, i).replace(/^html/, ":root")} ${scope}${more ? " " + more : ""}` }
    if (/^body\b/.test(x)) return x.replace(/^body/, scope)
    return `${scope} ${x}`
  }).join(",")
}
function scopeCSS(css, scope) {
  css = css.replace(/\/\*[\s\S]*?\*\//g, ""); let out = "", i = 0
  while (i < css.length) {
    const open = css.indexOf("{", i); if (open < 0) { out += css.slice(i); break }
    let pre = css.slice(i, open); const semi = pre.lastIndexOf(";"); if (semi >= 0) { out += pre.slice(0, semi + 1); pre = pre.slice(semi + 1) }
    pre = pre.trim(); let d = 1, j = open + 1; while (j < css.length && d) { if (css[j] === "{") d++; else if (css[j] === "}") d--; j++ }
    const inner = css.slice(open + 1, j - 1)
    out += /^@(media|supports|container|layer)\b/.test(pre) ? `${pre}{${scopeCSS(inner, scope)}}` : pre.startsWith("@") ? `${pre}{${inner}}` : `${scopeSel(pre, scope)}{${inner}}`
    i = j
  }
  return out
}
// A child compiled into its parent: wrapper div, scoped styles and params, its links, modules and scripts, its body.
function inlineChild(t, files, stack, hoist) {
  let html = fillText(fillUses(t.cid, fillAssets(t.cid, fillIncludes(t.cid, readFileSync(join(compDir(t.cid), t.v.file), "utf8")), files), files, [...stack, t.cid], hoist))
  const scope = `.pbi-${t.cid}`, css = [], links = [], headJs = []
  html = html.replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, (m, x) => (css.push(scopeCSS(x, scope)), ""))
  html = html.replace(/<link\b[^>]*>/gi, (m) => (/stylesheet/i.test(m) ? links.push(m) : 0, ""))
  html = html.replace(/<head\b[^>]*>([\s\S]*?)<\/head>/i, (m, h) => { for (const s of h.matchAll(/<script\b[\s\S]*?<\/script>/gi)) headJs.push(s[0]); return "" })
  const body = (html.match(/<body[^>]*>([\s\S]*)<\/body>/i) || [null, html.replace(/<!DOCTYPE[^>]*>|<\/?html[^>]*>|<\/?body[^>]*>/gi, "")])[1]
  const ps = paramsOf(t.c), pcss = ":root{" + ps.filter((p) => p.css).map((p) => `${p.css}:${cssValue(p, p.value)}`).join(";") + "}" + bindCSS(t.c)
  const fonts = (t.c.fonts || []).filter((u) => ALLOWED.test(u)).map((u) => `<link rel="stylesheet" href="${escH(u)}">`).join("")
  return `<div class="pbi-${t.cid} pb-inline" data-pb-use="${t.cid}" data-pb-variant="r${t.round}-${t.v.label}">${fonts}${links.join("")}<style>${scopeCSS(pcss, scope)}${css.join("")}</style>${libPrelude(t.c)}${headJs.join("")}${body}</div>`
}
// A slot given as var()/calc() is worked out on the page, as a plain number in the parent's units (a var's own unit is
// dropped: 30mm is 30 on a mm label), before the pieces' scripts run and again on every slider move.
const SLOT_JS = `<script>(function(){function n(g,s){var c=getComputedStyle(g);s=String(s).replace(/var\\((--[\\w-]+)\\)/g,function(m,k){return c.getPropertyValue(k).trim()||"NaN"}).replace(/calc\\(/g,"(").replace(/(\\d)[a-z%]+/gi,"$1");return /^[\\d\\s.+*\\/()-]+$/.test(s)?Function("return("+s+")")():NaN}function r(){document.querySelectorAll("g[data-pb-slot]").forEach(function(g){var o=JSON.parse(g.dataset.pbSlot),x=n(g,o.x),y=n(g,o.y),w=n(g,o.w),h=n(g,o.h);g.dataset.slotW=w;g.dataset.slotH=h;g.style.setProperty("--slot-w",w);g.style.setProperty("--slot-h",h);g.setAttribute("transform",("translate("+x+" "+y+") "+(o.t||"")).trim())})}r();addEventListener("pb:values",r)})()</script>`
const SLOT_NUM = /^-?\d+(\.\d+)?$/, SLOT_EXPR = /^[\w\s().,*+\/%-]+$/
const inSvg = (text, at) => { const pre = text.slice(0, at); return (pre.match(/<svg\b/gi) || []).length > (pre.match(/<\/svg\s*>/gi) || []).length }
// The first <svg>…</svg> of a text, balanced: [start, end of open tag, start of close tag, end].
function svgSpan(text) {
  const o = text.search(/<svg\b/i); if (o < 0) return null
  const re = /<svg\b[^>]*>|<\/svg\s*>/gi; re.lastIndex = o; let d = 0, open, m
  while ((m = re.exec(text))) { if (m[0][1] !== "/") { if (!d) open = re.lastIndex; if (!/\/>$/.test(m[0])) d++; else if (!d) return [o, open, open, open] } else if (!--d) return [o, open, m.index, re.lastIndex] }
  return null
}
function svgChild(cid, t, at, files, stack, hoist) {
  let html = fillText(fillUses(t.cid, fillAssets(t.cid, fillIncludes(t.cid, readFileSync(join(compDir(t.cid), t.v.file), "utf8")), files), files, [...stack, t.cid], hoist))
  const scope = `.pbi-${t.cid}`, out = []
  html = html.replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, (m, x) => (out.push(`<style>${scopeCSS(x, scope)}</style>`), ""))
  html = html.replace(/<link\b[^>]*>/gi, (m) => (/stylesheet/i.test(m) ? out.push(m) : 0, ""))
  html = html.replace(/<script\b[\s\S]*?<\/script>/gi, (m) => (out.push(m), ""))
  const sp = svgSpan(html); if (!sp) die(`${cid}: pb-use ref="${at.ref}" sits inside an <svg>, so ${t.cid}'s variant ${t.v.label} must draw in an <svg> too`)
  const root = attrsAll(html.slice(sp[0], sp[1])), inner = html.slice(sp[1], sp[2])
  const vb = (root.viewbox || (html.slice(sp[0], sp[1]).match(/viewBox="([^"]*)"/) || [])[1] || "").trim().split(/[\s,]+/).map(Number)
  const slot = (k, i) => { const v = (at[k] ?? (vb.length === 4 && vb[i] > 0 ? String(vb[i]) : "")).trim(); if (!v) die(`${cid}: pb-use ref="${at.ref}" in an <svg> needs ${k} (or a viewBox on ${t.cid}'s <svg>)`); return v }
  const pos = (k) => (at[k] ?? "0").trim(), vals = { w: slot("w", 2), h: slot("h", 3), x: pos("x"), y: pos("y") }
  for (const [k, v] of Object.entries(vals)) if (!SLOT_NUM.test(v) && !(SLOT_EXPR.test(v) && /\b(var|calc)\(/.test(v))) die(`${cid}: pb-use ref="${at.ref}" ${k}="${v}": a number, or var(--…) / calc(…)`)
  if (at.transform && !/^[\w\s().,-]+$/.test(at.transform)) die(`${cid}: pb-use ref="${at.ref}" transform="${at.transform}": translate/scale/rotate with numbers only`)
  const num = (v) => SLOT_NUM.test(v), live = !Object.values(vals).every(num)
  const tf = live ? "" : [+vals.x || +vals.y ? `translate(${+vals.x} ${+vals.y})` : "", at.transform || ""].filter(Boolean).join(" ")
  const slotAttrs = live ? ` data-pb-slot="${escH(JSON.stringify({ ...vals, t: at.transform || "" }))}"` : ` data-slot-w="${vals.w}" data-slot-h="${vals.h}" style="--slot-w:${vals.w};--slot-h:${vals.h}"`
  if (live && !hoist.includes(SLOT_JS)) hoist.unshift(SLOT_JS)
  const keep = Object.entries(root).filter(([k]) => k.startsWith("data-") && !/^data-pb-use$|^data-pb-variant$|^data-slot-/.test(k)).map(([k, v]) => ` ${k}="${escH(v)}"`).join("")
  const ps = paramsOf(t.c), pcss = ":root{" + ps.filter((p) => p.css).map((p) => `${p.css}:${cssValue(p, p.value)}`).join(";") + "}" + bindCSS(t.c)
  const fonts = (t.c.fonts || []).filter((u) => ALLOWED.test(u)).map((u) => `<link rel="stylesheet" href="${escH(u)}">`).join("")
  for (const x of [fonts, `<style>${scopeCSS(pcss, scope)}</style>`, libPrelude(t.c), ...out]) if (x && !hoist.includes(x)) hoist.push(x)
  return `<g class="pbi-${t.cid} pb-inline${root.class ? " " + escH(root.class) : ""}" data-pb-use="${t.cid}" data-pb-variant="r${t.round}-${t.v.label}"${keep}${slotAttrs}${tf ? ` transform="${tf}"` : ""}>${inner}</g>`
}
function fillUses(cid, html, files, stack, hoist) {
  return html.replace(USE, (m, a, offset, whole) => {
    const at = attrsOf(a), inline = /(^|\s)inline(\s|$|=)/.test(a.replace(/"[^"]*"/g, '""')); if (!at.ref) die(`${cid}: pb-use needs ref`)
    const t = useTarget(at.ref); if (stack.includes(t.cid)) die(`pb-use loop: ${[...stack, t.cid].join(" -> ")}`)
    if (inSvg(whole, offset)) { if (!inline) die(`${cid}: pb-use ref="${at.ref}" sits inside an <svg>: add inline, so it compiles into a <g>`); return svgChild(cid, t, at, files, stack, hoist) }
    if (inline) return inlineChild(t, files, stack, hoist)
    if (!(+at.w > 0 && +at.h > 0)) die(`${cid}: pb-use ref="${at.ref}" needs w and h in px, so its space is kept before it loads (or inline, to compile it into this variant)`)
    if (!files.some((f) => f.as === t.as)) { files.push({ as: t.as, content: null }); const i = files.length - 1; files[i].content = variantOut(t.c, t.v, files, [...stack, t.cid]) }
    return `<iframe class="pb-use" src="../use/${basename(t.as)}" width="${+at.w}" height="${+at.h}" title="${escH(at.title || t.c.title)}" sandbox="allow-scripts allow-same-origin allow-forms" style="border:0;display:block;max-width:100%"></iframe>`
  })
}
// One variant's served bytes: includes filled, children embedded (their files added to files), tokens and params set.
function variantOut(c, v, files, stack = [c.id]) {
  const hoist = []
  let html = fillUses(c.id, fillAssets(c.id, fillIncludes(c.id, readFileSync(join(compDir(c.id), v.file), "utf8")), files), files, stack, hoist)
  if (hoist.length) html = /<\/body>/i.test(html) ? html.replace(/<\/body>(?![\s\S]*<\/body>)/i, hoist.join("") + "</body>") : html + hoist.join("")
  // a variant entry's "tweaks" (records from a send's spacing, arrange and input changes, reference/tray.md) built in as one stylesheet
  const tw = Array.isArray(v.tweaks) ? tweakCSS(v.tweaks) : ""; if (tw) html += `<style data-pb-tweaks>${tw}</style>`
  return wrapVariant(html, c, tokenCSS(TOK), v)
}

// ---------- variants ----------
// In each variant: slider values arrive as pb:params {vars, values, attrs}. vars set --p-* properties; attrs set data-p-*
// on the root for toggles and options; values go to window.PBValues and a "pb:values" event, for variants that draw
// with a lib (lib/draw.mjs) instead of CSS. pb:theme sets the theme and passes on to embedded children.
// A form in a preview runs as on a real page (submit events, required fields, dialogs) but can't go anywhere: the browser
// itself refuses every form address, form.submit() included. The rest stops most before that: a refusal while the page is
// still loading would end the loading too. Only inside a frame: opened by itself, the file is a plain page.
// All of it is inside a function: a variant's own `const m` or `function go` must not meet a name of ours. A submit in a
// shadow root never reaches the window, so each root a script makes gets its own listener.
const NO_FORM_OUT = `<script>(function(){if(window===top)return;var m=document.createElement("meta");m.httpEquiv="Content-Security-Policy";m.content="form-action 'none'";document.head.append(m);m.remove();var P=HTMLFormElement.prototype,E=Element.prototype,go=P.submit,get=E.getAttribute,root=E.attachShadow;function dlg(f,b){return((b&&get.call(b,"formmethod"))||get.call(f,"method")||"").toLowerCase()==="dialog"}function stay(e){if(!dlg(e.target,e.submitter))e.preventDefault()}P.submit=function(){if(dlg(this))go.call(this)};E.attachShadow=function(o){var r=root.call(this,o);r.addEventListener("submit",stay);return r};addEventListener("submit",stay)})()</script>`
const LISTENER = `<script>addEventListener("message",function(e){var d=e.data||{},r=document.documentElement,k;if(d.type==="pb:params"){for(k in d.vars||{})if(/^--p-[a-z0-9-]+$/.test(k))r.style.setProperty(k,String(d.vars[k]).replace(/[;{}<>]/g,""));for(k in d.attrs||{})if(/^data-p-[a-z0-9-]+$/.test(k))r.setAttribute(k,String(d.attrs[k]));if(d.values){window.PBValues=d.values;window.PBOverlay&&window.PBOverlay(d.values);dispatchEvent(new CustomEvent("pb:values",{detail:d.values}))}}if(d.type==="pb:theme"){r.dataset.theme=d.theme==="dark"?"dark":"light";document.querySelectorAll("iframe.pb-use").forEach(function(f){f.contentWindow&&f.contentWindow.postMessage({type:"pb:theme",theme:r.dataset.theme},"*")})}});document.addEventListener("load",function(e){var f=e.target,t=document.documentElement.dataset.theme;if(f.tagName==="IFRAME"&&f.classList.contains("pb-use")&&t)f.contentWindow.postMessage({type:"pb:theme",theme:t},"*")},true)</script>`
const attrOf = (p) => "data-p-" + String(p.key).toLowerCase().replace(/[^a-z0-9-]+/g, "-")
// binds: the component's own custom properties fed from a slider or a shared token, e.g. {"--r": "--p-radius",
// "--accent": "--t-color-accent"}. :root:root outranks the variant's own :root and [data-theme] blocks.
// A bind set on an element ({"to": "--p-height", "on": ".f"}) goes on ":root .f", which outranks ".f".
const BIND_K = /^--[a-z0-9-]+$/, BIND_V = /^--[pt]-[a-z0-9-]+$/, BIND_ON = /^[\w\s.#:>*\[\]="'-]+$/
const bindOf = (v) => (typeof v === "string" ? { to: v, on: null } : { to: v?.to, on: v?.on || null })
const bindOk = (k, v) => { const b = bindOf(v); return BIND_K.test(k) && BIND_V.test(b.to || "") && (!b.on || BIND_ON.test(b.on)) }
function bindCSS(c) {
  const by = {}
  for (const [k, v] of Object.entries(c.binds || {})) { if (!bindOk(k, v)) continue; const b = bindOf(v), sel = b.on ? `:root ${b.on}` : ":root:root"; (by[sel] ||= []).push(`${k}:var(${b.to})`) }
  return Object.entries(by).map(([sel, d]) => `${sel}{${d.join(";")}}`).join("")
}
// component.json "reads": ["brand#name.brand", "brand#categories", …]: the context or source values its variants
// draw with, as window.PBContext ({brand: {name: {brand}, categories}}). Only those paths are copied, so the rest of
// the file (prices, legal) never reaches a page. A param whose "at" falls inside a read path updates PBContext live.
function readsOf(c) {
  const ctxOut = {}, at = {}, errs = []
  for (const r of c.reads || []) {
    const ref = atRef(r); if (!ref || ref.missing) { errs.push(`reads "${r}": ${!ref ? "not <alias>#<path>" : `no source or context called ${ref.alias}`}`); continue }
    const v = getPath(ref.data, ref.path); if (v === undefined) { errs.push(`reads "${r}": nothing there`); continue }
    const segs = parsePath(ref.path); let o = (ctxOut[ref.alias] ||= {})
    for (const [i, k] of segs.entries()) {
      const last = i === segs.length - 1, val = last ? JSON.parse(JSON.stringify(v)) : undefined
      if (typeof k === "string") { o = last ? (o[k] = val) : (o[k] ||= (typeof segs[i + 1] === "string" ? {} : [])) }
      else { if (!Array.isArray(o)) { errs.push(`reads "${r}": [${k.id}] after an object`); break } let e = o.find((x) => x && x.id === k.id); if (!e) o.push((e = last ? val : { id: k.id })); else if (last) Object.assign(e, val); o = e }
    }
  }
  for (const p of paramsOf(c)) {
    if (!p.at) continue; const m = String(p.at).match(AT); if (!m) continue
    const segs = parsePath(m[2]); if (segs && getPath(ctxOut[m[1]], segs) !== undefined && typeof segs.at(-1) === "string") at[p.key] = [m[1], segs]
  }
  return { ctx: ctxOut, at, errs }
}
const OVERLAY = `function(at){window.PBOverlay=function(v){for(var k in at){if(!v||!(k in v))continue;var p=at[k],o=window.PBContext[p[0]],s=p[1],i;for(i=0;o!=null&&i<s.length-1;i++){var g=s[i];o=typeof g==="string"?o[g]:(Array.isArray(o)?o.filter(function(e){return e&&e.id===g.id})[0]:void 0)}if(o!=null)o[s[s.length-1]]=v[k]}};window.PBOverlay(window.PBValues)}`
function wrapVariant(html, c, tcss, v) {
  const ps = paramsOf(c), pcss = ":root{" + ps.filter((p) => p.css).map((p) => `${p.css}:${cssValue(p, p.value)}`).join(";") + "}" + bindCSS(c)
  const values = Object.fromEntries(ps.map((p) => [p.key, p.value])), attrs = Object.fromEntries(ps.filter((p) => typeOf(p) !== "range").map((p) => [attrOf(p), typeOf(p) === "text" ? textValue(p.value, p.maxLength) : cssValue(p, p.value)]))
  const rd = readsOf(c)
  // pbv("key", fallback, "part"): a drawing's tunable number or switch; the slider's value once declared, else the fallback
  const init = `<script>window.PBValues=${jsonScript(values)};window.pbv=function(k,d){var v=window.PBValues||{};return Object.prototype.hasOwnProperty.call(v,k)?v[k]:d};${Object.keys(rd.ctx).length ? `window.PBContext=${jsonScript(rd.ctx)};(${OVERLAY})(${jsonScript(rd.at)});` : ""}(function(a,r){for(var k in a)r.setAttribute(k,a[k])})(${jsonScript(attrs)},document.documentElement)</script>`
  const fonts = (c.fonts || []).filter((u) => ALLOWED.test(u)).map((u) => `<link rel="stylesheet" href="${escH(u)}">`).join("")   // component.json fonts reach the variant too, not only the page
  const head = `<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${NO_FORM_OUT}${fonts}<style data-pb>html{scrollbar-width:none}${tcss}${pcss}</style>${init}${libPrelude(c)}${LISTENER}`
  html = fillText(fillRefs(c.id, html, v))
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (m) => m + head)
  return `<!DOCTYPE html><html><head>${head}</head><body>${html}</body></html>`
}
const ALLOWED = /^(https:\/\/(fonts\.googleapis\.com|fonts\.gstatic\.com|cdnjs\.cloudflare\.com|cdn\.jsdelivr\.net|unpkg\.com)\/)/
function variantProblems(html) {
  const out = []
  for (const m of html.matchAll(/(?:src|href)\s*=\s*["']?(https?:[^"'\s>]+)/gi)) if (!ALLOWED.test(m[1])) out.push(`loads ${m[1]} (blocked in artifacts)`)
  for (const m of html.matchAll(/url\(\s*["']?(https?:[^"')]+)/gi)) if (!ALLOWED.test(m[1])) out.push(`url(${m[1]}) (blocked in artifacts)`)
  return out
}

// ---------- base: what a set of changes was made against ----------
// tokens.json flattened to --t-* names, light and dark together; brand tokens stay out (they're the build stamp)
const flatOf = (T) => { const f = {}; (function walk(o, pre) { for (const [k, v] of Object.entries(o || {})) { if (k === "light" || k === "dark" || (!pre && k === "grid")) continue; if (v && typeof v === "object") walk(v, `${pre}${k}-`); else f[`--t-${pre}${k}`] = String(v) } })(T, ""); for (const [k, v] of Object.entries(T.color?.light || {})) f[`--t-color-${k}`] = `${v} / dark ${T.color?.dark?.[k] ?? v}`; return f }
const usedTokens = (c, srcs) => [...new Set([...srcs.matchAll(/var\((--t-[a-z0-9-]+)/g)].map((m) => m[1]).concat(Object.values(c.binds || {}).map((b) => bindOf(b).to).filter((t) => t && t.startsWith("--t-"))))].sort()
function baseOf(c, round) {
  const files = round.variants.map((v) => fillIncludes(c.id, readFileSync(join(compDir(c.id), v.file), "utf8"))) // included fragments count as the variant's own text, so moving text into an include changes nothing
  // Only the tokens this component uses: a token edit elsewhere doesn't orphan its saved sliders
  const own = flatOf(tokens), used = usedTokens(c, files.join("\n")).map((t) => [t, own[t] ?? null])
  return sha(JSON.stringify(paramsOf(c).map((p) => [p.key, p.value])), JSON.stringify(used), ...files).slice(0, 16)
}

// ---------- pages ----------
const read = (f) => readFileSync(join(TPL, f), "utf8")
const jsonScript = (o) => JSON.stringify(o).replace(/</g, "\\u003c")
const escH = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;")
// UI icons: the skill bundles Tabler outline (assets/tabler). A brand.json "uiIcons" naming Tabler sets the stroke, and its
// "names" ({close: "x", back: "chevron-left", …}) pick the icon, read from the brand's brand/ui-icons/<name>.svg, else the bundled copy. Without one: Tabler's own stroke.
const ICON_DIR = join(HERE, "../assets/tabler")
function iconConfig() {
  const ui = ctx.brand && ctx.brand.uiIcons; if (!ui || !/tabler/i.test(ui.library || ui.svgPackage || "")) return null
  const paths = {}
  for (const [k, v] of Object.entries(ui.names || {})) { if (!/^[a-z0-9-]+$/.test(v)) continue; const f = join(ICON_DIR, `${v}.svg`), own = brandFile(`brand/ui-icons/${v}.svg`); if (own || existsSync(f)) paths[k] = [...String(own || readFileSync(f, "utf8")).matchAll(/<path (?!stroke="none")[^>]*\/>/g)].map((m) => m[0].replace(" />", "/>")).join("") }
  return { stroke: +ui.stroke || 2, paths }
}
function page({ title, search, data, js }) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escH(title)}</title>
<meta name="claude:search" content="${escH(search)}">
<style>${read("pb.css")}</style></head><body>
<script type="application/json" id="pb-data">${jsonScript(data)}</script>${iconConfig() ? `<script>window.PB_ICONS=${jsonScript(iconConfig())}</script>` : ""}
<div id="app"><p class="pb-loading">Loading ${escH(title)}…</p></div>
<script>${tweakCSS.toString()}
${read("pb-shared.js")}
${read(js)}</script></body></html>`
}
// board.json "watch": {every: minutes}: someone checks this board's sends that often (reference/sends.md)
const doneOf = () => { const n = +(board.watch || {}).done; return n > 0 && n <= 10080 ? n : 0 }
const watchOf = () => { const n = +(board.watch || {}).every; return n > 0 && n <= 1440 ? n : 0 }
function componentData(c, entry) {
  const round = c.rounds[c.rounds.length - 1]
  return {
    kind: "component", board: board.title, slug: entry.slug || null, id: c.id, title: c.title, group: entry.group || "", owner: entry.owner || null,
    orchestrator: board.orchestrator || null, round: round.n, brief: round.brief || "", status: round.status || "open",
    base: baseOf(c, round), params: paramsOf(c).map((p) => ({ key: p.key, label: p.label, group: p.group || "", type: typeOf(p), options: p.options, ...(typeOf(p) === "text" && p.maxLength ? { maxLength: p.maxLength } : {}), value: p.value, min: p.min, max: p.max, step: p.step, unit: p.unit || "", hard: p.hard, css: p.css || null, control: typeOf(p) === "range" && p.control === "stepper" ? "stepper" : null, attr: typeOf(p) === "range" ? null : attrOf(p), part: p.part || null, when: p.when || null, owner: p.owner || (p.fromContext ? "context" : null), shared: p.shared, note: p.note || "" })), parts: c.parts || {}, check: c.check ? `lib/${c.check}.mjs` : null, fonts: (c.fonts || []).filter((u) => ALLOWED.test(u)), rules: c.rules || [], grid: gridOf(tokens), frames: c.frames || { phone: [390, 640], desktop: [1280, 720] },
    variants: round.variants.map((v) => ({ label: v.label, why: v.why || "", recommended: !!v.recommended, src: vPath(c.id, round.n, v.label) })),
    history: c.rounds.slice(0, -1).map((r) => { const v = shownOf(c, r); return { n: r.n, brief: r.brief || "", picked: r.picked || null, note: r.note || "", ...(v ? { shown: v.label, src: vPath(c.id, r.n, v.label) } : {}) } }),
    combined: null, links: linksOf(c), tree: { madeOf: treeOf(c.id, directUses), usedIn: treeOf(c.id, directUsers) }, readiness: readinessOf(c.id), level: c.level || null, tray: trayOf(c).tray, ...(watchOf() ? { watch: { every: watchOf(), ...(doneOf() ? { done: doneOf() } : {}) } } : {}), stamp: stampOf(), template: TPL_V, context: contextInfo(), theme: board.theme === "dark" ? "dark" : "light",
  }
}
// A node's output is built in memory; its hash is the hash of every file it would serve, so two builds with the same
// hash serve the same bytes. A page is written only when its hash changes, and published only when its hash differs
// from the one recorded at the last publish (board.json "published"). Children are part of the parent's files, so
// a change below changes every hash above it (a Merkle tree), and nothing else.
const vPath = (id, n, label) => `v/${id}/r${n}-${label}.html`
// An earlier round on the page: its picked variant (else the recommended one, else the first), one file per round,
// for the last HISTORY rounds only, so history costs one variant per round and old rounds cost nothing.
const HISTORY = 4
const shownOf = (c, r) => { const k = c.rounds.indexOf(r); if (k < 0 || k >= c.rounds.length - 1 || k < c.rounds.length - 1 - HISTORY) return null
  const v = r.variants.find((x) => x.label === r.picked) || r.variants.find((x) => x.recommended) || r.variants[0]; return v && existsSync(join(compDir(c.id), v.file)) ? v : null }
const hashOf = (files) => sha(...files.map((f) => f.as).sort().flatMap((as) => [as, sha(files.find((f) => f.as === as).content)])).slice(0, 16)
function genComponent(entry) {
  const c = loadComp(entry.id), errs = checkComp(c); if (errs.length) die(`${c.id}: ${errs.join("; ")}`)
  const round = c.rounds[c.rounds.length - 1], tcss = tokenCSS(TOK), files = []
  for (const v of round.variants) {
    const src = join(compDir(c.id), v.file); if (!existsSync(src)) die(`${c.id}: no ${src}`)
    const as = vPath(c.id, round.n, v.label); files.push({ as, content: null }); files.find((f) => f.as === as).content = variantOut(c, v, files)
  }
  for (const r of c.rounds.slice(0, -1)) { const v = shownOf(c, r); if (!v) continue; const as = vPath(c.id, r.n, v.label); if (!files.some((f) => f.as === as)) files.push({ as, content: variantOut(c, v, files) }) }
  const data = componentData(c, entry)
  if (c.check) files.push({ as: `lib/${c.check}.mjs`, content: libText(c.check) })
  files.unshift({ as: "index.html", content: page({ title: `${c.title} · ${board.title}`, search: `One design component's round of variants, side by side on phone and desktop, with sliders to fine-tune it and a button to send picks and notes to the session that iterates on it. A design review board for one component.`, data, js: "component.js" }) })
  return { id: c.id, title: `${c.title} · ${board.title}`, slug: entry.slug || null, base: data.base, files, hash: hashOf(files.map((f) => (f.as === "index.html" && entry.slug ? { ...f, content: f.content.replace(`"slug":${JSON.stringify(entry.slug)}`, '"slug":null') } : f))) }   // the slug is left out of the hash, so recording it doesn't make a page that was just published stale
}
function genCombined(parts) {
  const files = [], comps = []
  for (const entry of board.components) {
    const c = loadComp(entry.id), d = componentData(c, entry), built = parts[entry.id]
    for (const f of built.files) if (f.as !== "index.html" && !files.some((x) => x.as === f.as)) files.push(f) // the component's own bytes, same path
    comps.push({ id: d.id, title: d.title, group: d.group, owner: d.owner, round: d.round, brief: d.brief, base: d.base, variants: d.variants, frames: d.frames, url: entry.url || null, readiness: d.readiness })
  }
  // Build order: each component nothing else uses, with what it's made of nested under it, every badge with its readiness
  const code = codeMap(), stamp = (t) => t.map((n) => ({ ...n, readiness: readinessOf(n.id, code).state, children: stamp(n.children) }))
  const order = board.components.map((e) => e.id).filter((id) => !directUsers(id).length).map((id) => stamp([{ id, title: loadComp(id).title, url: PAGE_URL.test(board.components.find((e) => e.id === id).url || "") ? board.components.find((e) => e.id === id).url : null, children: treeOf(id, directUses) }])[0])
  const data = { kind: "combined", theme: board.theme === "dark" ? "dark" : "light", board: board.title, orchestrator: board.orchestrator || null, stamp: stampOf(), template: TPL_C, context: contextInfo(), components: comps, order }
  files.unshift({ as: "index.html", content: page({ title: board.title, search: `Every design component of a board on one page, each with its latest round of variants; pick and note across components and send them together as one batch. A combined design review board.`, data, js: "combined.js" }) })
  return { id: "combined", title: board.title, slug: board.combined?.slug || null, files, hash: hashOf(files) }
}
function genAll() { const parts = {}; for (const e of board.components) parts[e.id] = genComponent(e); return { parts, combined: genCombined(parts) } }
const builtHash = (id) => { const f = join(OUT, id, "publish.json"); return existsSync(f) ? readJSON(f).hash || null : null }
// The hash last published, kept in the node's own out/<id>/published.json, so each owner writes only its own file.
const pubFile = (id) => join(OUT, id, "published.json")
const publishedHash = (id) => (existsSync(pubFile(id)) ? readJSON(pubFile(id)).hash || null : null)
function writeNode(n, force) {
  const dir = join(OUT, n.id)
  if (!force && builtHash(n.id) === n.hash && n.files.every((f) => existsSync(join(dir, f.as))) && readJSON(join(dir, "publish.json")).template === tplFor(n.id) && pageTpl(dir) === tplFor(n.id)) return false
  // Build in a temporary folder and swap it in, so a publish reading out/<id> never sees a half-built page
  const tmp = join(OUT, `.tmp-${n.id}-${process.pid}`), old = join(OUT, `.old-${n.id}-${process.pid}`)
  rmSync(tmp, { recursive: true, force: true }); mkdirSync(tmp, { recursive: true })
  for (const f of n.files) { mkdirSync(dirname(join(tmp, f.as)), { recursive: true }); writeFileSync(join(tmp, f.as), f.content) }
  writeFileSync(join(tmp, "publish.json"), JSON.stringify({ slug: n.slug, title: n.title, mode: "replace", hash: n.hash, stamp: stampOf(), template: tplFor(n.id), files: n.files.map((f) => ({ as: f.as, path: join(dir, f.as) })) }, null, 2) + "\n")
  withLock(dir, () => { // one swap at a time per page; the last published record is carried over inside the lock
    if (existsSync(pubFile(n.id))) copyFileSync(pubFile(n.id), join(tmp, "published.json"))
    if (existsSync(dir)) renameSync(dir, old); renameSync(tmp, dir); rmSync(old, { recursive: true, force: true })
  })
  return true
}
function buildComponent(entry) { const n = genComponent(entry); writeNode(n); return n }
function buildCombined() { const { combined } = genAll(); writeNode(combined); return combined }

// ---------- layering: is a variant drawing from tokens and its children, or copying them? ----------
// A variant's own text, with its component-local includes filled in. Folder-context includes (@tag/…) are never its own;
// with shared = false, neither are shared/ includes: one shared file used by three components is one source, not three copies.
// A tuning slider written into a variant lives in a sandboxed frame: the board can't save it or send it, so its value is
// lost on refresh (the logo board's gap slider). Tuning goes through params. check flags range and colour inputs only:
// radios, checkboxes, numbers and selects are usually the product's own UI. A product slider is a named part (data-part);
// a prototype-only switch carries data-proto-only. The params scan also picks up checkboxes, numbers and selects.
const HAND = /<(input|select)\b[^>]*>/gi
const handInputs = (html) => [...html.matchAll(HAND)].map((m) => m[0]).filter((t) => !/\bdata-proto-only\b/i.test(t) && (/^<select/i.test(t) || /type\s*=\s*["']?(range|number|checkbox|color)\b/i.test(t)))
const handControls = (html) => handInputs(html).filter((t) => /type\s*=\s*["']?(range|color)\b/i.test(t) && !/\bdata-part\s*=/i.test(t))
const attrOfTag = (t, k) => (t.match(new RegExp(`\\b${k}\\s*=\\s*["']?([^"'\\s>]*)`, "i")) || [])[1]
const STEP_BY_UNIT = { px: 1, mm: 0.5, pt: 0.5, rem: 0.05, em: 0.05, "%": 1, deg: 1, ms: 10, s: 0.05, vw: 1, vh: 1, fr: 0.1 }
// What a round draws with but doesn't declare, as param declarations: hand-made inputs and var(--p-name, fallback) uses.
const PBV = /\bpbv\(\s*(?:"|')([a-z][a-z0-9-]*)(?:"|')\s*,\s*([^,)]+?)\s*(?:,\s*(?:"|')([\w.-]+)(?:"|')\s*)?\)/g
// A figure drawn in script (createElementNS, or SVG markup in a JS string) names its parts with data-part, or Select a part
// can only pick the whole drawing. Returns each script (an included file, or "inline") that draws and names nothing.
const DRAWS = /createElementNS\(|['"`]<(svg|path|g|circle|ellipse|polygon|polyline|rect|line)\b/
function drawnUnnamed(c, v) {
  const src = readFileSync(join(compDir(c.id), v.file), "utf8"), out = []
  for (const m of src.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
    const body = m[1], incs = [...body.matchAll(INCLUDE)].map((x) => x[1]).filter((x) => !x.startsWith("@"))
    for (const f of incs) { const t = ownText(c.id, includeText(c.id, f)); if (DRAWS.test(t) && !/data-part\b/.test(t)) out.push(f) }
    const inline = body.replace(INCLUDE, ""); if (DRAWS.test(inline) && !/data-part\b/.test(inline)) out.push("its inline script")
  }
  return out
}
function scanParams(c) {
  const have = new Set(paramsOf(c).map((p) => p.key)), cssHave = new Set(paramsOf(c).map((p) => p.css).filter(Boolean)), out = [], notes = []
  const r = c.rounds[c.rounds.length - 1], keyOf = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
  const partLabels = {}, usedParts = new Set()
  const add = (p, from) => { if (!p.key || have.has(p.key)) return; have.add(p.key); if (p.css) cssHave.add(p.css); out.push(p); notes.push(`${p.key}: from ${from}`) }
  for (const v of r.variants) {
    const src = ownText(c.id, fillIncludes(c.id, readFileSync(join(compDir(c.id), v.file), "utf8")))
    for (const t of handInputs(src).filter((t) => !/\bdata-part\s*=/i.test(t))) {
      const key = keyOf(attrOfTag(t, "name") || attrOfTag(t, "id")), type = (attrOfTag(t, "type") || "").toLowerCase(), base = { key, label: key.replace(/-/g, " "), group: "Settings", css: `--p-${key}` }
      if (!key) { notes.push(`${v.label}: ${t.slice(0, 80)} has no id or name; give it one and run again`); continue }
      if (type === "checkbox") add({ ...base, type: "toggle", value: /\bchecked\b/i.test(t) }, `${v.label} ${t.slice(0, 60)}`)
      else if (type === "range" || type === "number") {
        const n = (k, d) => (Number.isFinite(+attrOfTag(t, k)) && attrOfTag(t, k) !== undefined ? +attrOfTag(t, k) : d)
        const min = n("min", 0), max = n("max", 100), step = n("step", 1), value = n("value", (min + max) / 2)
        add({ ...base, type: "range", value, min, max, step, unit: "", ...(type === "number" ? { control: "stepper" } : {}) }, `${v.label} ${t.slice(0, 60)}`)
      } else if (/^<select/i.test(t)) notes.push(`${key}: a select; write its options by hand as {type: "options", options: [{value, label}]}`)
      else notes.push(`${key}: ${type} input; colours come from tokens, so use options over token names`)
    }
    // a drawing's pbv("key", fallback[, "part"]) calls, in the variant and the scripts it includes
    for (const m of src.matchAll(/data-part=(?:"|')([\w.-]+)(?:"|')\s+data-part-label=(?:"|')([^"'<>]+)(?:"|')/g)) if (!(m[1] in partLabels)) partLabels[m[1]] = m[2]
    for (const m of src.matchAll(PBV)) {
      const key = m[1], fb = m[2].trim(), part = m[3] || undefined; if (have.has(key)) continue
      if (part) usedParts.add(part)
      const base = { key, label: key.replace(/-/g, " "), group: part ? partLabels[part] || part.replace(/[-_.]+/g, " ") : "Drawing", ...(part ? { part } : {}) }
      if (fb === "true" || fb === "false") { add({ ...base, type: "toggle", value: fb === "true" }, `${v.label} pbv("${key}", ${fb})`); continue }
      const num = fb.match(/^-?\d*\.?\d+$/); if (!num) { notes.push(`${key}: pbv("${key}", ${fb}) has no number or true/false fallback; declare it by hand`); have.add(key); continue }
      const value = +fb, frac = fb.includes("."), step = frac ? (Math.abs(value) < 1 ? 0.01 : 0.1) : 1, span = Math.max(Math.abs(value), 10 * step)
      add({ ...base, type: "range", value, min: value < 0 ? +(value - span).toFixed(4) : 0, max: +(value + span).toFixed(4), step, unit: "" }, `${v.label} pbv("${key}", ${fb}${part ? `, "${part}"` : ""})`)
    }
    for (const m of src.matchAll(/var\(\s*(--p-[a-z0-9-]+)\s*(?:,\s*([^)]+))?\)/g)) {
      const css = m[1], fb = (m[2] || "").trim(); if (cssHave.has(css)) continue
      const key = css.slice(4), num = fb.match(/^(-?[\d.]+)([a-z%]*)$/i)
      if (!num) { notes.push(`${key}: var(${css}${fb ? ", " + fb : ""}) has no number fallback; declare it by hand`); cssHave.add(css); continue }
      const value = +num[1], unit = num[2] || "", frac = String(num[1]).includes("."), step = frac ? Math.min(STEP_BY_UNIT[unit] ?? 0.1, 0.1) : STEP_BY_UNIT[unit] ?? 1
      add({ key, label: key.replace(/-/g, " "), group: "Settings", type: "range", value, min: 0, max: Math.max(value * 2, value + 10 * step), step, unit, css }, `${v.label} var(${css}, ${fb})`)
    }
  }
  const parts = Object.fromEntries([...usedParts].filter((x) => partLabels[x] && !(c.parts || {})[x]).map((x) => [x, partLabels[x]]))
  return { params: out, notes, parts }
}
const ownText = (cid, html, depth = 0, shared = true) => html.replace(INCLUDE, (m, src) => (src.startsWith("@") || (!shared && src.startsWith("shared/")) || depth > 4 ? "" : ownText(cid, includeText(cid, src), depth + 1, shared)))
const hex6 = (h) => { h = h.toLowerCase().replace(/^#/, ""); return h.length === 3 ? h.split("").map((x) => x + x).join("") : h.slice(0, 6) }
function brandHexes() {   // "#rrggbb" -> the token that holds it, from the brand's roles and glazes
  const out = {}, b = ctx.brand; if (!b) return out
  for (const r of b.color?.roles || []) for (const k of ["light", "dark"]) if (/^#[0-9a-f]{3,8}$/i.test(r[k] || "")) out[hex6(r[k])] ||= `--t-color-${r.name}`
  for (const c of b.categories || []) for (const k of ["light", "dark"]) if (/^#[0-9a-f]{3,8}$/i.test(c.glaze?.[k] || "")) out[hex6(c.glaze[k])] ||= `--t-color-glaze-${c.id}`
  return out
}
function stripVars(t) { let prev; do { prev = t; t = t.replace(/var\([^()]*\)/g, "") } while (t !== prev); return t }   // a hex inside a var() fallback is allowed
function literalBrandHex(text) {
  const map = brandHexes(), found = []
  for (const m of stripVars(text).matchAll(/#([0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3})(?![0-9a-z_-])/gi)) { const h = hex6(m[1]), t = map[h]; if (t && h !== "ffffff" && h !== "000000") found.push(`#${m[1]} (use ${t})`) }
  return [...new Set(found)]
}
const declaredTokens = (text) => [...new Set([...text.matchAll(/(?:^|[;{\s])(--t-[a-z0-9-]+)\s*:/g)].map((m) => m[1]))]
// Class names each component's latest round defines in its CSS, and the class names a variant's markup uses.
const classDefs = (text) => new Set([...[...text.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join("\n").matchAll(/\.([a-zA-Z][\w-]*)/g)].map((m) => m[1]))
const classUses = (text) => new Set([...text.matchAll(/\bclass="([^"]*)"/g)].flatMap((m) => m[1].split(/\s+/)).filter(Boolean))
// A warning, not a failure: components that define the same class names in their own CSS. An embedded child's CSS
// isn't in its parent's own text, so shared definitions mean a copy. Classes are grouped by the set of components
// that define them; a group of 3+ names is reported once. The build can't tell which is the original, so it names them all.
function copiedChildren() {
  const last = (c) => c.rounds[c.rounds.length - 1], comps = board.components.map((e) => loadComp(e.id))
  const by = {}
  for (const c of comps) for (const k of new Set(last(c).variants.flatMap((v) => [...classDefs(ownText(c.id, readFileSync(join(compDir(c.id), v.file), "utf8"), 0, false))]))) if (k.length > 2) (by[k] ||= []).push(c.id)
  const groups = {}; for (const [k, ids] of Object.entries(by)) if (ids.length > 1) (groups[ids.join(" ")] ||= []).push(k)
  return Object.entries(groups).filter(([, ks]) => ks.length >= 3).sort((a, b) => b[1].length - a[1].length).map(([ids, ks]) => {
    const list = ids.split(" "); return `${list.join(", ")} all define ${ks.slice(0, 4).join(", ")}${ks.length > 4 ? ` and ${ks.length - 4} more` : ""}: if one is the original, the others should embed it (<pb-use ref="${list[0]}" inline></pb-use>) instead of a copy`
  })
}
const flatTokens = (T) => { const f = {}; (function walk(o, pre) { for (const [k, v] of Object.entries(o || {})) { if (k === "light" || k === "dark" || (!pre && k === "grid")) continue; if (v && typeof v === "object") walk(v, `${pre}${k}-`); else f[`--t-${pre}${k}`] = String(v) } })(T, ""); return f }

// ---------- commands ----------
// out/refs.json: every @ref the board's current rounds use, {ref: [{page, url, commit}]}, so a record's page can list
// where it's used. refs.mjs uses <file> <board>… merges several boards' files into one.
function writeRefs() {
  const out = {}, commit = (tag) => (context.find((x) => x.tag === tag) || {}).commit || null
  for (const e of board.components) {
    const c = loadComp(e.id), r = c.rounds[c.rounds.length - 1]; if (!r) continue
    const html = r.variants.map((v) => { try { return fillIncludes(e.id, readFileSync(join(B, "components", e.id, v.file), "utf8")) } catch { return "" } }).join("\n")
    const names = new Set([...productRefsIn(html).map((x) => x.ref), ...refsIn(html).filter((x) => !x.startsWith("@product:"))])
    for (const ref of names) (out[ref] ||= []).push({ page: `${board.title || "Board"} › ${c.title || e.id}`, url: PAGE_URL.test(e.url || "") ? e.url : null, commit: commit(ref.startsWith("@product:") ? "products" : "brand") })
  }
  const f = join(OUT, "refs.json"), body = JSON.stringify(Object.fromEntries(Object.keys(out).sort().map((k) => [k, out[k]])), null, 1) + "\n"
  if (!existsSync(f) || readFileSync(f, "utf8") !== body) { mkdirSync(OUT, { recursive: true }); writeFileSync(f, body) }
  // A board that uses @product updates the shared "Used in" file itself (operator: "automatic"): docs/design/uses.json in
  // the products context's repo, or board.json "uses" (a path from the board folder). Only this board's entries change.
  const prod = Object.fromEntries(Object.entries(out).filter(([k]) => k.startsWith("@product:"))), pc = (board.context || []).find((x) => x.tag === "products")
  const target = usesFile()
  if (target && (Object.keys(prod).length || existsSync(target))) {
    const key = board.title ? `${board.title} (${basename(B)})` : basename(B)
    if (updateUses(target, key, prod)) console.log(`uses: ${Object.keys(prod).length} @product ref(s) from this board -> ${target} (commit it with the board)`)
  }
}
if (cmd === "build") {
  // --only <id>: build that node alone, for a sub-conductor; the orchestrator's full build does the composites and combined
  const all = has("--all"), only = flag("--only")
  if (only && !board.components.some((e) => e.id === only) && only !== "combined") die(`no component ${only}`)
  const nodes = only && only !== "combined" ? [genComponent(board.components.find((e) => e.id === only))] : (({ parts, combined }) => (only === "combined" ? [combined] : [...Object.values(parts), combined]))(genAll())
  for (const n of nodes) {
    const wrote = writeNode(n, all), pub = publishedHash(n.id)
    if (n.id === "combined") { console.log(`combined: ${n.files.length} file(s), hash ${n.hash}, ${wrote ? "built" : "unchanged"} (local only, not published)`); continue }
    console.log(`${n.id}: ${n.files.length} file(s), hash ${n.hash}${n.base ? `, base ${n.base}` : ""}, ${wrote ? "built" : "unchanged"}${pub === n.hash ? ", published" : ` -> publish out/${n.id}/publish.json${n.slug ? "" : " (new artifact)"}`}`)
  }
  if (!only) writeRefs()
  const todo = nodes.filter((n) => n.id !== "combined" && publishedHash(n.id) !== n.hash).map((n) => n.id)
  console.log(todo.length ? `to publish: ${todo.join(", ")}; after each, pb.mjs set <board> <id> --published` : "nothing to publish")
} else if (cmd === "check") {
  // Prints failures only, and a count; --verbose prints every check
  let bad = 0, good = 0; const loud = has("--verbose"), say = (ok, m) => { if (!ok) bad++; else good++; if (!ok || loud) console.log(`${ok ? "ok  " : "FAIL"} ${m}`) }
  for (const id of noFolder) say(false, `${id}: ${noFolderMsg(id)}`)
  { const cb = board.combined; say(cb == null || (typeof cb === "object" && !Array.isArray(cb) && cb.publish !== true), `board.json combined: ${cb == null ? "none (a local build only)" : cb.publish === true ? "publish: true isn't supported; the combined page is a local build, never published" : typeof cb !== "object" || Array.isArray(cb) ? 'an object, e.g. {"publish": false, "archive": {"slug": …}}' : "a local build only, not published"}`) }
  { const w = board.watch; say(w == null || (watchOf() > 0 && (w.done == null || doneOf() > 0)), `board.json watch: ${w == null ? "none" : watchOf() ? `every ${watchOf()} minutes` : 'use {"every": <minutes>, "done": <minutes>}: every 1 to 1440, done 1 to 10080 (120 if left out)'}`) }
  for (const x of context) say(!x.fallback || has("--allow-fallback"), `context ${x.tag}: ${x.fallback ? "read from the fallback copy, not its source; fix the source, or pass --allow-fallback" : "read from its source"}`)
  const served = {}; for (let i = 0; i < rest.length; i++) if (rest[i] === "--served") { const [id, f] = rest[++i].split("="); served[id] = readJSON(f) }
  const tcss = tokenCSS(TOK)
  for (const e of board.components) {
    const c = loadComp(e.id), errs = checkComp(c); say(!errs.length, `${e.id}: component.json${errs.length ? " — " + errs.join("; ") : ""}`)
    if (errs.length) continue
    // the hierarchy (reference/hierarchy.md): a level, what it's made of, nothing above its own level
    say(LEVELS.includes(c.level), `${e.id}: ${LEVELS.includes(c.level) ? `level ${c.level}` : `has no level (${LEVELS.join(", ")}): pb.mjs level <board> ${e.id} <level>`}`)
    { const m = madeOf(c); say(m.length || Array.isArray(c.reuses), `${e.id}: ${m.length ? `made of ${m.join(", ")}` : Array.isArray(c.reuses) ? "made of nothing that exists yet (reuses: [])" : `says nothing of what it's made of: pb.mjs inventory <board> lists the pieces; embed them, or record none with pb.mjs level <board> ${e.id} ${c.level || "<level>"} --reuses ""`}`) }
    { const unknown = (Array.isArray(c.reuses) ? c.reuses : []).filter((r) => !reuseKnown(r)); if (unknown.length) say(false, `${e.id}: reuses ${unknown.join(", ")}, which pb.mjs inventory doesn't list; name a piece that exists`) }
    for (const k of directUses(e.id)) { const kl = loadComp(k).level; if (RANK[kl] > RANK[c.level]) say(false, `${e.id}: ${/^[aeiou]/.test(c.level) ? "an" : "a"} ${c.level} embeds ${k}, ${/^[aeiou]/.test(kl) ? "an" : "a"} ${kl}; a piece embeds its own level or smaller`) }
    const round = c.rounds[c.rounds.length - 1], dir = join(OUT, e.id)
    const pub = existsSync(join(dir, "publish.json")) ? readJSON(join(dir, "publish.json")) : null
    say(!!pub, `${e.id}: built`); if (!pub) continue
    say((pub.stamp || null) === stampOf(), `${e.id}: built from the current context${(pub.stamp || null) === stampOf() ? "" : ` — built from ${pub.stamp || "none"}, now ${stampOf()}: rebuild and republish`}`)
    { const was = pub.template || pageTpl(dir) || "none", page = pageTpl(dir) || "none"; say(was === TPL_V && page === TPL_V, `${e.id}: built with template ${TPL_V}${was === TPL_V && page === TPL_V ? "" : ` — the page has ${page === was ? was : `${page} (publish.json ${was})`}: rebuild ${e.id} (pb.mjs build) and republish out/${e.id}/publish.json`}`) }
    for (const v of round.variants) {
      const src = readFileSync(join(compDir(e.id), v.file), "utf8"), outF = join(dir, vPath(e.id, round.n, v.label))
      say(existsSync(outF) && readFileSync(outF, "utf8") === variantOut(c, v, []), `${e.id} ${v.label}: built page matches its source and tokens`)
      const left = [...fillText(fillIncludes(e.id, src)).matchAll(CTX_TEXT)].map((m) => m[0]); say(!left.length, `${e.id} ${v.label}: ${left.length ? `no value for ${left.join(", ")}` : "every {{context}} text has a value"}`)
      const probs = variantProblems(src); say(!probs.length, `${e.id} ${v.label}: ${probs.length ? probs.join("; ") : "loads nothing from blocked hosts"}`)
      const own = ownText(e.id, src), hexes = literalBrandHex(own), decl = declaredTokens(own), hand = handControls(own)
      say(!hand.length, `${e.id} ${v.label}: ${hand.length ? `has its own control${hand.length > 1 ? "s" : ""} (${hand.map((t) => t.slice(0, 60)).join("; ")}): the board can't save or send ${hand.length > 1 ? "them" : "it"}, so ${hand.length > 1 ? "they reset" : "it resets"} on refresh. Make ${hand.length > 1 ? "each" : "it"} a param (pb.mjs params <board> ${e.id}), or mark a state switch data-proto-only` : "every control is a param"}`)
      { const refs = brandRefs(), bad = [...new Set(refsIn(fillIncludes(e.id, src)))].filter((r) => !r.startsWith("@product:")).filter((r) => !refs.has(r) || (refs.get(r).url && !refs.get(r).url())); say(!bad.length, `${e.id} ${v.label}: ${bad.length ? `unknown brand ref${bad.length > 1 ? "s" : ""} ${bad.join(", ")}: pb.mjs brand <board> lists them` : "every brand @ref is known"}`) }
      { const at = [...new Set([...fillIncludes(e.id, src).matchAll(/\b(src|href)\s*=\s*(?:"|')(@category-icon:[a-z0-9-]+)(?:"|')/g)].map((m) => `${m[2]} in ${m[1]}=: a picture can't take the text's colour; write <pb-brand ref="${m[2]}" h="24">`))]; if (at.length) say(false, `${e.id} ${v.label}: ${at.join("; ")}`) }
      { const pr = productRefsIn(fillIncludes(e.id, src)), errs = pr.length && !ctx.products ? ["@product refs but no \"products\" context in board.json"] : [...new Set(pr.map((r) => r.field ? lookup(ctx.products, r.ref, r.field).error : `${r.ref}: <pb-ref> needs field="…"`).filter(Boolean))]
        if (pr.length) say(!errs.length, `${e.id} ${v.label}: ${errs.length ? errs.join("; ") : `${pr.length} @product ref(s) resolve`}`) }
      { const hm = handMadeBrand(c, own); say(!hm.length, `${e.id} ${v.label}: ${hm.length ? hm.join("; ") : "draws no brand piece by hand"}`) }
      { const cp = copiesIn(own); say(!cp.length, `${e.id} ${v.label}: ${cp.length ? cp.map((x) => `copies ${x.skill}'s ${x.name}() (${x.share}% of it): use ${x.use}`).join("; ") : "copies no skill's piece"}`) }
      say(!hexes.length, `${e.id} ${v.label}: ${hexes.length ? `brand colour written as a literal: ${hexes.join(", ")}` : "brand colours come from tokens"}`)
      say(!decl.length, `${e.id} ${v.label}: ${decl.length ? `declares ${decl.join(", ")}; tokens come from tokens.json or the brand, never a variant` : "declares no --t-* token"}`)
      { const files = drawnUnnamed(c, v); if (files.length) console.log(`warn ${e.id} ${v.label}: ${files.join(", ")} draw${files.length > 1 ? "" : "s"} in script and name${files.length > 1 ? "" : "s"} no parts, so Select a part can't reach inside the drawing. Put data-part (and data-part-label) on each group someone might point at, nested (reference/drawn.md)`) }
      { const undeclared = [...new Set([...own.matchAll(PBV)].map((m) => m[1]))].filter((k) => !paramsOf(c).some((p) => p.key === k)); if (undeclared.length) console.log(`warn ${e.id} ${v.label}: pbv() reads ${undeclared.join(", ")}, which no param declares, so no slider moves ${undeclared.length > 1 ? "them" : "it"}: pb.mjs params <board> ${e.id} --write`) }
      const dataKB = [...own.matchAll(/data:(?:image|video|font)\/[^"')\s]+/g)].reduce((n, m) => n + m[0].length, 0) / 1024
      if (dataKB > 64) console.log(`warn ${e.id} ${v.label}: ${dataKB.toFixed(0)} KB of data: URLs; ship them as files with <pb-asset src="…">`)
      const kb = statSync(outF).size / 1024; say(kb < 2048, `${e.id} ${v.label}: ${kb.toFixed(0)} KB`)
    }
    const html = readFileSync(join(dir, "index.html"), "utf8"), data = JSON.parse(html.match(/<script type="application\/json" id="pb-data">([\s\S]*?)<\/script>/)[1])
    say(data.base === baseOf(c, round), `${e.id}: page base ${data.base} is the sources' base`)
    const ruleRes = evalRules(c.rules, Object.fromEntries(paramsOf(c).map((p) => [p.key, p.value])))
    for (const r of ruleRes) say(!r.bad, `${e.id}: rule ${r.id} at current values${r.bad ? ` — ${r.why}` : ""}`)
    say(pub.files.every((f) => existsSync(f.path)), `${e.id}: every file in publish.json exists`)
    if (served[e.id]) { // list_files output saved as JSON: every served file is a built file, byte for byte
      const want = Object.fromEntries(pub.files.map((f) => [f.as, createHash("sha256").update(readFileSync(f.path)).digest("hex")]))
      const got = Object.fromEntries((served[e.id].files || []).map((f) => [f.path, f.sha256]))
      for (const [as, h] of Object.entries(want)) say(got[as] === h, `${e.id}: served ${as} ${got[as] ? (got[as] === h ? "matches local" : "differs from local") : "is missing"}`)
      const extra = Object.keys(got).filter((p) => !(p in want)); say(!extra.length, `${e.id}: no stale files served${extra.length ? ` — ${extra.join(", ")} (publish with mode "replace")` : ""}`)
    }
  }
  // A lib the owning skill writes (product-prototype's lib/pp.mjs, marked on its first line) carries the pieces verbatim:
  // that is the include, not a copy. Anything in it that no longer matches the owner's file word for word still fails.
  for (const [n, f] of Object.entries(board.lib || {})) { const t = existsSync(resolve(B, f)) ? readFileSync(resolve(B, f), "utf8") : "", gen = OWNED.some((o) => o.generated && o.generated.test(t.split("\n")[0]))
    const cp = copiesIn(t).filter((x) => !(gen && x.verbatim))
    say(!cp.length, `lib ${n}: ${cp.length ? cp.map((x) => `copies ${x.skill}'s ${x.name}() (${x.share}% of it)`).join(", ") + `: include the piece instead (${cp[0].use}); delete the copy` : "copies no skill's piece"}`) }
  const full = genAll()
  for (const n of [...Object.values(full.parts), full.combined]) say(builtHash(n.id) === n.hash, `${n.id}: built pages are what a full build makes now (hash ${n.hash})${builtHash(n.id) === n.hash ? "" : `, out/ has ${builtHash(n.id) || "nothing"}: run build`}`)
  // The Claude desktop app's artifact viewer blocks data: module imports (confirmed 2026-12-14: Chrome ran them, the app
  // left the frame blank). Every built page, frames and children included, must load modules some other way.
  const DATA_MOD = /\bimport\b[^;"'`]*?\bfrom\s*["'`]data:|\bimport\s*\(\s*["'`]data:|<script\b[^>]*\bsrc\s*=\s*["']?data:[^>]*>/i
  const walkHtml = (d) => existsSync(d) ? readdirSync(d, { withFileTypes: true }).flatMap((x) => x.isDirectory() ? walkHtml(join(d, x.name)) : /\.html?$/.test(x.name) ? [join(d, x.name)] : []) : []
  const dataMods = [...board.components.map((e) => e.id), "combined"].flatMap((id) => walkHtml(join(OUT, id))).filter((f) => DATA_MOD.test(readFileSync(f, "utf8"))).map((f) => relative(OUT, f))
  say(!dataMods.length, dataMods.length ? `built pages import a module from a data: URL, which the Claude app blocks (the frame stays blank): ${dataMods.slice(0, 5).join(", ")}${dataMods.length > 5 ? ` and ${dataMods.length - 5} more` : ""}; use a board lib or inline module code` : "no built page imports a module from a data: URL")
  const comb = join(OUT, "combined", "publish.json"); say(existsSync(comb), "combined: built")
  if (existsSync(comb)) { say((readJSON(comb).stamp || null) === stampOf(), "combined: built from the current context")
    const was = readJSON(comb).template || "none"; say(was === TPL_C, `combined: built with template ${TPL_C}${was === TPL_C ? "" : ` — has ${was}: rebuild (pb.mjs build)`}`) }
  for (const o of merged.overrides) console.log(`note brand sets ${o}, which tokens.json also sets; the brand value is used`)
  for (const w of copiedChildren()) console.log(`warn ${w}`)
  for (const o of offGrid(tokens)) console.log(`warn tokens.json space token ${o} is off the ${gridOf(tokens).steps} grid, so Adjust never snaps to it`)
  if (!Object.keys(flatTokens(tokens)).length) console.log(`warn tokens.json sets nothing, so every component hardcodes space, radius and motion: pb.mjs tokens <board> --seed`)
  if (existsSync(comb)) for (const e of board.components) { const c = loadComp(e.id), r = c.rounds[c.rounds.length - 1]; for (const v of r.variants) { const a = join(OUT, e.id, vPath(e.id, r.n, v.label)), b = join(OUT, "combined", vPath(e.id, r.n, v.label)); say(existsSync(b) && existsSync(a) && readFileSync(a, "utf8") === readFileSync(b, "utf8"), `combined: ${e.id} ${v.label} is the component's file`) } }
  console.log(bad ? `${bad} check(s) failed, ${good} passed` : `all ${good} checks pass`); process.exit(bad ? 1 : 0)
} else if (cmd === "apply") {
  const id = rest[0], f = rest[1]; if (!id || !f) die("apply <board> <id> <changes.json>")
  const entry = board.components.find((e) => e.id === id); if (!entry) die(`no component ${id}`)
  const c = loadComp(id), round = c.rounds[c.rounds.length - 1], sent = readJSON(f), ps = paramsOf(c), me = entry.owner?.name || null
  const set = sent.changes ? sent : sent.tune || sent // a send doc, a tune doc or a bare {changes}
  if (set.component && set.component !== id) die(`these changes are for ${set.component}, not ${id}`)
  const now = baseOf(c, round); if (set.base && set.base !== now && !has("--force")) die(`these changes were made on base ${set.base}; the sources are now ${now}. Re-tune, or pass --force`)
  const ch = clean(set.changes, ps)
  { const by = Object.fromEntries(ps.map((p) => [p.key, p])); for (const [k, v] of Object.entries(set.changes || {})) if (by[k] && typeOf(by[k]) === "color" && !(typeof v === "string" && HEX.test(v))) console.log(`${id}: refused ${k} = ${JSON.stringify(v)}: a color is #rrggbb`) }
  // readiness rides in the same component.json write as the slider values, so neither overwrites the other
  if (sent.readiness) { c.readiness = readyFrom(c.readiness, sent); if (!c.readiness) delete c.readiness }
  if (!Object.keys(ch).length) { if (sent.readiness && !has("--dry-run")) { writeJSON(join(compDir(id), "component.json"), c); console.log(`${id}: ${readinessOf(id).label}`); const nodes = (({ parts, combined }) => [...Object.values(parts), combined])(genAll()); for (const n of nodes) if (writeNode(n)) console.log(`${n.id}: rebuilt, hash ${n.hash}`) } else console.log("nothing to apply"); process.exit(0) }
  const vals = Object.fromEntries(ps.map((p) => [p.key, p.key in ch ? ch[p.key] : p.value]))
  const writes = [], proposals = {}, touched = new Set(), textOf = {}
  for (const p of ps) {
    if (!(p.key in ch)) continue
    const from = p.value, to = ch[p.key], unit = p.unit ? " " + p.unit : ""
    const theirs = p.fromContext ? context.find((x) => x.tag === atRef(p.at).alias)?.owner || atRef(p.at).alias : p.owner && p.owner !== me ? p.owner : null
    if (theirs) { (proposals[theirs] ||= []).push({ component: id, key: p.key, at: p.at || null, from, to, base: now, made: new Date().toISOString() }); console.log(`${p.key}: ${from} -> ${to}${unit}: ${theirs}'s value, sent to proposals/${slugOf(theirs)}.json, not applied`); continue }
    if (p.at) { const r = atRef(p.at); writes.push(() => { setPath(r.data, r.path, to); textOf[r.file] = patchJSONText(textOf[r.file] ?? readFileSync(r.file, "utf8"), parsePath(r.path), to) }); touched.add(r.file) }
    else if (p.shared) { const sp = sharedParams.find((x) => x.key === p.key), idx = sharedParams.indexOf(sp), pre = Array.isArray(sharedDoc) ? [] : ["params"]; writes.push(() => { sp.value = to; let t = patchJSONText(textOf[sharedFile] ?? readFileSync(sharedFile, "utf8"), [...pre, String(idx), "value"], to); if (typeof to === "number") { if (to < sp.min) t = patchJSONText(t, [...pre, String(idx), "min"], (sp.min = to)); if (to > sp.max) t = patchJSONText(t, [...pre, String(idx), "max"], (sp.max = to)) } textOf[sharedFile] = t }); touched.add(sharedFile) }
    else { const cp = c.params.find((x) => x.key === p.key); writes.push(() => { cp.value = to; if (typeof to === "number") { if (to < cp.min) cp.min = to; if (to > cp.max) cp.max = to } }) }
    console.log(`${p.key}: ${from} -> ${to}${unit}${p.shared ? ` (shared: also ${(p.applies || []).filter((x) => x !== id).join(", ") || "no other component"})` : ""}`)
  }
  for (const r of evalRules(c.rules, vals).filter((r) => r.bad)) console.log(`rule ${r.id} breaks at these values: ${r.why}`)
  if (has("--dry-run")) process.exit(0)
  writes.forEach((w) => w())
  for (const file of touched) writeFileSync(file, textOf[file])
  for (const [who, list] of Object.entries(proposals)) { const pf = join(B, "proposals", `${slugOf(who)}.json`); mkdirSync(dirname(pf), { recursive: true }); const cur = existsSync(pf) ? readJSON(pf) : { owner: who, proposals: [] }; cur.proposals.push(...list); writeJSON(pf, cur) }
  ;(c.applied ||= []).push({ at: new Date().toISOString(), round: round.n, from: set.base || null, changes: ch, ...(Object.keys(proposals).length ? { proposed: Object.keys(proposals) } : {}) })
  writeJSON(join(compDir(id), "component.json"), c)
  if (sent.readiness) console.log(`${id}: ${readinessOf(id).label}`)
  const nodes = has("--only") ? [genComponent(entry)] : (({ parts, combined }) => [...Object.values(parts), combined])(genAll())
  for (const n of nodes) if (writeNode(n)) console.log(`${n.id}: rebuilt, hash ${n.hash}`)
  if (has("--only")) console.log("built this component only; the orchestrator's build does the pages that embed it and the combined page")
  const todo = nodes.filter((n) => n.id !== "combined" && publishedHash(n.id) !== n.hash).map((n) => n.id)
  console.log(`applied. ${todo.length ? `To publish: ${todo.join(", ")}` : "Nothing to publish"}${Object.keys(proposals).length ? `. Tell ${Object.keys(proposals).join(", ")} about their proposals` : ""}.`)
} else if (cmd === "round") {
  const id = rest[0], c = loadComp(id), prev = c.rounds[c.rounds.length - 1]
  const vars = rest.slice(1).filter((a) => /^[A-Z]=/.test(a)).map((a) => { const [label, file] = [a[0], a.slice(2)]; return { label, file } })
  if (!vars.length) die("round <board> <id> --brief \"…\" A=<file> …")
  const n = (prev?.n || 0) + 1, dir = join(compDir(id), `r${n}`); mkdirSync(dir, { recursive: true })
  for (const v of vars) { const to = join(dir, `${v.label}.html`); if (resolve(v.file) !== to) copyFileSync(resolve(v.file), to); v.file = relative(compDir(id), to) }
  const rec = flag("--recommend"); for (const v of vars) if (v.label === rec) { v.recommended = true; v.why = flag("--why", "") }
  if (prev && prev.status !== "closed") prev.status = "closed"
  c.rounds.push({ n, brief: flag("--brief", ""), status: "open", variants: vars })
  writeJSON(join(compDir(id), "component.json"), c); console.log(`${id}: round ${n} with ${vars.map((v) => v.label).join(", ")}`)
} else if (cmd === "set") {
  const id = rest[0], slug = flag("--slug"), url = flag("--url")
  const target = id === "combined" ? (board.combined ||= {}) : board.components.find((e) => e.id === id); if (!target) die(`no component ${id}`)
  if (!slug && !url && !has("--published")) die("set <board> <id> --slug <slug> --url <url> | --published [--hash <h>] [--version <v>]")
  // --published --hash <h> [--version <v>]: the hash from the publish.json that was sent, and the version publish_files
  // returned. A build since then changed out/, so a hash that differs is recorded as sent and the page is listed to publish.
  if (has("--published")) {
    const built = builtHash(id); if (!built) die(`${id} isn't built`)
    const h = flag("--hash") || built, v = flag("--version") || null
    withLock(join(OUT, id), () => writeJSON(pubFile(id), { hash: h, ...(v ? { version: v } : {}), at: new Date().toISOString() }))
    console.log(`${id}: published ${h}${v ? `, version ${v}` : ""}${h !== built ? `; out/ has changed since (now ${built}): publish again` : ""}`)
  }
  if (id === "combined" && (slug || url)) console.log("note: the combined page is a local build and isn't published; each component's page is its board. Recorded anyway, so an old board keeps working")
  if (slug || url) withLock(join(B, "board.json"), () => { // locked and re-read, so two pages set at once keep both slugs
    const fresh = readJSON(join(B, "board.json")), t = id === "combined" ? (fresh.combined ||= {}) : fresh.components.find((e) => e.id === id)
    if (slug) t.slug = slug; if (url) t.url = url; writeJSON(join(B, "board.json"), fresh); console.log(`${id}: ${t.slug || "-"} ${t.url || ""}`)
  })
} else if (cmd === "upgrade") {
  // Moving a board onto the tray: one line per item, rebuild only | auto-fixable (what --write changes) | needs the owner
  // (what exactly). --write edits component.json and board.json only, never a variant's HTML; then the owner builds.
  const write = has("--write"), lines = [], counts = { "rebuild only": 0, "auto-fixable": 0, "needs the owner": 0 }
  const FIXED_BOTTOM = /position\s*:\s*fixed[^}]*\bbottom\s*:|\bbottom\s*:[^}]*position\s*:\s*fixed/i, OWN_SEND = /<button\b[^>]*>\s*(?:<[^>]+>\s*)*Send\b/i
  { const cb = board.combined; if (cb && typeof cb === "object" && (cb.slug || cb.url) && cb.publish !== false) {
    lines.push(`board.json: auto-fixable — combined page recorded as published (${cb.slug || cb.url}); --write sets combined {publish: false} and keeps the old slug under archive`)
    if (write) withLock(join(B, "board.json"), () => { const fresh = readJSON(join(B, "board.json")), o = fresh.combined || {}
      const { slug, url, publish, archive, ...keep } = o; fresh.combined = { ...keep, publish: false, archive: { ...(archive || {}), ...(slug ? { slug } : {}), ...(url ? { url } : {}) } }; writeJSON(join(B, "board.json"), fresh) }) } }
  for (const e of board.components) {
    const f = join(compDir(e.id), "component.json"), raw = readJSON(f), fix = [], owner = []
    if (raw.tray !== undefined && !(raw.tray === "auto" || (Array.isArray(raw.tray) && raw.tray.length && raw.tray.every((t) => TRAY_TOOLS.includes(t))))) {
      const keep = Array.isArray(raw.tray) ? [...new Set(raw.tray.filter((t) => TRAY_TOOLS.includes(t)))] : []
      fix.push(`tray ${JSON.stringify(raw.tray)} -> ${keep.length ? JSON.stringify(keep) : '"auto"'}`); if (write) raw.tray = keep.length ? keep : "auto" }
    let oldRecs = 0
    for (const r of raw.rounds || []) for (const v of r.variants || []) for (const t of v.tweaks || []) if (t && t.sel && !Array.isArray(t.targets)) { oldRecs++; if (write) { t.targets = [t.sel]; delete t.sel } }
    if (oldRecs) fix.push(`${oldRecs} tweak record(s) in the old {sel} form -> {targets: [sel]}`)
    if (!LEVELS.includes(raw.level)) owner.push(`no level: pb.mjs level <board> ${e.id} <${LEVELS.join("|")}>, and say what it's made of`)
    const r = (raw.rounds || [])[raw.rounds.length - 1]
    if (r) {
      const { params } = scanParams(loadComp(e.id))
      for (const v of r.variants) { const src = ownText(e.id, fillIncludes(e.id, readFileSync(join(compDir(e.id), v.file), "utf8")))
        const hand = handControls(src); if (hand.length) owner.push(`${v.label}: ${hand.length} hand-made input(s) the Inputs tool can't show${params.length ? `; declare ${params.map((p) => p.key).join(", ")} in component.json (pb.mjs params <board> ${e.id} --write), then read them with var(--p-…)` : "; give each an id and run pb.mjs params"}`)
        if (OWN_SEND.test(src)) owner.push(`${v.label}: has its own Send button; the dock's Send replaces it`)
        if (FIXED_BOTTOM.test(src)) owner.push(`${v.label}: has a fixed bottom bar, which the dock covers in focus; make it part of the page flow or mark it data-proto-only`) }
    }
    if (write && fix.length) writeJSON(f, raw)
    const cls = owner.length ? "needs the owner" : fix.length ? "auto-fixable" : "rebuild only"; counts[cls]++
    const pj = join(OUT, e.id, "publish.json"), was = existsSync(pj) ? readJSON(pj).template || pageTpl(join(OUT, e.id)) || "none" : null
    const tpl = was && was !== TPL_V ? ` (template ${was} → ${TPL_V})` : ""
    lines.push(`${e.id}: ${cls}${tpl}${owner.length ? " — " + owner.join("; ") : ""}${fix.length ? `${owner.length ? "; also" : " —"} ${write ? "fixed" : "--write sets"}: ${fix.join("; ")}` : ""}`)
  }
  console.log(lines.join("\n"))
  console.log(`${board.components.length} item(s): ${Object.entries(counts).map(([k, n]) => `${n} ${k}`).join(", ")}. ${write ? "Fixed what was safe; now build, then republish each page" : "--write fixes the auto-fixable ones; then build and republish each page"}`)
} else if (cmd === "params") {
  const id = rest[0], e = board.components.find((x) => x.id === id); if (!e) die(`no component ${id}`)
  const c = loadComp(id), { params, notes, parts } = scanParams(c)
  for (const n of notes) console.error(n)
  if (!has("--write")) { console.log(JSON.stringify(Object.keys(parts).length ? { params, parts } : params, null, 1)); process.exit(0) }
  if (!params.length) { console.log(`${id}: nothing to add`); process.exit(0) }
  const f = join(compDir(id), "component.json"), raw = readJSON(f); raw.params = [...(raw.params || []), ...params]; if (Object.keys(parts).length) raw.parts = { ...(raw.parts || {}), ...parts }; writeFileSync(f, JSON.stringify(raw, null, 1) + "\n")
  console.log(`${id}: added ${params.map((p) => p.key).join(", ")}. Now replace each hand-made input with var(--p-…) in CSS or window.PBValues in script (redraw on "pb:values"), then build`)
} else if (cmd === "inventory") {
  // The start step (reference/hierarchy.md): what already exists, so a new item embeds it instead of drawing it again
  console.log(`components on this board (level: id, made of):`)
  for (const e of board.components) { const c = loadComp(e.id); console.log(`  ${(c.level || "no level").padEnd(10)} ${e.id.padEnd(22)} ${madeOf(c).join(", ") || "-"}`) }
  const refs = brandRefs(); if (refs.size) console.log(`brand pieces: ${[...refs.keys()].join(" ")} (pb.mjs brand <board> for details)`)
  if (ctx.products) console.log(`products: ${listProducts(ctx.products).join(" ")} (@product:<id>; refs.mjs list)`)
  const rp = repoPieces()
  for (const b of rp.boards) console.log(`board ${b.title}: ${b.comps.map((c) => `${b.path}/${c.id}${c.level ? ` [${c.level}]` : ""}`).join(" ")}`)
  if (rp.products.size) console.log(`product-prototype products (PP.mount; reuses "product-prototype:<id>"): ${[...rp.products.keys()].join(" ")}`)
  const lv = skillLeaves(); if (lv.size) console.log(`product-prototype leaves, the bare container of a kind (reuses "product-prototype:<leaf>"): ${[...lv.keys()].join(" ")}`)
  for (const o of OWNED) console.log(`${o.skill} hooks: ${o.use}`)
  const uf = usesFile(); if (uf && existsSync(uf)) { const u = readJSON(uf); console.log(`used elsewhere (${relative(B, uf)}): ${Object.entries(u).slice(0, 40).map(([k, v]) => `${k} in ${(Array.isArray(v) ? v : Object.keys(v || {})).length}`).join(", ")}`) }
} else if (cmd === "level") {
  const [id, level] = rest; if (!board.components.some((e) => e.id === id)) die(`no component ${id}`); if (!LEVELS.includes(level)) die(`level is one of ${LEVELS.join(", ")}`)
  const f = join(compDir(id), "component.json"), c = readJSON(f); c.level = level
  const i = rest.indexOf("--reuses"); if (i >= 0) c.reuses = String(rest[i + 1] || "").split(",").map((x) => x.trim()).filter(Boolean)
  writeJSON(f, c); console.log(`${id}: level ${level}${c.reuses ? `, reuses ${c.reuses.join(", ") || "nothing"}` : ""}`)
} else if (cmd === "brand") {
  // the brand pieces a variant can name, one line each: read this instead of brand.json
  const refs = brandRefs(); if (!refs.size) die("this board has no brand context (board.json context tag \"brand\")")
  const x = context.find((y) => y.tag === "brand"); console.log(`brand ${x.commit || "(file)"} ${brandName()}: src="@name" or <pb-brand ref="@name" h="24">; var(@color:…) in CSS`)
  const by = {}; for (const [k, r] of refs) (by[r.kind] ||= []).push([k, r])
  const set = categoryIconSet()
  for (const [kind, list] of Object.entries(by)) { console.log(kind === "category icon" ? `${kind} (only <pb-brand ref="@name" h="24">; ${set.id ? `set in use: ${set.id}, from ${set.at}` : `no set in use: ${set.why}`}):` : `${kind}:`); for (const [k, r] of list) { const u = r.url ? r.url() : null; console.log(`  ${k.padEnd(26)} ${r.what}${r.url ? (u ? ` (${(u.length / 1024).toFixed(1)} KB)` : " (no file yet)") : ""}`) } }
} else if (cmd === "mark") {
  const [id, what] = rest; if (!board.components.some((e) => e.id === id)) die(`no component ${id}`)
  const f = join(compDir(id), "component.json"), raw = readJSON(f), r = { ...(raw.readiness || {}) }
  if (what === "blocked") { const why = flag("--reason"); if (!why || !why.trim()) die(`mark ${id} blocked needs --reason "…": what's in the way and who can clear it`); r.blocked = why.trim() }
  else if (what === "unblock") delete r.blocked
  else if (what === "ready" || what === "unready") { const from = flag("--from"); if (!from) die(`ready comes from the operator: pass --from <send.json>, the send whose readiness says so`); markReady(id, readJSON(from)); process.exit(0) }
  else die("mark <board> <id> blocked --reason \"…\" | unblock | ready --from <send.json> | unready --from <send.json>")
  raw.readiness = r; if (!Object.keys(r).length) delete raw.readiness; writeFileSync(f, JSON.stringify(raw, null, 1) + "\n")
  console.log(`${id}: ${readinessOf(id).label}${r.blocked ? ` (${r.blocked})` : ""}. Build, then publish what changed`)
} else if (cmd === "sends") {
  // <sends.json>: what db_query or db_list gave for that page's sends: [{id, version, data}], {docs: […]}, or one such object per line
  const id = rest[0], file = rest[1], me = flag("--as"), e = board.components.find((x) => x.id === id); if (!e || !file || !me) die("sends <board> <id> <sends.json> --as <your session's name> [--for <owner>]")
  const raw = readFileSync(resolve(file), "utf8"); let rows; try { const j = JSON.parse(raw); rows = Array.isArray(j) ? j : j.docs || j.documents || [j] } catch { rows = raw.split("\n").filter((l) => /^\{.*"id"/.test(l.trim())).map((l) => JSON.parse(l)) }
  for (const r of rows) { const s = r.data || r, v = sendFor(s, { me, owner: (e.owner || {}).name || "", pass: flag("--for") || "" }); console.log(`${r.id}  ${v.do}  ${v.why}${v.update ? `\n  update sends/${r.id}${r.version ? ` ifVersion ${r.version}` : ""}: ${JSON.stringify(v.update)}` : ""}${v.done ? `\n  when it's done, update sends/${r.id}: ${JSON.stringify({ ...v.done, doneAt: "<ISO>" })}` : ""}`) }
} else if (cmd === "mirror") {
  // A component page's send, copied onto the aggregated board (a board.html board whose item has the same id): its pick and
  // notes as picks/<id>-r<n>, each part as parts/…, all marked as sent with this send so that board doesn't send them again.
  // Prints {slug, ops} for one db_write; ops that touch an existing doc need its ifVersion, so read those first.
  const id = rest[0], file = rest[1]; if (!board.components.some((e) => e.id === id) || !file) die("mirror <board> <id> <send.json>")
  const agg = board.aggregate && board.aggregate.slug; if (!agg) die('board.json has no "aggregate": {"slug": …} (the board.html board this component belongs to)')
  const s = readJSON(resolve(file)); if (s.component !== id) die(`that send is for ${s.component}, not ${id}`)
  const n = s.round, vid = (l) => `${id}-r${n}-${l}`, slugOf = (t) => String(t || "part").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 32) || "part"
  const sendRef = s.id || flag("--send") || null, t = Date.parse(s.at) || Date.now()
  // On a board.html board every parts/ doc asks for a new thread, so only parts marked branch go there; other part notes join the pick's note.
  const plain = (s.parts || []).filter((p) => !p.branch), branched = (s.parts || []).filter((p) => p.branch)
  const note = Object.entries(s.notes || {}).map(([l, x]) => `${l}: ${x}`).concat(plain.map((p) => `${p.variant} › ${p.label}: ${p.note}`), s.note ? [s.note] : []).join("\n")
  const ops = s.pick || note ? [{ op: "merge", path: `picks/${id}-r${n}`, data: { item: id, round: n, ...(s.pick ? { variant: vid(s.pick) } : {}), ...(note ? { note } : {}), at: s.at, sentAt: s.at } }] : []   // no pick sent: leave the board's pick alone
  ;branched.forEach((p, k) => ops.push({ op: "set", path: `parts/${vid(p.variant)}-${slugOf(p.label)}-${(t + k).toString(36)}`, data: { item: id, round: n, variant: vid(p.variant), part: p.part || "", label: p.label, path: p.path, text: p.text || "", note: p.note, status: "open", at: s.at, send: sendRef } }))
  console.log(JSON.stringify({ slug: agg, ops }, null, 1))
} else if (cmd === "status") {
  for (const [label, url] of [...(board.context || []).map((x) => [`context ${x.tag}`, x.url]), ...(board.aggregate?.slug ? [["aggregate", board.aggregate.slug]] : [])]) if (url) console.log(`link ${label}: ${url}`)
  for (const x of context) console.log(`context ${x.tag}: ${x.commit ? "commit " + x.commit + ", " : ""}content ${x.hash}${x.owner ? ", owner " + x.owner : ""}`)
  for (const id of [...ids(), "combined"]) { const f = join(OUT, id, "publish.json"); if (existsSync(f) && (readJSON(f).stamp || null) !== stampOf()) console.log(`${id}: stale, built from ${readJSON(f).stamp || "no context"}: ${id === "combined" ? "rebuild (local only)" : "rebuild and republish"}`) }
  for (const e of board.components) { const c = loadComp(e.id), r = c.rounds[c.rounds.length - 1]; console.log(`${e.id}: round ${r.n} (${r.status || "open"}), ${r.variants.length} variant(s), base ${baseOf(c, r)}, ${e.slug ? "published" : "not published"}, owner ${e.owner?.name || "-"}`) }
} else if (cmd === "brief") {
  // What one node's sub-conductor needs, and nothing else: its own files, values and rules, plus each input as a name,
  // a value or a hash and an owner. It never needs another component's files, board.json or out/.
  const id = rest[0], entry = board.components.find((e) => e.id === id); if (!entry) die(`no component ${id}`)
  const c = loadComp(id), round = c.rounds[c.rounds.length - 1], built = genComponent(entry)
  const srcs = round.variants.map((v) => fillIncludes(id, readFileSync(join(compDir(id), v.file), "utf8"))).join("\n")
  const incs = [...new Set(round.variants.flatMap((v) => [...readFileSync(join(compDir(id), v.file), "utf8").matchAll(INCLUDE)].map((m) => (m[1].startsWith("@") ? `${m[1]} (read-only, from context)` : relative(B, includePath(id, m[1]))))))]
  const flatTok = {}; (function walk(o, pre) { for (const [k, v] of Object.entries(o || {})) { if (k === "light" || k === "dark") continue; if (v && typeof v === "object") walk(v, `${pre}${k}-`); else flatTok[`--t-${pre}${k}`] = String(v) } })(TOK, "")
  for (const [k, v] of Object.entries(TOK.color?.light || {})) flatTok[`--t-color-${k}`] = `${v} / dark ${TOK.color?.dark?.[k] ?? v}`
  const usedTok = usedTokens(c, srcs)
  const usedCtx = [...new Set([...srcs.matchAll(CTX_TEXT)].map((m) => m[1]))]
  const out = {
    node: id, title: c.title, owner: entry.owner || null, orchestrator: board.orchestrator || null, hash: built.hash, base: built.base,
    round: { n: round.n, brief: round.brief || "", status: round.status || "open", variants: round.variants.map((v) => ({ label: v.label, file: relative(B, join(compDir(id), v.file)), bytes: statSync(join(compDir(id), v.file)).size, recommended: !!v.recommended, why: v.why || "" })) },
    edit: [relative(B, join(compDir(id), "component.json")), ...round.variants.map((v) => relative(B, join(compDir(id), v.file))), ...incs.filter((f) => !f.startsWith("shared/"))],
    params: paramsOf(c).map((p) => ({ key: p.key, label: p.label, type: typeOf(p), value: p.value, ...(typeOf(p) === "range" ? { min: p.min, max: p.max, hard: p.hard || null, unit: p.unit || "" } : {}), ...(p.options ? { options: p.options.map((o) => o.value) } : {}), css: p.css || null, part: p.part || null, at: p.at || null, owner: p.owner || null })),
    rules: (c.rules || []).map((r) => ({ id: r.id, if: r.if, why: r.why })), binds: c.binds || {},
    inputs: {
      tokens: Object.fromEntries(usedTok.map((t) => [t, flatTok[t] ?? "(not set)"])),
      uses: usesOf(c, round).map((ref) => { const t = useTarget(ref), e = board.components.find((x) => x.id === t.cid); return { ref, child: t.cid, variant: `r${t.round}-${t.v.label}`, chosen: t.how, hash: genComponent(e).hash, owner: e.owner?.name || null } }),
      shared: incs.filter((f) => f.startsWith("shared/")),
      lib: [...(c.lib || []), ...(c.check ? [c.check] : [])].map((n) => ({ name: n, file: board.lib[n], hash: sha(libText(n)).slice(0, 12) })),
      reads: (c.reads || []).map((r) => { const ref = atRef(r), v = ref && !ref.missing ? getPath(ref.data, ref.path) : undefined; return `${r} -> window.PBContext (${v === undefined ? "missing" : JSON.stringify(v).length + " B"})` }),
      context: context.map((x) => ({ tag: x.tag, owner: x.owner, hash: x.hash, reads: usedCtx.filter((u) => u.startsWith(x.tag + ".")).map((u) => `${u} = ${JSON.stringify(u.split(".").reduce((o, k) => (o == null ? o : o[k]), ctx))}`) })),
    },
    // Components this one could embed instead of rebuilding: every other component with a pick or a settled round,
    // except those that already embed this one (that would loop).
    reuse: board.components.filter((e) => e.id !== id).map((e) => ({ e, c: loadComp(e.id) })).filter(({ c: x }) => !usesOf(x, x.rounds[x.rounds.length - 1]).some((r) => r.split("@")[0] === id))
      .filter(({ c: x }) => x.rounds.some((r) => r.picked) || x.rounds[x.rounds.length - 1].status === "settled")
      .map(({ e, c: x }) => { const t = useTarget(e.id); return { ref: e.id, title: x.title, variant: `r${t.round}-${t.v.label}`, chosen: t.how, owner: e.owner?.name || null, embed: `<pb-use ref="${e.id}" inline></pb-use>` } }),
    summary: existsSync(join(compDir(id), "summary.md")) ? (() => { const t = readFileSync(join(compDir(id), "summary.md"), "utf8").trim(); return t.length > 1024 ? t + `\n(summary.md is ${t.length} B: fold old lines together to stay under 1 KB)` : t })() : "(no summary.md yet: after this send, add at most three lines)",
    history: c.rounds.slice(0, -1).slice(-3).map((r) => ({ n: r.n, brief: r.brief || "", picked: r.picked || null, note: r.note || "" })),
    commands: [`node pb.mjs round <board> ${id} --brief "…" A=<file> …`, `node pb.mjs apply <board> ${id} <send.json>`, `node pb.mjs build <board>`, `publish out/${id}/publish.json, then node pb.mjs set <board> ${id} --published`],
    owners: "Change only the files under edit. A token or context value belongs to its owner: send them a proposal.",
  }
  console.log(JSON.stringify(out, null, 1))
} else if (cmd === "stale") {
  // Every page whose served bytes aren't what a build makes now: after a brand or token change, a child's new pick,
  // or a build nobody published. The orchestrator republishes each one it names.
  const { parts } = genAll(); let n = 0
  for (const node of Object.values(parts)) {   // combined is a local build: never published, so never stale
    const built = builtHash(node.id), pub = publishedHash(node.id), f = join(OUT, node.id, "publish.json"), was = existsSync(f) ? readJSON(f).stamp || null : null
    const why = built !== node.hash ? `rebuild and republish${was !== stampOf() ? ` (built from ${was || "no context"}, now ${stampOf() || "none"})` : ""}` : pub !== node.hash ? "republish (built, not published)" : null
    if (why) { n++; console.log(`${node.id}: ${why}`) }
  }
  console.log(n ? `${n} page(s): build, publish each out/<id>/publish.json, then set <id> --published` : "every page is current")
} else if (cmd === "tokens") {
  // Starter tokens for a new board, so components read space, radius, control height and motion from one place.
  const f = join(B, board.tokens || "tokens.json")
  if (!has("--seed")) { console.log(JSON.stringify(flatTokens(TOK), null, 1)); process.exit(0) }
  if (Object.keys(flatTokens(tokens)).length && !has("--force")) die(`${relative(B, f)} already sets tokens; --seed only fills an empty one`)
  const seed = readJSON(join(TPL, "tokens.seed.json")); writeJSON(f, { ...seed, ...(tokens.color ? { color: tokens.color } : {}) })
  console.log(`wrote ${relative(B, f)}: ${Object.keys(flatTokens(seed)).join(" ")}`)
} else die(`unknown command ${cmd}`)
