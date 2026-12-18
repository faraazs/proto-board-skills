#!/usr/bin/env node
// proto-to-code visual check: render two pages (prototype file, built page or URL) in headless Chrome at each
// width, with animations frozen and fonts loaded; compare pixels and structure. Exit 0 = match, 1 = mismatch, 2 = error.
// Usage: node visual-check.mjs <a> <b> --out <dir> [--widths 375,1440] [--threshold 0.01] [--tile 0.05] [--tolerance 24]
// Fails when more than --threshold of all pixels differ, or more than --tile of any 32 px square does
// (so a small recoloured button still fails on a long page).
//        [--scope <css selector>] [--allow-net]
// Chrome: $CHROME_PATH, else ~/.claude/bin/headless-chrome. Writes screenshots and the Chrome profile under --out only.
// By default every request outside file:, data:, blob:, localhost and 127.0.0.1 is blocked (--allow-net lifts it).
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { resolve, join } from "node:path";
import { homedir } from "node:os";
import { pathToFileURL } from "node:url";
import { inflateSync, deflateSync } from "node:zlib";

const argv = process.argv.slice(2);
const opt = { widths: [375, 1440], threshold: 0.01, tile: 0.05, tolerance: 24, net: false, scope: null };
const pos = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === "--out") opt.out = argv[++i];
  else if (a === "--widths") opt.widths = argv[++i].split(",").map(Number);
  else if (a === "--threshold") opt.threshold = Number(argv[++i]);
  else if (a === "--tolerance") opt.tolerance = Number(argv[++i]);
  else if (a === "--tile") opt.tile = Number(argv[++i]);
  else if (a === "--scope") opt.scope = argv[++i];
  else if (a === "--allow-net") opt.net = true;
  else if (a === "-h" || a === "--help") { usage(); process.exit(0); }
  else pos.push(a);
}
function usage() { console.log("usage: node visual-check.mjs <a> <b> --out <dir> [--widths 375,1440] [--threshold 0.01] [--tile 0.05] [--scope sel] [--allow-net]"); }
if (pos.length !== 2 || !opt.out) { usage(); process.exit(2); }
const OUT = resolve(opt.out);
mkdirSync(OUT, { recursive: true });
const toUrl = (s) => (/^(https?|file):/.test(s) ? s : pathToFileURL(resolve(s)).href);
const pages = pos.map(toUrl);
const LOCAL = /^(file|data|blob|about):|^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\//;

