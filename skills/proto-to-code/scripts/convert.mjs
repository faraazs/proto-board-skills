#!/usr/bin/env node
// proto-to-code: turn one built prototype variant (self-contained HTML) into a code skeleton.
// Usage: node convert.mjs <variant.html> --out <dir> [--site <site dir>] [--name Name] [--split a,b]
//        [--adapter next-app-router]
// Reads the variant and (read-only) the site's tokens.css, content/copy.json and content/brand.gen.json.
// Writes only inside --out. No network. Node 20+, no dependencies.
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync } from "node:fs";
import { dirname, join, resolve, basename, relative, extname } from "node:path";
import { createHash } from "node:crypto";

// ---------- arguments ----------
const argv = process.argv.slice(2);
const opt = { split: [] };
const pos = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === "--out") opt.out = argv[++i];
  else if (a === "--site") opt.site = argv[++i];
  else if (a === "--name") opt.name = argv[++i];
  else if (a === "--split") opt.split = argv[++i].split(",").map((s) => s.trim()).filter(Boolean);
  else if (a === "--adapter") opt.adapter = argv[++i];
  else if (a === "--whole") opt.whole = true;
  else if (a === "--board") opt.board = argv[++i];
  else if (a === "--only") opt.only = argv[++i].split(",").map((s) => s.trim()).filter(Boolean);
  else if (a === "--board-ctx") opt.ctx = argv[++i]; // internal: one board component, written by board mode
  else if (a === "-h" || a === "--help") usage(0);
  else pos.push(a);
}
function usage(code) {
  console.log("usage: node convert.mjs <variant.html> --out <dir> [--site <site>] [--name Name] [--split part,part] [--whole]");
  console.log("       node convert.mjs --board <board dir> --out <dir> [--only id,id] [--site <site>]");
  process.exit(code);
}
if (opt.board) { if (!opt.out) usage(2); await boardMode(); process.exit(0); }
if (pos.length !== 1 || !opt.out) usage(2);
if ((opt.adapter || "next-app-router") !== "next-app-router") {
  console.error(`convert: no adapter "${opt.adapter}" yet; only next-app-router`);
  process.exit(2);
}
const SRC = resolve(pos[0]);
const OUT = resolve(opt.out);
const SITE = opt.site ? resolve(opt.site) : null;
const html = readFileSync(SRC, "utf8");
// Board mode passes each component's context: where it goes, its board children and shared includes.
const CTX = opt.ctx ? JSON.parse(readFileSync(opt.ctx, "utf8")) : null;
const FROM = CTX?.from || basename(SRC);

// ---------- board mode: one code component per board component, embeds become imports ----------
// Reads the board's graph (board-graph.mjs), converts each chosen variant's BUILT file in its own run of this script
// with --board-ctx, and writes components/components.map.json. Shared includes become components/shared/<Name>/.
async function boardMode() {
  const G = await import("./board-graph.mjs");
  const { execFileSync } = await import("node:child_process");
  const OUTB = resolve(opt.out);
  const g = G.graphOf(opt.board);
  const sharedByKey = new Map([...g.sharedNodes.values()].map((s) => [s.key, s]));
  const only = opt.only || null;
  for (const id of only || []) if (!g.nodes.has(id) && !sharedByKey.has(id)) { console.error(`convert: --only ${id}: not a board component or shared include`); process.exit(2); }
  const ids = only ? only.filter((id) => g.nodes.has(id)) : [...g.nodes.keys()];
  const shared = only ? only.filter((k) => sharedByKey.has(k)).map((k) => sharedByKey.get(k)) : [...g.sharedNodes.values()];
  const missing = ids.filter((id) => !existsSync(g.nodes.get(id).built));
  if (missing.length) { console.error(`convert: no built variant for ${missing.map((id) => `${id} (${g.nodes.get(id).pick.variant})`).join(", ")}; run the proto-board build in a copy of the board first`); process.exit(2); }
  const work = join(OUTB, "_proto/board");
  mkdirSync(work, { recursive: true });
  const cssClassesOf = (t) => [...new Set([...(t.match(/<style\b[^>]*>[\s\S]*?<\/style>/gi) || []).join("\n").replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/\.(-?[_a-zA-Z][\w-]*)(?=[^{}]*\{)/g)].map((m) => m[1]))];
  const sharedCtx = (s) => ({ name: s.name, markup: G.hasMarkup(s.text || ""), classes: cssClassesOf(s.text || "") });
  const run = (src, name, ctx) => {
    const cf = join(work, `${name}.ctx.json`);
    writeFileSync(cf, JSON.stringify(ctx, null, 2));
    const args = [process.argv[1], src, "--out", OUTB, "--name", name, "--whole", "--board-ctx", cf, ...(opt.site ? ["--site", opt.site] : [])];
    const out = execFileSync(process.execPath, args, { encoding: "utf8" });
    return out.trim().split("\n")[0].replace(/^convert: /, "");
  };
  const lines = [];
  for (const s of shared) {
    if (s.text == null) { lines.push(`- ${s.key}: file missing, skipped`); continue; }
    const user = g.nodes.get(s.users[0]);
    const built = existsSync(user.built) ? readFileSync(user.built, "utf8") : "<html><head></head>";
    const head = built.slice(0, Math.max(0, built.search(/<body\b/i))) || "<!DOCTYPE html><html><head></head>";
    const file = join(work, `${s.name}.html`);
    writeFileSync(file, `${head}<body>${s.text}</body></html>\n`);
    const sc = sharedCtx(s);
    const r = run(file, s.name, { id: s.key, from: `${s.src} (sha ${s.hash})`, dir: `components/shared/${s.name}`, srcDir: g.B, styleOnly: !sc.markup, report: `_proto/convert/shared-${s.name}.md`, children: {}, shared: {} });
    lines.push(`- \`${s.key}\` -> \`components/shared/${s.name}/\` (${sc.markup ? "markup" : "styles and scripts only: a CSS Module"}; used in ${s.users.join(", ")}): ${r}`);
  }
  for (const id of ids) {
    const n = g.nodes.get(id);
    let html = readFileSync(n.built, "utf8");
    const notes = [];
    for (const src of n.shared) {
      const s = g.sharedNodes.get(src);
      if (s.text && html.includes(s.text)) html = html.split(s.text).join(`<pb-shared data-src="${src}"></pb-shared>`);
      else notes.push(`shared include ${src} was not found verbatim in the built file, so it stays inlined; map-check will flag it`);
    }
    const file = join(work, `${n.name}.html`);
    writeFileSync(file, html);
    const children = Object.fromEntries(n.uses.filter((u) => g.nodes.has(u.id)).map((u) => [u.id, { name: g.nodes.get(u.id).name, mode: u.mode, label: u.label, pick: g.nodes.get(u.id).pick.variant }]));
    for (const u of n.uses) if (!g.nodes.has(u.id)) notes.push(`pb-use ref="${u.ref}": no such board component`);
    const sh = Object.fromEntries(n.shared.map((src) => [src, sharedCtx(g.sharedNodes.get(src))]));
    const r = run(file, n.name, { id, from: `${id} ${n.pick.variant} (${n.pick.how})`, dir: `components/${n.name}`, srcDir: dirname(n.built), report: `_proto/convert/${n.name}.md`, children, shared: sh, notes });
    const made = [...n.uses.map((u) => `${u.id} (${u.mode})`), ...n.shared.map(G.sharedKey)];
    lines.push(`- \`${id}\` ${n.pick.variant} -> \`components/${n.name}/\`${made.length ? `; imports ${made.join(", ")}` : ""}: ${r}${notes.length ? `. ${notes.join("; ")}` : ""}`);
  }
  // the map: generated, never hand-edited; --only rewrites only the named entries
  const mapFile = join(OUTB, "components/components.map.json");
  const old = only && existsSync(mapFile) ? JSON.parse(readFileSync(mapFile, "utf8")) : null;
  const comps = old?.components || {};
  for (const id of [...ids, ...shared.map((s) => s.key)]) comps[id] = G.mapEntry(g, id);
  const sorted = Object.fromEntries(Object.keys(comps).sort().map((k) => [k, comps[k]]));
  const map = { _generated: "by proto-to-code convert.mjs --board; do not edit, regenerate. Checked by map-check.mjs.", board: g.board.title || g.B, components: sorted };
  mkdirSync(dirname(mapFile), { recursive: true });
  writeFileSync(mapFile, JSON.stringify(map, null, 2) + "\n");
  const md = [`# CONVERT (board mode): ${g.board.title || g.B}`, "", `Board: \`${g.B}\`. ${only ? `Only: ${only.join(", ")}.` : "Every component."} Map: \`components/components.map.json\`.`,
    "Each component's own report: `_proto/convert/<Name>.md`.", "", "## Converted", ...lines, ""].join("\n");
  writeFileSync(join(OUTB, only ? "_proto/convert/BOARD-only.md" : "CONVERT.md"), md);
  console.log(`convert --board: ${ids.length} component(s), ${shared.length} shared include(s) -> ${relative(process.cwd(), OUTB) || "."}; map: components/components.map.json`);
}

// ---------- small helpers ----------
const words = (s) => String(s).replace(/([a-z0-9])([A-Z])/g, "$1 $2").split(/[^A-Za-z0-9]+/).filter(Boolean);
const pascal = (s) => words(s).map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase()).join("") || "Part";
const camel = (s) => { const p = pascal(s); return p[0].toLowerCase() + p.slice(1); };
const kebab = (s) => words(s).map((w) => w.toLowerCase()).join("-");
const safeName = (s) => (/^[0-9]/.test(s) ? "P" + s : s);
const hash8 = (buf) => createHash("sha256").update(buf).digest("hex").slice(0, 8);
const outFiles = new Map(); // path -> content (string or Buffer)
const put = (rel, content) => outFiles.set(rel, content);