// ---------- PNG decode / encode (8-bit RGB or RGBA, not interlaced: what Chrome writes) ----------
function crcTable() { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; }
const CRC = crcTable();
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function decodePng(buf) {
  let i = 8, w, h, depth, type, interlace; const idat = [];
  while (i < buf.length) {
    const len = buf.readUInt32BE(i), kind = buf.toString("ascii", i + 4, i + 8), data = buf.subarray(i + 8, i + 8 + len);
    if (kind === "IHDR") { w = data.readUInt32BE(0); h = data.readUInt32BE(4); depth = data[8]; type = data[9]; interlace = data[12]; }
    else if (kind === "IDAT") idat.push(data);
    else if (kind === "IEND") break;
    i += 12 + len;
  }
  if (depth !== 8 || (type !== 2 && type !== 6) || interlace) throw new Error(`unsupported PNG (depth ${depth}, type ${type}, interlace ${interlace})`);
  const bpp = type === 6 ? 4 : 3, stride = w * bpp, raw = inflateSync(Buffer.concat(idat));
  const px = Buffer.alloc(w * h * 4), prev = Buffer.alloc(stride), cur = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? cur[x - bpp] : 0, b = prev[x], c = x >= bpp ? prev[x - bpp] : 0;
      let v = row[x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      cur[x] = v & 0xff;
    }
    for (let x = 0; x < w; x++) { const o = (y * w + x) * 4; px[o] = cur[x * bpp]; px[o + 1] = cur[x * bpp + 1]; px[o + 2] = cur[x * bpp + 2]; px[o + 3] = bpp === 4 ? cur[x * bpp + 3] : 255; }
    cur.copy(prev);
  }
  return { w, h, px };
}
function encodePng({ w, h, px }) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) px.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  const chunk = (kind, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const body = Buffer.concat([Buffer.from(kind, "ascii"), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(body)); return Buffer.concat([len, body, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
function diffImages(a, b, tol) {
  const w = Math.max(a.w, b.w), h = Math.max(a.h, b.h), px = Buffer.alloc(w * h * 4);
  let bad = 0;
  const T = 32, tw = Math.ceil(w / T), tiles = new Uint32Array(tw * Math.ceil(h / T));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4, inA = x < a.w && y < a.h, inB = x < b.w && y < b.h;
    const oa = (y * a.w + x) * 4, ob = (y * b.w + x) * 4;
    let differ = !(inA && inB);
    if (!differ) for (let k = 0; k < 3; k++) if (Math.abs(a.px[oa + k] - b.px[ob + k]) > tol) { differ = true; break; }
    if (differ) { bad++; tiles[Math.floor(y / T) * tw + Math.floor(x / T)]++; px[o] = 230; px[o + 1] = 0; px[o + 2] = 60; px[o + 3] = 255; }
    else { const g = 200 + (inA ? a.px[oa] : 0) / 5; px[o] = px[o + 1] = px[o + 2] = Math.min(255, g); px[o + 3] = 255; }
  }
  return { ratio: bad / (w * h), maxTile: Math.max(0, ...tiles) / (T * T), image: { w, h, px } };
}

// ---------- Chrome over the DevTools protocol ----------
const chromeBin = process.env.CHROME_PATH || join(homedir(), ".claude/bin/headless-chrome");
const profile = join(OUT, ".chrome-profile");
let chrome, ws, nextId = 1;
const waiting = new Map(), listeners = [];
async function launch() {
  chrome = spawn(chromeBin, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check",
    "--hide-scrollbars", "--force-color-profile=srgb", "--font-render-hinting=none", "--disable-extensions", "--mute-audio", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  const wsUrl = await new Promise((ok, fail) => {
    let err = "";
    const t = setTimeout(() => fail(new Error("Chrome did not start in 20 s")), 20000);
    chrome.stderr.on("data", (d) => { err += d; const m = /DevTools listening on (ws:\/\/\S+)/.exec(err); if (m) { clearTimeout(t); ok(m[1]); } });
    chrome.on("exit", (code) => { clearTimeout(t); fail(new Error(`Chrome exited (${code}): ${err.slice(-300)}`)); });
  });
  ws = new WebSocket(wsUrl);
  await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = () => fail(new Error("could not reach Chrome's DevTools socket")); });
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && waiting.has(m.id)) { const { ok, fail } = waiting.get(m.id); waiting.delete(m.id); m.error ? fail(new Error(m.error.message)) : ok(m.result); }
    else for (const l of listeners) l(m);
  };
}
const send = (method, params = {}, sessionId) => new Promise((ok, fail) => { const id = nextId++; waiting.set(id, { ok, fail }); ws.send(JSON.stringify({ id, method, params, sessionId })); });
const once = (method, sessionId, ms = 30000) => new Promise((ok, fail) => {
  const t = setTimeout(() => { listeners.splice(listeners.indexOf(l), 1); fail(new Error(`timed out waiting for ${method}`)); }, ms);
  const l = (m) => { if (m.method === method && m.sessionId === sessionId) { clearTimeout(t); listeners.splice(listeners.indexOf(l), 1); ok(m.params); } };
  listeners.push(l);
});
async function shutdown() {
  try { if (ws?.readyState === 1) await Promise.race([send("Browser.close"), new Promise((r) => setTimeout(r, 1500))]); } catch { /* already closing */ }
  try { ws?.close(); } catch { /* closed */ }
  if (chrome && chrome.exitCode === null) { chrome.kill("SIGTERM"); await new Promise((r) => setTimeout(r, 500)); if (chrome.exitCode === null) chrome.kill("SIGKILL"); }
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* left for the OS */ }
}
process.on("SIGINT", () => shutdown().then(() => process.exit(2)));

const FREEZE = `*,*::before,*::after{animation-duration:0s!important;animation-delay:0s!important;animation-iteration-count:1!important;transition:none!important;caret-color:transparent!important;scroll-behavior:auto!important}`;
const PROBE = (scope) => `(async () => {
  const st = document.createElement("style"); st.textContent = ${JSON.stringify(FREEZE)}; document.head.appendChild(st);
  for (const a of document.getAnimations()) { try { a.finish(); } catch { a.cancel(); } }
  await document.fonts.ready;
  await Promise.all([...document.images].map((i) => i.complete ? 0 : new Promise((r) => { i.onload = i.onerror = r; })));
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const root = ${scope ? `document.querySelector(${JSON.stringify(scope)}) || document.body` : "document.body"};
  const shown = (e) => { const s = getComputedStyle(e); return s.display !== "none" && s.visibility !== "hidden"; };
  const LAND = { header: "banner", nav: "navigation", main: "main", footer: "contentinfo", aside: "complementary", form: "form", search: "search" };
  const ROLES = new Set(["banner", "navigation", "main", "contentinfo", "complementary", "form", "region", "search"]);
  const all = [root, ...root.querySelectorAll("*")].filter((e) => e.nodeType === 1);
  const landmarks = all.filter(shown).map((e) => e.getAttribute("role") || LAND[e.localName] || (e.localName === "section" && (e.hasAttribute("aria-label") || e.hasAttribute("aria-labelledby")) ? "region" : null)).filter((r) => r && ROLES.has(r));
  const headings = all.filter((e) => /^h[1-6]$/.test(e.localName) && shown(e)).map((e) => e.localName + " " + e.textContent.trim().replace(/\\s+/g, " ").slice(0, 60));
  const parts = all.filter((e) => e.hasAttribute("data-part")).map((e) => e.getAttribute("data-part"));
  const height = Math.ceil(Math.max(document.documentElement.scrollHeight, document.body.scrollHeight));
  return JSON.stringify({ landmarks, headings, parts, height });
})()`;

async function capture(url, width, tag) {
  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  const blocked = new Set();
  try {
    await send("Page.enable", {}, sessionId);
    await send("Runtime.enable", {}, sessionId);
    if (!opt.net) {
      await send("Fetch.enable", { patterns: [{ urlPattern: "*" }] }, sessionId);
      listeners.push((m) => {
        if (m.method !== "Fetch.requestPaused" || m.sessionId !== sessionId) return;
        const u = m.params.request.url;
        const same = /^https?:/.test(url) && new URL(u).origin === new URL(url).origin;
        if (LOCAL.test(u) || same) send("Fetch.continueRequest", { requestId: m.params.requestId }, sessionId).catch(() => {});
        else { blocked.add(new URL(u).host); send("Fetch.failRequest", { requestId: m.params.requestId, errorReason: "BlockedByClient" }, sessionId).catch(() => {}); }
      });
    }
    await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }, { name: "prefers-color-scheme", value: "light" }] }, sessionId);
    await send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 768 }, sessionId);
    const loaded = once("Page.loadEventFired", sessionId);
    const nav = await send("Page.navigate", { url }, sessionId);
    if (nav.errorText) throw new Error(`${url}: ${nav.errorText}`);
    await loaded;
    const probe = await send("Runtime.evaluate", { expression: PROBE(opt.scope), awaitPromise: true, returnByValue: true }, sessionId);
    if (probe.exceptionDetails) throw new Error(`probe failed on ${url}: ${probe.exceptionDetails.text}`);
    const info = JSON.parse(probe.result.value);
    const height = Math.min(Math.max(info.height, 1), 12000);
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 768 }, sessionId);
    await send("Runtime.evaluate", { expression: "new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))", awaitPromise: true }, sessionId);
    const shot = await send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width, height, scale: 1 } }, sessionId);
    const png = Buffer.from(shot.data, "base64");
    writeFileSync(join(OUT, `${width}-${tag}.png`), png);
    return { ...info, png, blocked: [...blocked] };
  } finally {
    await send("Target.closeTarget", { targetId }).catch(() => {});
  }
}
function listDiff(a, b) {
  const count = (l) => l.reduce((m, x) => m.set(x, (m.get(x) || 0) + 1), new Map());
  const ca = count(a), cb = count(b), miss = [], extra = [];
  for (const [k, n] of ca) for (let i = 0; i < n - (cb.get(k) || 0); i++) miss.push(k);
  for (const [k, n] of cb) for (let i = 0; i < n - (ca.get(k) || 0); i++) extra.push(k);
  const order = !miss.length && !extra.length && a.join("\u0000") !== b.join("\u0000");
  return { miss, extra, order };
}

let failed = false;
try {
  if (!existsSync(chromeBin)) throw new Error(`no Chrome at ${chromeBin}; set CHROME_PATH`);
  await launch();
  for (const width of opt.widths) {
    const A = await capture(pages[0], width, "a");
    const B = await capture(pages[1], width, "b");
    const d = diffImages(decodePng(A.png), decodePng(B.png), opt.tolerance);
    writeFileSync(join(OUT, `${width}-diff.png`), encodePng(d.image));
    const notes = [];
    const pixOk = d.ratio <= opt.threshold && d.maxTile <= opt.tile;
    notes.push(`pixels ${(d.ratio * 100).toFixed(2)}% differ (limit ${(opt.threshold * 100).toFixed(2)}%), worst 32px square ${Math.round(d.maxTile * 100)}% (limit ${Math.round(opt.tile * 100)}%)${A.height !== B.height ? `, heights ${A.height} vs ${B.height}` : ""}`);
    let structOk = true;
    for (const key of ["parts", "headings", "landmarks"]) {
      const r = listDiff(A[key], B[key]);
      if (r.miss.length) { structOk = false; notes.push(`${key} missing in b: ${r.miss.slice(0, 8).join(", ")}`); }
      if (r.extra.length) { structOk = false; notes.push(`${key} only in b: ${r.extra.slice(0, 8).join(", ")}`); }
      if (r.order) { structOk = false; notes.push(`${key} in a different order`); }
    }
    const blocked = [...new Set([...A.blocked, ...B.blocked])];
    if (blocked.length) notes.push(`blocked hosts: ${blocked.join(", ")}`);
    const ok = pixOk && structOk;
    if (!ok) failed = true;
    console.log(`${width}px: ${ok ? "ok" : "FAIL"}; ${notes.join("; ")}`);
  }
  console.log(`visual-check: ${failed ? "FAIL" : "pass"}; screenshots and diffs in ${OUT}`);
} catch (e) {
  console.error(`visual-check: error: ${e.message}`);
  await shutdown();
  process.exit(2);
}
await shutdown();
process.exit(failed ? 1 : 0);