const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", mdash: "\u2014", ndash: "\u2013",
  hellip: "\u2026", rsquo: "\u2019", lsquo: "\u2018", ldquo: "\u201c", rdquo: "\u201d", middot: "\u00b7",
  times: "\u00d7", copy: "\u00a9", reg: "\u00ae", trade: "\u2122", deg: "\u00b0", bull: "\u2022", rarr: "\u2192",
  larr: "\u2190", thinsp: "\u2009", hairsp: "\u200a", minus: "\u2212", plusmn: "\u00b1", frac12: "\u00bd",
  check: "\u2713", nbhy: "\u2011", shy: "" };
const decode = (s) => s.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z][a-z0-9]*);/gi, (m, e) => {
  if (e[0] === "#") return String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
  return e in ENT ? ENT[e] : m;
});

// ---------- HTML parse (small, forgiving) ----------
const VOID = new Set("area base br col embed hr img input link meta param source track wbr".split(" "));
const RAW = new Set(["script", "style"]);
const BLOCK = new Set("address article aside blockquote div dl fieldset figure footer form h1 h2 h3 h4 h5 h6 header hr main nav ol p pre section table ul".split(" "));
function parse(src) {
  const root = { type: "root", name: "#root", children: [], attrs: [] };
  const stack = [root];
  const top = () => stack[stack.length - 1];
  const add = (n) => { n.parent = top(); top().children.push(n); };
  const closeTo = (name) => {
    for (let k = stack.length - 1; k > 0; k--) if (stack[k].name === name) { while (stack.length > k) stack.pop().end = i; return true; }
    return false;
  };
  let i = 0;
  while (i < src.length) {
    if (src.startsWith("<!--", i)) { const e = src.indexOf("-->", i + 4); i = e < 0 ? src.length : e + 3; continue; }
    if (src.startsWith("<!", i) || src.startsWith("<?", i)) { const e = src.indexOf(">", i); i = e < 0 ? src.length : e + 1; continue; }
    if (src[i] === "<" && src[i + 1] === "/") {
      const m = /^<\/([a-zA-Z][\w:.-]*)\s*>/.exec(src.slice(i, i + 120));
      if (m) { const nm = m[1].toLowerCase(); i += m[0].length; closeTo(nm); continue; }
    }
    if (src[i] === "<" && /[a-zA-Z]/.test(src[i + 1] || "")) {
      const start = i;
      const nm = /^<([a-zA-Z][\w:.-]*)/.exec(src.slice(i, i + 120));
      i += nm[0].length;
      const attrs = [];
      const re = /\s*(?:(\/?>)|([^\s"'>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?|(\/))/y;
      let selfClose = false;
      for (;;) {
        re.lastIndex = i;
        const m = re.exec(src);
        if (!m) { i = src.indexOf(">", i) + 1 || src.length; break; }
        i = re.lastIndex;
        if (m[1]) { selfClose = m[1] === "/>"; break; }
        if (m[6]) continue;
        const v = m[3] ?? m[4] ?? m[5];
        attrs.push([m[2], v === undefined ? null : decode(v)]);
      }
      const tag = nm[1];
      const name = tag.toLowerCase();
      const inSvg = top().svg || name === "svg";
      if (!inSvg) {
        if (top().name === "p" && (BLOCK.has(name))) closeTo("p");
        if ((name === "li" && top().name === "li") || (name === "option" && top().name === "option")) stack.pop();
      }
      const el = { type: "el", tag: inSvg ? tag : name, name, attrs, children: [], svg: inSvg, start };
      add(el);
      if (RAW.has(name) || (name === "textarea" && !inSvg)) {
        const e = src.toLowerCase().indexOf(`</${name}`, i);
        const body = src.slice(i, e < 0 ? src.length : e);
        el.children.push({ type: "text", text: name === "textarea" ? decode(body) : body, raw: true, parent: el });
        i = e < 0 ? src.length : src.indexOf(">", e) + 1;
        el.end = i;
      } else if (!(VOID.has(name) && !inSvg) && !selfClose) stack.push(el);
      else el.end = i;
      continue;
    }
    const e = src.indexOf("<", i + 1);
    const t = src.slice(i, e < 0 ? src.length : e);
    add({ type: "text", text: decode(t) });
    i = e < 0 ? src.length : e;
  }
  while (stack.length > 1) stack.pop().end = src.length;
  return root;
}
const attr = (n, k) => { const a = n.attrs?.find((x) => x[0].toLowerCase() === k); return a ? (a[1] ?? "") : undefined; };
const has = (n, k) => attr(n, k) !== undefined;
const setAttr = (n, k, v) => { const a = n.attrs.find((x) => x[0].toLowerCase() === k); if (a) a[1] = v; else n.attrs.push([k, v]); };
const delAttr = (n, k) => { n.attrs = n.attrs.filter((x) => x[0].toLowerCase() !== k); };
const classes = (n) => (attr(n, "class") || "").split(/\s+/).filter(Boolean);
const els = (n) => n.children.filter((c) => c.type === "el");
function* walk(n) { for (const c of n.children || []) { yield c; if (c.type === "el") yield* walk(c); } }
const remove = (n) => { const p = n.parent; p.children = p.children.filter((c) => c !== n); n.parent = null; };
const sizeOf = (n) => (n.end ?? n.start) - (n.start ?? 0);

// ---------- report state ----------
const R = {
  stripped: [], scripts: [], todo: { state: [], data: [], client: [], forms: [], a11y: [], css: [], assets: [], links: [], split: [], routing: [], contract: [] },
  tokensUsed: new Set(), missingTokens: [], hexMapped: 0, fallbacksDropped: 0,
  bytes: { markupKept: 0, markupDropped: 0, cssKept: 0, cssLeft: 0, cssByDesign: 0, scriptLeft: 0, dataKept: 0 },
  copyCount: 0, literalCount: 0,
};
const todo = (k, s) => { if (!R.todo[k].includes(s)) R.todo[k].push(s); };

// ---------- target site (read-only) ----------
const tokenNames = new Set();
const hexToToken = new Map();
if (SITE && existsSync(join(SITE, "styles/tokens.css"))) {
  const css = readFileSync(join(SITE, "styles/tokens.css"), "utf8");
  const light = css.split(/:root\[data-theme/)[0];
  for (const m of css.matchAll(/(--t-[a-z0-9-]+)\s*:/g)) tokenNames.add(m[1]);
  for (const m of light.matchAll(/(--t-color-[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{3,8})\s*;/g)) {
    const hx = normHex(m[2]);
    if (!hexToToken.has(hx)) hexToToken.set(hx, m[1]);
  }
}
function normHex(h) {
  h = h.toLowerCase();
  if (h.length === 4) h = "#" + [...h.slice(1)].map((c) => c + c).join("");
  if (h.length === 9 && h.endsWith("ff")) h = h.slice(0, 7);
  return h;
}
let brandText = {};
if (SITE && existsSync(join(SITE, "content/brand.gen.json"))) brandText = JSON.parse(readFileSync(join(SITE, "content/brand.gen.json"), "utf8"));
const copyPath = existsSync(join(OUT, "content/copy.json")) ? join(OUT, "content/copy.json")
  : SITE && existsSync(join(SITE, "content/copy.json")) ? join(SITE, "content/copy.json") : null;
const copyJson = copyPath ? JSON.parse(readFileSync(copyPath, "utf8")) : {};
const siteCopy = SITE && existsSync(join(SITE, "content/copy.json")) ? JSON.parse(readFileSync(join(SITE, "content/copy.json"), "utf8")) : {};

// ---------- 1. find the body and strip prototype-only parts ----------
const doc = parse(html);
const htmlEl = els(doc).find((n) => n.name === "html") || doc;
const head = els(htmlEl).find((n) => n.name === "head");
const body = els(htmlEl).find((n) => n.name === "body") || htmlEl;
if (head) {
  const pb = [...walk(head)].filter((n) => n.type === "el" && (n.name === "script" || (n.name === "style" && has(n, "data-pb")))).length;
  if (pb) R.stripped.push(`proto-board runtime in <head> (${pb} style/script blocks: token copies, theme and param listeners)`);
}
const cssText = [];
// a hand-written page keeps its own CSS in <head>; proto-board's build marks its runtime styles data-pb
if (head) for (const n of [...walk(head)]) if (n.type === "el" && n.name === "style" && !has(n, "data-pb")) cssText.push(n.children[0]?.text || "");
const fixtures = [];
const protoName = opt.name || pascal(basename(dirname(SRC)) === "v" ? basename(SRC, ".html") : basename(dirname(SRC)));
const baseName = safeName(pascal(protoName));
let scriptN = 0;
const protoOnlyClasses = new Set();
// Board mode: an embedded board component (the inline wrapper div[data-pb-use], or a framed iframe.pb-use) becomes a
// placeholder that renders as <ChildName />. Its markup, CSS and scripts belong to the child's own conversion.
const childEls = new Set();
if (CTX) for (const n of [...walk(body)]) {
  if (n.type !== "el" || !n.parent || [...childEls].some((x) => isIn(n, x))) continue;
  const id = attr(n, "data-pb-use") ?? (n.name === "iframe" && classes(n).includes("pb-use") ? (/use\/([^/]+?)--r\d+-/.exec(attr(n, "src") || "") || [])[1] : undefined);
  if (!id) continue;
  const ph = { type: "el", tag: "pb-child", name: "pb-child", attrs: [["data-ref", id]], children: [], parent: n.parent, start: n.start, end: n.end };
  n.parent.children[n.parent.children.indexOf(n)] = ph;
  childEls.add(n);
  if (!CTX.children[id]) todo("split", `${describe(n)} embeds board component "${id}", which the board graph does not list for this variant; rebuild the board and convert again`);
}
function isIn(n, a) { let p = n.parent; while (p) { if (p === a) return true; p = p.parent; } return false; }
for (const n of [...walk(body)]) {
  if (n.type !== "el" || !n.parent) continue;
  if (n.name === "pb-child" || n.name === "pb-shared") continue;
  const label = describe(n);
  if (n.name === "style") {
    if (!has(n, "data-pb")) cssText.push(n.children[0]?.text || "");
    remove(n);
  } else if (n.name === "script") {
    const type = (attr(n, "type") || "").toLowerCase();
    const text = n.children[0]?.text || "";
    if (type.includes("json") && has(n, "data-proto-data")) {
      try { fixtures.push(JSON.parse(text)); R.bytes.dataKept += text.length; } catch (e) { todo("data", `data-proto-data block is not valid JSON (${e.message}); fix it in the prototype`); }
    } else if (type.includes("json")) {
      R.stripped.push(`JSON script without data-proto-data (${text.length} B); not used`);
      todo("contract", "fake data sits in a JSON script without data-proto-data; mark it so it becomes fixtures.ts");
    } else {
      scriptN++;
      const file = `_proto/scripts/${kebab(baseName)}-${scriptN}.js`; // board mode: one prefix per component
      put(file, text.trim() + "\n");
      R.scripts.push({ file, ...summariseScript(text) });
      R.bytes.scriptLeft += text.length;
    }
    remove(n);
  } else if (n.name === "link") {
    R.stripped.push(`<link rel="${attr(n, "rel")}"> ${shortUrl(attr(n, "href"))} (fonts come from lib/fonts.ts)`);
    remove(n);
  } else if (has(n, "data-proto-only") || n.name.startsWith("pb-") || (n.name === "iframe" && classes(n).includes("pb-use")) || classes(n).some((c) => c.startsWith("pb-"))) {
    R.stripped.push(`${label} (${has(n, "data-proto-only") ? "data-proto-only" : "proto-board control"}, ${sizeOf(n)} B)`);
    for (const x of [n, ...walk(n)]) if (x.type === "el") classes(x).forEach((k) => protoOnlyClasses.add(k));
    if (n.name.startsWith("pb-")) todo("contract", `${label} was not resolved; convert the BUILT variant (out/<id>/v/...), not the raw one`);
    R.bytes.markupDropped += sizeOf(n);
    remove(n);
  } else if (n.name === "noscript" || n.name === "template") {
    R.stripped.push(`${label} (${sizeOf(n)} B)`);
    R.bytes.markupDropped += sizeOf(n);
    remove(n);
  }
}
function describe(n) {
  const c = classes(n)[0];
  const p = attr(n, "data-part");
  return `<${n.tag}${p ? ` data-part="${p}"` : ""}${c ? ` class="${c}"` : ""}>`;
}
function shortUrl(u = "") { return u.length > 60 ? u.slice(0, 57) + "..." : u; }
function summariseScript(t) {
  const events = [...new Set([...t.matchAll(/addEventListener\(\s*(?:"|'|`)([\w:-]+)/g)].map((m) => m[1]))];
  const builds = /createElement|innerHTML|insertAdjacentHTML|\.append\(|appendChild/.test(t);
  const parts = [...new Set([...t.matchAll(/(?:dataset\.part\s*=\s*|data-part=\\?["'])["'`]?([\w-]+)/g)].map((m) => m[1]))];
  const animates = /\.animate\(|requestAnimationFrame|transition/.test(t);
  const storage = /localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(t);
  return { bytes: t.length, events, builds, parts, animates, storage };
}

// ---------- 2. CSS: parse, resolve local aliases, map hex to tokens ----------
function parseCss(src) {
  src = src.replace(/\/\*[\s\S]*?\*\//g, "");
  let i = 0;
  function block() {
    const out = [];
    let buf = "";
    while (i < src.length) {
      const ch = src[i];
      if (ch === '"' || ch === "'") { const q = ch; let j = i + 1; while (j < src.length && src[j] !== q) j += src[j] === "\\" ? 2 : 1; buf += src.slice(i, j + 1); i = j + 1; continue; }
      if (ch === "}") { i++; if (buf.trim()) out.push({ type: "stmt", text: buf.trim() }); return out; }
      if (ch === ";" && buf.trim().startsWith("@")) { i++; out.push({ type: "stmt", text: buf.trim() }); buf = ""; continue; }
      if (ch === "{") {
        i++;
        const prelude = buf.trim(); buf = "";
        if (/^@(media|supports|container|layer|scope|document)\b/i.test(prelude)) out.push({ type: "at", prelude, children: block() });
        else if (prelude.startsWith("@")) out.push({ type: "atraw", prelude, body: rawBlock() });
        else { const b = rawBlock(); out.push(b.includes("{") ? { type: "nested", sel: prelude, body: b } : { type: "rule", sel: prelude, body: b }); }
        continue;
      }
      buf += ch; i++;
    }
    if (buf.trim()) out.push({ type: "stmt", text: buf.trim() });
    return out;
  }
  function rawBlock() {
    let depth = 1, j = i;
    while (j < src.length && depth) { const c = src[j]; if (c === '"' || c === "'") { let k = j + 1; while (k < src.length && src[k] !== c) k += src[k] === "\\" ? 2 : 1; j = k + 1; continue; } if (c === "{") depth++; else if (c === "}") depth--; j++; }
    const b = src.slice(i, j - 1); i = j; return b;
  }
  return block();
}
function splitTop(s, sep) {
  const out = []; let depth = 0, buf = "", q = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { buf += c; if (c === "\\") { buf += s[++i] ?? ""; } else if (c === q) q = null; continue; }
    if (c === '"' || c === "'") { q = c; buf += c; continue; }
    if (c === "(" || c === "[") depth++; else if (c === ")" || c === "]") depth--;
    if (c === sep && depth === 0) { out.push(buf); buf = ""; } else buf += c;
  }
  if (buf.trim()) out.push(buf);
  return out.map((x) => x.trim()).filter(Boolean);
}
const decls = (body) => splitTop(body, ";").map((d) => { const k = d.indexOf(":"); return k < 0 ? null : [d.slice(0, k).trim(), d.slice(k + 1).trim()]; }).filter(Boolean);
const ROOTSEL = /^(:root|html|body|:where\(html\)|:where\(:root\)|\*)(?![\w-])/;
const isRootSel = (s) => { const t = s.replace(/:root/g, ":root").trim(); return ROOTSEL.test(t) && !/\.[_a-zA-Z]/.test(t.replace(/^[^ >+~]*/, "")); };
const isDarkCtx = (sel, ctx) => /data-theme\s*=\s*["']?dark/.test(sel) || ctx.some((p) => /prefers-color-scheme\s*:\s*dark/.test(p));

const sheet = parseCss(cssText.join("\n"));
// proto-board puts the variant's own :root variables in the head style too; read them for aliases only
const headCss = head ? [...walk(head)].filter((n) => n.type === "el" && n.name === "style").map((n) => n.children[0]?.text || "").join("\n") : "";
const aliases = new Map(); // light :root custom props from the variant's own CSS
const params = new Map(); // board mode: the component's board params (--p-*) and their values; they stay variables
const redefined = new Set();
(function harvest(list, ctx) {
  for (const n of list) {
    if (n.type === "at") harvest(n.children, [...ctx, n.prelude]);
    if (n.type !== "rule") continue;
    const sels = splitTop(n.sel, ",");
    const rootish = sels.every(isRootSel);
    for (const [k, v] of decls(n.body)) {
      if (!k.startsWith("--")) continue;
      if (rootish && !isDarkCtx(n.sel, ctx) && ctx.length === 0) { if (!k.startsWith("--t-")) aliases.set(k, v); else todo("contract", `the variant redefines token ${k} in :root; tokens come from tokens.css only`); }
      else if (!rootish) redefined.add(k);
    }
  }
})(sheet, []);
for (const n of parseCss(headCss)) {
  if (n.type !== "rule" || !splitTop(n.sel, ",").every(isRootSel) || /data-theme/.test(n.sel)) continue;
  for (const [k, v] of decls(n.body)) {
    if (CTX && k.startsWith("--p-")) params.set(k, v);
    // board mode: a bind to a board param (--r: var(--p-radius)) wins over the variant's own literal, so it stays live
    if (k.startsWith("--") && !k.startsWith("--t-") && (!aliases.has(k) || (CTX && /var\(--p-/.test(v)))) aliases.set(k, v);
  }
}
function resolveValue(v, depth = 0) {
  if (depth > 8) return v;
  let out = v.replace(/var\(\s*(--[\w-]+)\s*(?:,((?:[^()]|\((?:[^()]|\([^()]*\))*\))*))?\)/g, (m, name, fb) => {
    if (name.startsWith("--t-")) {
      R.tokensUsed.add(name);
      if (fb !== undefined && (tokenNames.size === 0 || tokenNames.has(name))) { R.fallbacksDropped++; return `var(${name})`; }
      return m;
    }
    if (CTX && params.has(name)) return m;
    if (aliases.has(name) && !redefined.has(name)) return resolveValue(aliases.get(name), depth + 1);
    if (fb !== undefined) return `var(${name}, ${resolveValue(fb.trim(), depth + 1)})`;
    return m;
  });
  out = out.replace(/#[0-9a-fA-F]{3,8}\b/g, (h) => { const t = hexToToken.get(normHex(h)); if (t) { R.hexMapped++; R.tokensUsed.add(t); return `var(${t})`; } return h; });
  return out;
}
// Aliases that are redefined below :root stay variables; they are hoisted onto each component root.
const hoisted = [...aliases.keys()].filter((k) => redefined.has(k));

// ---------- 3. components: split by data-part ----------
const rootEls = els(body);
let baseRoot = null; // the element the base component renders (or null = fragment of body children)
if (rootEls.length === 1) baseRoot = rootEls[0];
const splitSet = new Set(opt.split);
const comps = []; // { name, root, nodes: [], parts }
const compOf = new Map(); // element -> component (for roots)
function makeComp(name, root, nodes) {
  let nm = safeName(pascal(name)), k = 2;
  while (comps.some((c) => c.name === nm)) nm = safeName(pascal(name)) + k++;
  if (k > 2) todo("split", `part "${name}" was named ${nm} because ${safeName(pascal(name))} was taken; rename it`);
  const c = { name: nm, root, nodes, key: camel(nm), states: new Map(), svgs: new Map(), imports: new Set(), cssRules: [], classSet: new Set(), children: [], boardImports: new Set(), sharedCss: new Set(), sharedUsed: new Set() };
  comps.push(c);
  if (root) compOf.set(root, c);
  return c;
}
const base = makeComp(baseName, baseRoot, baseRoot ? [baseRoot] : rootEls);
// Outermost data-part elements (below the base root) and any part named with --split become components.
(function find(n, inPart) {
  for (const c of els(n)) {
    const p = attr(c, "data-part");
    const isOuter = p && !inPart && c !== baseRoot && !opt.whole;
    if (p && (isOuter || splitSet.has(p))) {
      const dup = comps.find((x) => x.root && attr(x.root, "data-part") === p);
      if (dup && has(c, "data-state")) { addState(dup, c); remove(c); continue; }
      makeComp(p, c, [c]);
      find(c, true);
    } else find(c, inPart || (p && c !== baseRoot));
  }
})(baseRoot || body, false);
if (!comps.some((c) => c !== base) && ![...walk(body)].some((n) => n.type === "el" && has(n, "data-part"))) {
  todo("split", `no data-part anywhere: everything is one component (${base.name}); name parts in the prototype or split by hand`);
  todo("contract", "the variant names no parts with data-part");
}
const nested = [...walk(body)].filter((n) => n.type === "el" && has(n, "data-part") && !compOf.has(n) && n !== baseRoot).map((n) => attr(n, "data-part"));
const statey = [...walk(body)].filter((n) => n.type === "el" && /^(state|is)-/.test(attr(n, "data-part") || "")).map((n) => attr(n, "data-part"));
if (statey.length > 1) todo("contract", `parts ${statey.slice(0, 6).join(", ")} look like states of one thing shown side by side; mark them data-state on one part so they become a state prop (or convert with --whole)`);
if (nested.length) todo("split", `nested parts kept inside their parent: ${[...new Set(nested)].slice(0, 12).join(", ")}${nested.length > 12 ? ", ..." : ""}. Re-run with --split <part> to make any of them a component`);

// ---------- 4. states ----------
function addState(c, el) {
  const v = attr(el, "data-state");
  const key = attr(c.root, "data-part") || "root";
  const g = c.states.get(key) || { values: [attr(c.root, "data-state")].filter(Boolean), el: c.root };
  if (v && !g.values.includes(v)) g.values.push(v);
  c.states.set(key, g);
  R.bytes.markupDropped += sizeOf(el);
  todo("state", `${c.name}: markup of state "${v}" was dropped; only the first state's markup is kept. Port its differences (classes, text, children) behind the state prop`);
}
function collectStates(c) {
  const walkC = (n) => {
    const kids = els(n);
    // sibling groups that share a part name (or tag+class) and differ by data-state
    const seen = new Map();
    for (const k of kids) {
      if (!has(k, "data-state") || compOf.has(k) && k !== c.root) continue;
      const id = attr(k, "data-part") || k.name + "." + classes(k).join(".");
      if (seen.has(id)) {
        const g = c.states.get(id); const v = attr(k, "data-state");
        if (!g.values.includes(v)) g.values.push(v);
        R.bytes.markupDropped += sizeOf(k);
        todo("state", `${c.name}: sibling "${id}" in state "${v}" was dropped; port its differences behind the state prop`);
        remove(k);
      } else {
        seen.set(id, k);
        const g = c.states.get(id) || { values: [], el: k };
        g.el = k;
        if (!g.values.includes(attr(k, "data-state"))) g.values.unshift(attr(k, "data-state"));
        c.states.set(id, g);
      }
    }
    for (const k of els(n)) if (!compOf.has(k) || k === c.root) walkC(k);
  };
  if (c.root && has(c.root, "data-state") && !c.states.size) c.states.set(attr(c.root, "data-part") || "root", { values: [attr(c.root, "data-state")], el: c.root });
  for (const r of c.nodes) { if (r !== c.root && has(r, "data-state")) c.states.set(attr(r, "data-part") || "root", { values: [attr(r, "data-state")], el: r }); walkC(r); }
}
for (const c of comps) collectStates(c);

// ---------- 5. assets ----------
const kebabBase = kebab(baseName);
function dataUrlToFile(url, hint) {
  const m = /^data:([^;,]+)?((?:;[^;,]*)*),(.*)$/s.exec(url);
  if (!m) { todo("assets", `a data: URL (${url.length} B) could not be read; save it by hand`); return null; }
  const mime = (m[1] || "text/plain").toLowerCase();
  const buf = /;base64$/i.test(m[2]) ? Buffer.from(m[3], "base64") : Buffer.from(decodeURIComponent(m[3]));
  const ext = { "image/svg+xml": "svg", "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif", "image/avif": "avif", "font/woff2": "woff2" }[mime] || "bin";
  const file = `${kebab(hint) || "asset"}-${hash8(buf)}.${ext}`;
  put(`public/${kebabBase}/${file}`, buf);
  const sz = sizeOfImage(buf); if (sz) imgSize.set(`/${kebabBase}/${file}`, sz);
  return { href: `/${kebabBase}/${file}`, bytes: buf.length, mime };
}
function localAsset(url, hint) {
  if (/^(https?:)?\/\//.test(url) || /^[/#]/.test(url) || /^[a-z]+:/i.test(url)) return null;
  const p = resolve(CTX?.srcDir || dirname(SRC), url.split(/[?#]/)[0]);
  if (!/\.(svg|png|jpe?g|webp|gif|avif|ico|woff2?|ttf|otf)$/i.test(p)) { todo("assets", `${url}: not an image or font file, so not copied; add it by hand if it belongs in public/`); return null; }
  if (!existsSync(p) || !statSync(p).isFile()) { todo("assets", `${url}: file not found next to the prototype; add it to public/ by hand`); return null; }
  const buf = readFileSync(p);
  const file = `${kebab(hint || basename(p, extname(p)))}-${hash8(buf)}${extname(p)}`;
  put(`public/${kebabBase}/${file}`, buf);
  const sz = sizeOfImage(buf); if (sz) imgSize.set(`/${kebabBase}/${file}`, sz);
  return { href: `/${kebabBase}/${file}`, bytes: buf.length };
}
const assetsOut = [];
const imgSize = new Map(); // public href -> [w, h]
function sizeOfImage(buf) {
  try {
    if (buf[0] === 0x89 && buf.toString("ascii", 1, 4) === "PNG") return [buf.readUInt32BE(16), buf.readUInt32BE(20)];
    if (buf.toString("ascii", 0, 3) === "GIF") return [buf.readUInt16LE(6), buf.readUInt16LE(8)];
    if (buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") {
      const kind = buf.toString("ascii", 12, 16);
      if (kind === "VP8X") return [1 + buf.readUIntLE(24, 3), 1 + buf.readUIntLE(27, 3)];
      if (kind === "VP8L") { const b = buf.readUInt32LE(21); return [1 + (b & 0x3fff), 1 + ((b >> 14) & 0x3fff)]; }
      if (kind === "VP8 ") return [buf.readUInt16LE(26) & 0x3fff, buf.readUInt16LE(28) & 0x3fff];
    }
    if (buf[0] === 0xff && buf[1] === 0xd8) {
      let i = 2;
      while (i < buf.length) {
        if (buf[i] !== 0xff) { i++; continue; }
        const mk = buf[i + 1];
        if (mk >= 0xc0 && mk <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mk)) return [buf.readUInt16BE(i + 7), buf.readUInt16BE(i + 5)];
        i += 2 + buf.readUInt16BE(i + 2);
      }
    }
    const t = buf.toString("utf8", 0, 2000);
    if (/<svg/i.test(t)) {
      const w = /<svg[^>]*\swidth="([\d.]+)(px)?"/i.exec(t), h = /<svg[^>]*\sheight="([\d.]+)(px)?"/i.exec(t);
      if (w && h) return [Math.round(+w[1]), Math.round(+h[1])];
      const vb = /viewBox="[\d.-]+[\s,]+[\d.-]+[\s,]+([\d.]+)[\s,]+([\d.]+)"/i.exec(t);
      if (vb) return [Math.round(+vb[1]), Math.round(+vb[2])];
    }
  } catch { /* unreadable header: no size */ }
  return null;
}
for (const n of [...walk(body)]) {
  if (n.type !== "el") continue;
  for (const k of ["src", "href", "xlink:href", "poster"]) {
    const v = attr(n, k);
    if (!v) continue;
    if (n.name === "a" && k === "href") continue;
    const hint = attr(n, "data-part") || classes(n)[0] || n.name;
    const r = v.startsWith("data:") ? dataUrlToFile(v, hint) : localAsset(v, hint);
    if (r) { setAttr(n, k, r.href); assetsOut.push(`${r.href} (${r.bytes} B, from ${v.startsWith("data:") ? "a data: URL" : v})`); }
    else if (/^https?:/.test(v)) todo("assets", `${describe(n)} loads ${shortUrl(v)} from another host; host it in public/ or remove it`);
  }
}

// ---------- 6. copy and JSX ----------
const INLINE = new Set("a abbr b bdi bdo br button cite code data dfn em i img input kbd label mark q s samp select small span strong sub sup svg textarea time u var wbr".split(" "));
const RENAME = { class: "className", for: "htmlFor", tabindex: "tabIndex", readonly: "readOnly", maxlength: "maxLength", minlength: "minLength",
  autocomplete: "autoComplete", autofocus: "autoFocus", inputmode: "inputMode", enterkeyhint: "enterKeyHint", colspan: "colSpan", rowspan: "rowSpan",
  crossorigin: "crossOrigin", srcset: "srcSet", contenteditable: "contentEditable", spellcheck: "spellCheck", novalidate: "noValidate",
  datetime: "dateTime", autoplay: "autoPlay", playsinline: "playsInline", formaction: "formAction", formnovalidate: "formNoValidate",
  usemap: "useMap", referrerpolicy: "referrerPolicy", fetchpriority: "fetchPriority", accesskey: "accessKey", popovertarget: "popoverTarget",
  "xlink:href": "xlinkHref", "xml:space": "xmlSpace", "xml:lang": "xmlLang", "xmlns:xlink": "xmlnsXlink", charset: "charSet", "accept-charset": "acceptCharset", "http-equiv": "httpEquiv" };
const BOOL = new Set("allowfullscreen async autofocus autoplay checked controls default defer disabled formnovalidate hidden inert ismap loop multiple muted nomodule novalidate open playsinline readonly required reversed selected".split(" "));
const COPY_ATTRS = new Set(["alt", "aria-label", "placeholder", "title", "aria-description", "aria-roledescription", "aria-valuetext"]);
const jsStr = (s) => JSON.stringify(s);
const hasLetters = (s) => /\p{L}/u.test(s);
function brandFill(s) {
  let t = s;
  if (/\{\w+\}/.test(t)) todo("contract", `copy "${t.slice(0, 40)}" holds {braces}; copy.ts treats {word} as a variable`);
  for (const k of ["legalEntity", "brand"]) if (brandText[k]) t = t.split(brandText[k]).join(`{${k}}`);
  return t;
}
function copyKey(c, n, kind) {
  let p = n, part = null;
  while (p && p.type === "el") { if (has(p, "data-part") && (p === c.root || !compOf.has(p))) { part = attr(p, "data-part"); break; } if (p === c.root) break; p = p.parent; }
  // strings of the component's own root part sit flat under the component; nested parts get a sub-object
  const partKey = !part || (c.root && part === attr(c.root, "data-part")) ? null : camel(part);
  const slug = camel(classes(n)[0] || attr(n, "data-part") || n.name) + (kind ? pascal(kind) : "");
  c.copy ??= {};
  const bag = partKey ? (c.copy[partKey] ??= {}) : c.copy;
  let k = slug, i = 2;
  while (k in bag) k = slug + i++;
  return [partKey, k, bag];
}
function addCopy(c, n, kind, text) {
  const [pk, k, bag] = copyKey(c, n, kind);
  bag[k] = brandFill(text);
  R.copyCount++;
  return "t" + (pk ? acc(pk) : "") + acc(k);
}
function styleObject(s, c) {
  const entries = decls(s).map(([k, v]) => {
    v = resolveValue(v);
    const key = k.startsWith("--") ? k : k.startsWith("-") ? pascal(k) : camel(k);
    return `${/^[a-zA-Z]\w*$/.test(key) ? key : jsStr(key)}: ${jsStr(v)}`;
  });
  if (decls(s).some(([k]) => k.startsWith("--"))) { c.imports.add("CSSProperties"); return `{{ ${entries.join(", ")} } as CSSProperties}`; }
  return `{{ ${entries.join(", ")} }}`;
}
function svgKey(n) { return serializeRaw(n); }
function serializeRaw(n) { if (n.type === "text") return n.text; return `<${n.tag}${n.attrs.map(([k, v]) => ` ${k}="${v}"`).join("")}>${n.children.map(serializeRaw).join("")}</${n.tag}>`; }

function emitComp(c) {
  // svg reuse: identical svgs used twice or more become one small component in the same file
  const svgCount = new Map();
  for (const r of c.nodes) for (const n of [r, ...walk(r)]) if (n.type === "el" && n.name === "svg" && !insideChild(c, n)) { const k = svgKey(n); svgCount.set(k, (svgCount.get(k) || 0) + 1); }
  const svgNames = new Map();
  for (const [k, cnt] of svgCount) if (cnt > 1) svgNames.set(k, null);
  const stateProp = new Map(); // element -> prop name
  const stateGroups = [...c.states.entries()];
  stateGroups.forEach(([id, g]) => stateProp.set(g.el, stateGroups.length === 1 ? "state" : camel(id) + "State"));
  const lines = [];
  for (const r of c.nodes) lines.push(...emitNode(c, r, 2, stateProp, svgNames, true));
  return { lines, svgNames, stateGroups, stateProp };
}
function insideChild(c, n) { let p = n; while (p && p.type === "el") { if (compOf.has(p) && compOf.get(p) !== c) return true; if (c.nodes.includes(p)) return false; p = p.parent; } return false; }
function emitNode(c, n, ind, stateProp, svgNames, isTop) {
  const pad = "  ".repeat(ind);
  if (n.type === "text") return [];
  const child = compOf.get(n);
  if (child && child !== c) {
    if (!c.children.includes(child)) c.children.push(child);
    return [`${pad}<${child.name} />`];
  }
  if (n.name === "pb-child") {
    const id = attr(n, "data-ref"), k = CTX.children[id];
    if (!k) return [];
    c.boardImports.add(`import { ${k.name} } from "@/components/${k.name}/${k.name}";`);
    if (k.mode === "framed") todo("split", `${c.name}: board component "${id}" was shown in its own frame; <${k.name} /> now renders in the flow. Give its slot a size if the layout needs one`);
    if (k.label && `r${k.pick.split("-")[0].slice(1)}-${k.label}` !== k.pick) todo("split", `${c.name}: the variant pins ${id}@${k.label}, but ${id}'s code twin is its chosen variant ${k.pick}`);
    return [`${pad}<${k.name} />`];
  }
  if (n.name === "pb-shared") {
    const src = attr(n, "data-src"), k = CTX.shared[src];
    if (!k) return [];
    if (k.markup) { c.boardImports.add(`import { ${k.name} } from "@/components/shared/${k.name}/${k.name}";`); return [`${pad}<${k.name} />`]; }
    c.sharedCss.add(src);
    return [];
  }
  if (n.name === "svg" && svgNames.has(svgKey(n))) {
    let nm = svgNames.get(svgKey(n));
    if (!nm) {
      nm = uniqueSvgName(c, n);
      svgNames.set(svgKey(n), nm);
      c.svgs.set(nm, emitNode(c, n, 2, new Map(), new Map(), true));
    }
    return [`${pad}<${nm} />`];
  }
  // tag and attributes
  let tag = n.tag;
  const out = [];
  const isLink = n.name === "a" && /^\/(?!\/)/.test(attr(n, "href") || "");
  if (isLink) { tag = "Link"; c.imports.add("Link"); }
  // a local image whose size is known becomes next/image; width and height come from the file unless set
  const isImage = n.name === "img" && /^\/(?!\/)/.test(attr(n, "src") || "") && (imgSize.has(attr(n, "src")) || (/^\d+$/.test(attr(n, "width") || "") && /^\d+$/.test(attr(n, "height") || "")));
  if (isImage) {
    tag = "Image"; c.imports.add("Image");
    const sz = imgSize.get(attr(n, "src")) || [];
    if (!/^\d+$/.test(attr(n, "width") || "")) setAttr(n, "width", String(sz[0]));
    if (!/^\d+$/.test(attr(n, "height") || "")) setAttr(n, "height", String(sz[1]));
    if (!has(n, "alt")) { setAttr(n, "alt", ""); todo("a11y", `${c.name}: ${describe(n)} had no alt; set alt="" for now, write one if the image carries meaning`); }
  }
  for (const [k0, v] of n.attrs) {
    const k = k0.toLowerCase();
    if (k === "class") {
      const cl = classes(n);
      cl.forEach((x) => c.classSet.add(x));
      const fromShared = (x) => !cssClasses.has(x) && sharedClassOf(x);
      const used = cl.filter((x) => cssClasses.has(x) || fromShared(x));
      const unused = cl.filter((x) => !cssClasses.has(x) && !fromShared(x));
      for (const x of used) if (fromShared(x)) c.sharedUsed.add(sharedClassOf(x));
      if (unused.length) c.unusedClasses = [...new Set([...(c.unusedClasses || []), ...unused])];
      if (used.length === 1) out.push(`className={${ref(used[0])}}`);
      else if (used.length > 1) out.push("className={`" + used.map((x) => "${" + ref(x) + "}").join(" ") + "`}");
      continue;
    }
    if (k === "style") { out.push(`style=${styleObject(v || "", c)}`); continue; }
    if (k.startsWith("on")) { todo("client", `${c.name}: ${describe(n)} had ${k0}="${shortUrl(v)}"; port it as a React handler in a client component`); continue; }
    if (k === "data-part-label") continue;
    if (!/^[a-zA-Z_][\w:.-]*$/.test(k0)) { todo("contract", `${c.name}: attribute "${k0}" on ${describe(n)} is not valid JSX; dropped`); continue; }
    if (k === "data-state" && stateProp.has(n)) { out.push(`data-state={${stateProp.get(n)}}`); continue; }
    if (COPY_ATTRS.has(k) && v && hasLetters(v)) { out.push(`${k.startsWith("aria-") ? k : RENAME[k] || k}={${addCopy(c, n, k, v)}}`); continue; }
    let name = RENAME[k] || (k.startsWith("data-") || k.startsWith("aria-") ? k : n.svg && k.includes("-") ? camel(k) : k0);
    if (n.svg && !RENAME[k] && !k.includes("-") && !k.includes(":")) name = k0; // keep svg case (viewBox)
    if ((n.name === "input" || n.name === "textarea") && k === "value") name = "defaultValue";
    if (n.name === "input" && k === "checked") { out.push("defaultChecked"); continue; }
    if (n.name === "option" && k === "selected") { todo("forms", `${c.name}: <option selected> dropped; set defaultValue on the <select>`); continue; }
    if (v === null || (BOOL.has(k) && (v === "" || v.toLowerCase() === k))) { out.push(k.startsWith("aria-") || k.startsWith("data-") ? `${name}=""` : name); continue; }
    if (n.name === "a" && k === "href" && (v === "#" || v.startsWith("javascript:"))) todo("links", `${c.name}: ${describe(n)} has href="${v}"; give it a real route or make it a <button>`);
    out.push(`${name}=${/^-?\d+(\.\d+)?$/.test(v) && (/^(tabindex|maxlength|minlength|colspan|rowspan)$/.test(k) || (isImage && /^(width|height)$/.test(k))) ? `{${v}}` : /["\\\n{}]/.test(v) ? `{${jsStr(v)}}` : jsStr(v)}`); // JSX strings take no escapes
  }
  if (isImage) todo("assets", `${c.name}: ${describe(n)} is now next/image at ${attr(n, "width")}×${attr(n, "height")} (the file's size); add sizes="..." if it is fluid, and priority if it is above the fold`);
  else if (n.name === "img") {
    todo("assets", `${c.name}: ${describe(n)} is a plain <img>; switch to next/image with width and height (eslint @next/next/no-img-element)`);
    if (!has(n, "alt")) todo("a11y", `${c.name}: ${describe(n)} has no alt`);
  }
  // children
  const open = `<${tag}${out.length ? " " + out.join(" ") : ""}`;
  if ((VOID.has(n.name) && !n.svg) || !n.children.length) {
    if (n.name === "textarea") return [`${pad}${open} />`];
    return [`${pad}${open} />`];
  }
  if (n.name === "textarea") { const t = n.children[0]?.text || ""; return [`${pad}${open} defaultValue=${jsStr(t)} />`]; }
  const kids = [];
  const ch = n.children;
  ch.forEach((k, idx) => {
    if (k.type === "text") {
      let t = k.text.replace(/\s+/g, " ");
      if (!t.trim()) {
        const prev = ch[idx - 1], next = ch[idx + 1];
        const inl = (x) => x && (x.type === "text" || INLINE.has(x.name));
        if (inl(prev) && inl(next)) kids.push({ inline: true, s: `{" "}` });
        return;
      }
      if (idx === 0) t = t.trimStart();
      if (idx === ch.length - 1) t = t.trimEnd();
      if (hasLetters(t)) kids.push({ inline: true, s: `{${addCopy(c, n, "", t)}}` });
      else { kids.push({ inline: true, s: `{${jsStr(t)}}` }); R.literalCount++; }
    } else kids.push({ inline: false, lines: emitNode(c, k, ind + 1, stateProp, svgNames) });
  });
  const allInline = kids.every((k) => k.inline);
  if (allInline) return [`${pad}${open}>${kids.map((k) => k.s).join("")}</${tag}>`];
  const body = [];
  for (const k of kids) body.push(...(k.inline ? [`${pad}  ${k.s}`] : k.lines));
  return [`${pad}${open}>`, ...body, `${pad}</${tag}>`];
}
function uniqueSvgName(c, n) {
  const hint = classes(n)[0] || attr(n, "data-part") || classes(n.parent)[0] || "icon";
  let nm = pascal(hint) + "Svg", i = 2;
  while (c.svgs.has(nm)) nm = pascal(hint) + "Svg" + i++;
  return nm;
}
// a class the component's own CSS lacks but a style-only shared include defines: read it from that shared module
function sharedClassOf(x) { if (!CTX) return null; for (const [src, k] of Object.entries(CTX.shared)) if (!k.markup && k.classes.includes(x)) return src; return null; }
const sharedAlias = (src) => { const nm = CTX.shared[src].name; return nm[0].toLowerCase() + nm.slice(1) + "Styles"; };
const acc = (k) => (/^[a-zA-Z_$][\w$]*$/.test(k) ? "." + k : `[${jsStr(k)}]`);
const ref = (cls) => { const o = cssClasses.has(cls) ? "styles" : sharedClassOf(cls) ? sharedAlias(sharedClassOf(cls)) : "styles"; return /^[a-zA-Z_$][\w$]*$/.test(cls) ? `${o}.${cls}` : `${o}[${jsStr(cls)}]`; };

// CSS classes known to the variant's stylesheet
const cssClasses = new Set();
(function grab(list) { for (const n of list) { if (n.type === "at") grab(n.children); if (n.type === "rule" || n.type === "nested") for (const m of n.sel.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) cssClasses.add(m[1]); } })(sheet);

const emitted = comps.map((c) => ({ c, ...emitComp(c) }));

// ---------- 7. CSS per component ----------
const ownerOf = new Map(); // class -> Set(component)
for (const c of comps) for (const x of c.classSet) { if (!ownerOf.has(x)) ownerOf.set(x, new Set()); ownerOf.get(x).add(c); }
const keyframes = [];
const cssOut = new Map(comps.map((c) => [c, []]));
const unusedCss = [];
const rootClassOf = (c) => { const r = c.root || c.nodes.find((n) => n.type === "el" && n.name !== "pb-child" && n.name !== "pb-shared"); return r ? classes(r).find((x) => cssClasses.has(x)) : null; };
const fmtDecls = (body, pad) => decls(body).map(([k, v]) => `${pad}${k}: ${k.startsWith("--") ? resolveValue(v) : resolveValue(v)};`);
function placeRules(list, ctx) {
  for (const n of list) {
    if (n.type === "at") { placeRules(n.children, [...ctx, n.prelude]); continue; }
    if (n.type === "stmt") { R.stripped.push(`CSS statement ${shortUrl(n.text)}`); continue; }
    if (n.type === "atraw") {
      if (/^@keyframes/i.test(n.prelude)) keyframes.push({ name: n.prelude.split(/\s+/)[1], text: `${n.prelude} {${n.body}}` });
      else if (/^@font-face/i.test(n.prelude)) { R.stripped.push("@font-face (fonts come from lib/fonts.ts)"); R.bytes.cssByDesign += n.body.length; }
      else { todo("css", `${n.prelude} block not placed; move it by hand`); R.bytes.cssLeft += n.body.length; }
      continue;
    }
    if (n.type === "nested") { todo("css", `nested CSS under "${n.sel}" kept out (see _proto/unused.css); flatten it`); unusedCss.push(`${n.sel} {${n.body}}`); R.bytes.cssLeft += n.body.length; continue; }
    const size = n.sel.length + n.body.length;
    if (isDarkCtx(n.sel, ctx)) { R.bytes.cssByDesign += size; R.darkRules = (R.darkRules || 0) + 1; continue; }
    const sels = splitTop(n.sel, ",");
    const roots = sels.filter(isRootSel);
    if (roots.length) {
      const other = decls(n.body).filter(([k]) => !k.startsWith("--"));
      if (other.length) R.stripped.push(`${roots.join(", ")} { ${other.map(([k, v]) => `${k}: ${v}`).join("; ").slice(0, 80)} } (page-level; global.css owns it)`);
      R.bytes.cssByDesign += size;
    }
    const rest = sels.filter((s) => !isRootSel(s));
    if (!rest.length) continue;
    const placed = new Map();
    for (const s0 of rest) {
      let s = s0.replace(/#([_a-zA-Z][\w-]*)/g, (m, id) => { todo("css", `id selector #${id} rewritten to [id="${id}"] (CSS Modules would rename it)`); return `[id="${id}"]`; });
      const cls = [...s.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].map((m) => m[1]);
      let targets;
      if (!cls.length) {
        targets = [base];
        const rc = rootClassOf(base);
        s = rc ? `.${rc} ${s}` : s;
        if (!rc) todo("css", `"${s0}" has no class and the base root has none; wrap it in a class (CSS Modules need one)`);
        else todo("css", `"${s0}" had no class; scoped under .${rc}. Check it still matches`);
      } else {
        // a rule belongs to every component that has all its classes (classes inside :not() are optional)
        let bare = s; for (let k = 0; k < 4; k++) bare = bare.replace(/:not\((?:[^()]|\([^()]*\))*\)/g, "");
        const need = [...new Set([...bare.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].map((m) => m[1]))];
        targets = comps.filter((c) => need.every((x) => c.classSet.has(x)));
        if (!targets.length && need.length && need.every((x) => ownerOf.has(x))) {
          const subject = need[need.length - 1];
          targets = [...ownerOf.get(subject)];
          todo("css", `"${s0}" mixes classes from different components (${need.map((x) => "." + x + " in " + [...ownerOf.get(x)].map((c) => c.name).join("/")).join(", ")}); CSS Modules scope classes per file, so pass a className or a data attribute down`);
        }
      }
      if (!targets.length && cls.every((x) => protoOnlyClasses.has(x))) { R.bytes.cssByDesign += s0.length + n.body.length / rest.length; R.protoOnlyRules = (R.protoOnlyRules || 0) + 1; continue; }
      if (!targets.length) { unusedCss.push(`${ctx.map((p) => p + " { ").join("")}${s0} {${n.body}}${ctx.map(() => " }").join("")}`); R.bytes.cssLeft += s0.length + n.body.length / rest.length; continue; }
      for (const t of targets) { if (!placed.has(t)) placed.set(t, []); placed.get(t).push(s); }
    }
    for (const [t, ss] of placed) { cssOut.get(t).push({ ctx, sels: ss, body: n.body }); }
    if (placed.size) R.bytes.cssKept += size;
  }
}
// a style-only shared include has no markup: every rule belongs to its module
if (CTX?.styleOnly) for (const x of cssClasses) base.classSet.add(x);
placeRules(sheet, []);
function cssFile(c) {
  const rules = cssOut.get(c);
  const lines = [`/* Converted from ${FROM} by proto-to-code. Reads only var(--t-*); see ${CTX ? CTX.report : "CONVERT.md"}. */`];
  const rc = rootClassOf(c);
  const usesHoisted = hoisted.filter((h) => rules.some((r) => r.body.includes(h)));
  // board params the rules read: their board values become defaults on the root class; a parent or prop can override
  const usedParams = [...params.keys()].filter((p) => rules.some((r) => fmtDecls(r.body, "").some((d) => d.includes(`var(${p}`))));
  if (usedParams.length && rc) lines.push("", `.${rc} {`, ...usedParams.map((p) => `  ${p}: ${params.get(p)};`), "}");
  else if (usedParams.length) todo("css", `${c.name}: board params ${usedParams.join(", ")} need a default on the component's root class`);
  if (usesHoisted.length) {
    if (rc) { lines.push("", `.${rc} {`, ...usesHoisted.map((h) => `  ${h}: ${resolveValue(aliases.get(h))};`), "}"); }
    else todo("css", `${c.name}: variables ${usesHoisted.join(", ")} were set on :root and need a home; add them to the component's root class`);
  }
  let prevCtx = [];
  for (const r of rules) {
    const ctxKey = r.ctx.join("|");
    if (ctxKey !== prevCtx.join("|")) {
      for (let i = prevCtx.length - 1; i >= 0; i--) lines.push("  ".repeat(i) + "}");
      lines.push("");
      r.ctx.forEach((p, i) => lines.push("  ".repeat(i) + p + " {"));
      prevCtx = r.ctx;
    } else if (!r.ctx.length) lines.push("");
    const pad = "  ".repeat(r.ctx.length);
    lines.push(r.sels.map((s, i) => pad + s + (i < r.sels.length - 1 ? "," : " {")).join("\n"));
    lines.push(...fmtDecls(r.body, pad + "  "), pad + "}");
  }
  for (let i = prevCtx.length - 1; i >= 0; i--) lines.push("  ".repeat(i) + "}");
  const text = lines.join("\n");
  for (const k of keyframes) if (new RegExp(`\\b${k.name}\\b`).test(text.replace(/@keyframes[^{]*/g, ""))) lines.push("", ...prettyKeyframes(k.text));
  return lines.join("\n") + "\n";
}
function prettyKeyframes(t) {
  const m = /^(@keyframes\s+\S+)\s*\{([\s\S]*)\}$/.exec(t);
  if (!m) return [t];
  const inner = parseCss(m[2]).filter((x) => x.type === "rule");
  return [`${m[1]} {`, ...inner.flatMap((r) => [`  ${r.sel} {`, ...fmtDecls(r.body, "    "), "  }"]), "}"];
}

// ---------- 8. checks: tokens, hex, a11y, lists, contract ----------
const finalCss = new Map(comps.map((c) => [c, cssFile(c)]));
const allCss = [...finalCss.values()].join("\n");
for (const m of allCss.matchAll(/var\((--t-[\w-]+)/g)) R.tokensUsed.add(m[1]);
if (tokenNames.size) R.missingTokens = [...R.tokensUsed].filter((t) => !tokenNames.has(t)).sort();
const hexLeft = [...new Set([...allCss.replace(/^\/\*.*\*\/$/gm, "").matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map((m) => m[0].toLowerCase()))];
if (hexLeft.length) todo("css", `hex colours with no matching token: ${hexLeft.join(", ")}. tokens.css is the only home for hex; pick a token or ask for one`);
const localVars = [...new Set([...allCss.matchAll(/var\((--(?!t-)[\w-]+)/g)].map((m) => m[1]))];
const motionLiterals = (allCss.match(/(transition|animation)[^;]*\b\d*\.?\d+m?s\b/g) || []).filter((d) => !/var\(--t-(dur|ease)/.test(d)).length;
if (motionLiterals) todo("contract", `${motionLiterals} transition/animation declarations use literal timings, not --t-dur-* / --t-ease* tokens`);
if (aliases.size) todo("contract", `the variant sets ${aliases.size} local variables on :root (${[...aliases.keys()].slice(0, 6).join(", ")}${aliases.size > 6 ? ", ..." : ""}); the script inlined the ones that resolve to tokens`);
if (!R.tokensUsed.size) todo("contract", "the variant reads no --t-* tokens");

const allEls = [...walk(body)].filter((n) => n.type === "el");
const ids = new Set(allEls.map((n) => attr(n, "id")).filter(Boolean));
const labelFor = new Set(allEls.filter((n) => n.name === "label").map((n) => attr(n, "for")).filter(Boolean));
const compName = (n) => { let p = n; while (p && p.type === "el") { if (compOf.has(p)) return compOf.get(p).name; p = p.parent; } return base.name; };
for (const n of allEls) {
  if (["input", "select", "textarea"].includes(n.name) && attr(n, "type") !== "hidden") {
    let wrapped = false, p = n.parent; while (p && p.type === "el") { if (p.name === "label") wrapped = true; p = p.parent; }
    const named = has(n, "aria-label") || has(n, "aria-labelledby") || (attr(n, "id") && labelFor.has(attr(n, "id"))) || wrapped;
    if (!named) todo("a11y", `${compName(n)}: ${describe(n)}${attr(n, "placeholder") ? ` (placeholder "${attr(n, "placeholder")}")` : ""} has no label`);
    R.hasForm = true;
  }
  if (n.name === "label" && attr(n, "for") && !ids.has(attr(n, "for"))) todo("a11y", `${compName(n)}: <label for="${attr(n, "for")}"> points at no element`);
  if (n.name === "button" && !has(n, "aria-label") && !hasLetters([...walk(n)].filter((x) => x.type === "text").map((x) => x.text).join(""))) todo("a11y", `${compName(n)}: ${describe(n)} has no text or aria-label`);
  if (["div", "span", "li", "p"].includes(n.name) && (has(n, "tabindex") || /btn|button/.test(attr(n, "class") || "")) && !has(n, "role")) todo("a11y", `${compName(n)}: ${describe(n)} looks interactive but is a <${n.name}>; use a <button> or <a>, or give it a role`);
  if (has(n, "id") && /^[a-z]/.test(attr(n, "id"))) R.idCount = (R.idCount || 0) + 1;
}
if (R.idCount) todo("a11y", `${R.idCount} fixed id attributes kept; if a component can render twice, use React's useId() for them`);
const headings = allEls.filter((n) => /^h[1-6]$/.test(n.name)).map((n) => +n.name[1]);
headings.forEach((h, i) => { if (i && h > headings[i - 1] + 1) todo("a11y", `heading level jumps from h${headings[i - 1]} to h${h}`); });
if (!headings.length) todo("a11y", "no headings; the page that uses this needs one (an h2 for a section)");
if (R.hasForm) {
  todo("forms", "inputs keep defaultValue from the prototype; wire real state, validation, error messages (aria-describedby, aria-invalid) and submit (a server action or route handler)");
  if (!allEls.some((n) => n.name === "form")) todo("forms", "inputs are not inside a <form>; add one if they submit");
}
// repeated siblings: candidates for .map over data
for (const c of comps) for (const r of c.nodes) for (const n of [r, ...walk(r)]) {
  if (n.type !== "el" || insideChild(c, n) || n.svg) continue; // svg internals repeat by nature
  const kids = els(n);
  const sig = (x) => x.name + "." + classes(x).join(".") + "(" + els(x).map((y) => y.name).join(",") + ")";
  let run = 1;
  for (let i = 1; i <= kids.length; i++) {
    if (i < kids.length && sig(kids[i]) === sig(kids[i - 1]) && !compOf.has(kids[i])) run++;
    else { if (run >= 3) todo("data", `${c.name}: ${run} × ${describe(kids[i - 1])} in ${describe(n)}; likely a list: map over data instead of repeating markup`); run = 1; }
  }
}
if (fixtures.length) todo("data", `${base.name}/fixtures.ts holds the prototype's fake data; replace it with the real source and pass it in as props`);
const stateCount = comps.reduce((a, c) => a + c.states.size, 0);
if (!stateCount) todo("contract", "no data-state anywhere; states (if shown) are separate sections, so the state prop was not made");
for (const s of R.scripts) {
  todo("client", `${s.file} (${s.bytes} B) drove the prototype${s.events.length ? `; events: ${s.events.slice(0, 8).join(", ")}` : ""}${s.builds ? "; it BUILDS markup at runtime, so the skeleton lacks that markup" + (s.parts.length ? ` (parts: ${s.parts.join(", ")})` : "") : ""}${s.animates ? "; it animates" : ""}${s.storage ? "; it touches storage or network" : ""}. Port real behaviour into a \"use client\" component; drop demo-only code`);
}
for (const c of comps) if (c.unusedClasses?.length) todo("css", `${c.name}: classes with no CSS dropped from className: ${c.unusedClasses.slice(0, 10).join(", ")}${c.unusedClasses.length > 10 ? ", ..." : ""} (scripts may have used them as hooks)`);
if (unusedCss.length) todo("css", `${unusedCss.length} CSS rules match no element in the static markup (often markup a script builds); kept in _proto/unused.css`);
todo("client", "every component is written as a server component; add \"use client\" only to the ones that need state or events, and keep data fetching in server parents");
todo("routing", "routing and metadata are not generated; compose the components in app/<route>/page.tsx and set metadata there");

// ---------- 9. write files ----------
const used = (c) => c.imports;
for (const { c, lines, svgNames, stateGroups, stateProp } of emitted) {
  const dir = c === base && CTX ? CTX.dir : `components/${c.name}`;
  const imp = [];
  if (used(c).has("CSSProperties")) imp.push(`import type { CSSProperties } from "react";`);
  if (used(c).has("Image")) imp.push(`import Image from "next/image";`);
  if (used(c).has("Link")) imp.push(`import Link from "next/link";`);
  for (const ch of c.children) imp.push(`import { ${ch.name} } from "@/components/${ch.name}/${ch.name}";`);
  imp.push(...[...c.boardImports].sort());
  for (const src of [...new Set([...c.sharedCss, ...c.sharedUsed])].sort()) {
    const nm = CTX.shared[src].name, at = `@/components/shared/${nm}/${nm}.module.css`;
    imp.push(c.sharedUsed.has(src) ? `import ${sharedAlias(src)} from "${at}";` : `import "${at}";`);
  }
  const hasCopy = c.copy && Object.keys(c.copy).length;
  if (hasCopy) imp.push(`import { copy } from "@/lib/copy";`);
  imp.push(`import styles from "./${c.name}.module.css";`);
  const types = [], props = [], sig = [];
  for (const [id, g] of stateGroups) {
    const p = stateProp.get(g.el);
    const tn = c.name + pascal(p);
    types.push(`export type ${tn} = ${g.values.map(jsStr).join(" | ")};`);
    props.push(`${p}?: ${tn}`); sig.push(`${p} = ${jsStr(g.values[0])}`);
  }
  const multi = c.nodes.length > 1;
  const body = [
    `// Converted from ${FROM} by proto-to-code. What a person or model still has to do: ${CTX ? CTX.report : "CONVERT.md"}.`,
    ...imp, "",
    ...types, ...(types.length ? [""] : []),
    `export function ${c.name}(${props.length ? `{ ${sig.join(", ")} }: { ${props.join("; ")} }` : ""}) {`,
    ...(hasCopy ? [`  const t = copy.${c.key};`] : []),
    "  return (",
    ...(multi ? ["    <>", ...lines.map((l) => "  " + l), "    </>"] : lines.map((l) => l.replace(/^ {4}/, "    "))),
    "  );",
    "}",
  ];
  for (const [nm, svgLines] of c.svgs) {
    const needsT = svgLines.some((l) => /\{t[.[]/.test(l));
    body.push("", `function ${nm}() {`, ...(needsT ? [`  const t = copy.${c.key};`] : []), "  return (", ...svgLines, "  );", "}");
  }
  // re-run import line for CSSProperties if svg emission added it
  if (used(c).has("CSSProperties") && !body.some((l) => l.includes("CSSProperties } from"))) body.splice(1, 0, `import type { CSSProperties } from "react";`);
  const usesStyles = body.some((l) => /\bstyles[.[]/.test(l));
  if (!usesStyles) body.splice(body.indexOf(`import styles from "./${c.name}.module.css";`), 1);
  if (CTX?.styleOnly && c === base) { put(`${dir}/${c.name}.module.css`, finalCss.get(c)); continue; }
  put(`${dir}/${c.name}.tsx`, body.join("\n") + "\n");
  if (usesStyles) put(`${dir}/${c.name}.module.css`, finalCss.get(c));
  else if (cssOut.get(c).length) todo("css", `${c.name}: ${cssOut.get(c).length} CSS rules matched only by element selectors were not written; scope them under a class`);
  if (hasCopy) {
    let key = c.key;
    // board mode owns the key of its own component; it only steps aside for a key the site already has
    if (CTX ? key in siteCopy : key in copyJson && !(copyJson[key]?._from === basename(SRC))) { todo("contract", `copy.json already has "${key}"; this conversion's copy went under "${key}Proto"`); key += "Proto"; body[body.findIndex((l) => l.includes("const t = copy."))] = `  const t = copy.${key};`; put(`${dir}/${c.name}.tsx`, body.join("\n") + "\n"); }
    copyJson[key] = c.copy;
  }
}
if (fixtures.length) {
  const data = fixtures.length === 1 ? fixtures[0] : fixtures;
  put(`components/${base.name}/fixtures.ts`, `// Fake data from the prototype's data-proto-data block. Replace with real data (see CONVERT.md).\nexport const fixtures = ${JSON.stringify(data, null, 2)} as const;\n\nexport type Fixtures = typeof fixtures;\n`);
}
put("content/copy.json", JSON.stringify(copyJson, null, 2) + "\n");
if (unusedCss.length) put("_proto/unused.css", `/* Rules from ${basename(SRC)} that match no static element. Often markup a script builds. */\n${unusedCss.join("\n")}\n`);

// markup bytes kept
R.bytes.markupKept = base.nodes.reduce((x, n) => x + serializeRaw(n).length, 0);

// ---------- 10. CONVERT.md ----------
const lineCount = (s) => (typeof s === "string" ? s.split("\n").length - 1 : 0);
const written = [...outFiles.entries()].filter(([p]) => /\.(tsx|ts|css)$/.test(p) && !p.startsWith("_proto"));
const linesByScript = written.reduce((a, [, s]) => a + lineCount(s), 0);
const copyLines = Object.values(comps).reduce((a, c) => a + (c.copy ? JSON.stringify(c.copy, null, 2).split("\n").length : 0), 0);
const b = R.bytes;
const carried = b.markupKept + b.cssKept + b.dataKept;
const left = b.scriptLeft + b.cssLeft + b.markupDropped;
const pct = carried + left ? Math.round((100 * carried) / (carried + left)) : 0;
const todoTotal = Object.values(R.todo).reduce((a, l) => a + l.length, 0);
const T = R.todo;
const sec = (title, list) => (list.length ? [`### ${title}`, ...list.map((x) => `- [ ] ${x}`), ""] : []);
const md = [
  `# CONVERT: ${FROM}`,
  ...(CTX?.notes?.length ? ["", ...CTX.notes.map((x) => `- Board: ${x}`)] : []),
  "",
  `Source: \`${SRC}\``,
  `Adapter: next-app-router. Target site: ${SITE ? `\`${SITE}\`` : "none given (token check skipped)"}.`,
  "",
  "## Measure",
  `- Prototype bytes carried by the script: ${carried} (markup ${b.markupKept}, CSS ${b.cssKept}, data ${b.dataKept}).`,
  `- Prototype bytes left for a model: ${Math.round(left)} (behaviour scripts ${b.scriptLeft}, CSS not placed ${Math.round(b.cssLeft)}, dropped state markup ${b.markupDropped}).`,
  `- Dropped by design, not counted: ${Math.round(b.cssByDesign)} B of page-level, dark-theme and font CSS.`,
  `- By script: about ${pct}% of the prototype's bytes. Lines written: ${linesByScript} TS/CSS lines plus ${copyLines} copy.json lines. Places to act: ${todoTotal}.`,
  "",
  "## Converted",
  `- Components: ${comps.map((c) => `\`components/${c.name}/${c.name}.tsx\`${c.states.size ? ` (state: ${[...c.states.values()].map((g) => g.values.join(" | ")).join("; ")})` : ""}`).join(", ")}.`,
  `- CSS Modules: ${comps.map((c) => `${c.name}.module.css (${cssOut.get(c).length} rules)`).join(", ")}. ${R.hexMapped} hex values matched a token exactly and now read it; ${R.fallbacksDropped} var() fallbacks dropped.`,
  `- Copy: ${R.copyCount} strings into \`content/copy.json\` under ${comps.filter((c) => c.copy).map((c) => `\`${c.key}\``).join(", ") || "nothing"}; ${R.literalCount} symbol-only text nodes (digits, punctuation) stayed inline.`,
  `- Assets: ${assetsOut.length ? assetsOut.join("; ") : "none"}.`,
  fixtures.length ? `- Fixtures: \`components/${base.name}/fixtures.ts\` from the data-proto-data block.` : "- Fixtures: no data-proto-data block.",
  "",
  "## Tokens",
  tokenNames.size ? (R.missingTokens.length ? `Missing from tokens.css: ${R.missingTokens.map((t) => `\`${t}\``).join(", ")}. Add them through brand.json or pick existing ones.` : `All ${R.tokensUsed.size} --t-* tokens used exist in tokens.css.`) : "Not checked: no --site given.",
  localVars.length ? `Local variables still in the CSS (component-level, not tokens): ${localVars.map((v) => `\`${v}\``).join(", ")}.` : "",
  "",
  "## Stripped",
  ...[...new Set(R.stripped)].map((s) => `- ${s}`),
  ...R.scripts.map((s) => `- script saved to \`${s.file}\` (${s.bytes} B) for reference`),
  R.protoOnlyRules ? `- ${R.protoOnlyRules} CSS rules that styled only prototype-only elements` : "",
  R.darkRules ? `- ${R.darkRules} dark-theme rules (light only for now; tokens.css carries the dark values)` : "",
  "",
  "## Where a model must act",
  "Work from the skeleton, the prototype file and this list. Tick each box.",
  "",
  ...sec("State", T.state),
  ...sec("Data wiring", T.data),
  ...sec("Server or client", T.client),
  ...sec("Forms and validation", T.forms),
  ...sec("Accessibility", T.a11y),
  ...sec("CSS", T.css),
  ...sec("Assets", T.assets),
  ...sec("Links", T.links),
  ...sec("Component split", T.split),
  ...sec("Routing and metadata", T.routing),
  ...sec("Prototype contract (fix in proto-board next round)", T.contract),
].filter((l, i, a) => !(l === "" && a[i - 1] === "")).join("\n");
put(CTX ? CTX.report : "CONVERT.md", md + "\n");

for (const [rel, content] of outFiles) {
  const p = join(OUT, rel);
  if (!p.startsWith(OUT + "/")) throw new Error(`refusing to write outside --out: ${rel}`);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, content);
}
console.log(`convert: ${comps.length} component(s), ${R.copyCount} copy strings, ${assetsOut.length} assets -> ${relative(process.cwd(), OUT) || "."}`);
console.log(`convert: ~${pct}% by script; ${todoTotal} places to act; missing tokens: ${R.missingTokens.length}. See CONVERT.md`);
