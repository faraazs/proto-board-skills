/* Shared by the component page and the combined page (reference/components.md). Data is built into the page;
 * the artifact's database holds only drafts and sends. Values from the database are text, never markup. */
const PB = (() => {
  const $ = (s, el = document) => el.querySelector(s)
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c])
  const data = JSON.parse(document.getElementById("pb-data").textContent)
  const UNITS = new Set(["px", "em", "rem", "%", "deg", "ms", "s", "vw", "vh", "fr", "mm", "pt"])
  const cssVal = (p, v) => (p.type === "toggle" ? (v ? "1" : "0") : p.type === "text" ? `"${String(v).replace(/[\u0000-\u001f;{}<>"\\]/g, "").replace(/\/\*/g, "/\\2a ").replace(/\*\//g, "*\\2f ")}"` : typeof v === "string" ? v.replace(/[;{}<>"'\\]/g, "") : UNITS.has(p.unit) ? `${v}${p.unit}` : `${v}`)
  const theme = { v: data.theme === "dark" ? "dark" : "light" }   // light by default (board.json "theme"); the Theme switch still shows dark
  document.documentElement.dataset.theme = theme.v
  const frames = new Set()

  // A variant in a frame: drawn at its own width and scaled to the box, so phone and desktop read at true layout.
  // fitH (optional): a function giving the most height the frame may take; the frame then scales to fit both.
  function frame(src, [w, h], title, fitH) {
    const box = document.createElement("div"); box.className = "frame"; box.style.width = `min(100%, ${w}px)`; box.style.marginInline = "auto"
    const f = document.createElement("iframe"); f.src = src; f.title = title; f.loading = "lazy"; f.width = w; f.height = h
    f.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms")   // a form works; NO_FORM_OUT (pb.mjs), in the variant, keeps it from going anywhere
    box.append(f)
    const host = () => (fitH ? box.parentElement : box)
    const fit = () => { const el = host(); if (!el) return; const s = Math.min(1, el.clientWidth / w || 1, fitH ? fitH() / h : 1); f.style.transform = `scale(${s})`; box.style.height = `${Math.round(h * s)}px`; if (fitH) box.style.width = `${Math.round(w * s)}px` }
    requestAnimationFrame(() => { const el = host(); if (el) new ResizeObserver(fit).observe(el); fit() })
    f.addEventListener("load", () => { post(f, { type: "pb:theme", theme: theme.v }); if (PB.msg) post(f, PB.msg) })
    frames.add(f); return box
  }
  function post(f, msg) { try { f.contentWindow && f.contentWindow.postMessage(msg, "*") } catch {} }
  function broadcast(msg) { for (const f of frames) if (f.isConnected) post(f, msg); else frames.delete(f) }
  function setTheme(v) { theme.v = v; document.documentElement.dataset.theme = v; broadcast({ type: "pb:theme", theme: v }) }

  function seg(label, opts, cur, on) {
    const wrap = document.createElement("span"); wrap.className = "bar"
    wrap.innerHTML = `<span class="lbl">${esc(label)}</span><span class="seg" role="group" aria-label="${esc(label)}">${opts.map(([v, t]) => `<button type="button" data-v="${esc(v)}" aria-pressed="${v === cur}">${esc(t)}</button>`).join("")}</span>`
    wrap.addEventListener("click", (e) => { const b = e.target.closest("button[data-v]"); if (!b) return; wrap.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x === b))); on(b.dataset.v) })
    return wrap
  }

  // UI icons: Tabler Icons, outline (MIT; assets/tabler, with its LICENSE). The one way the page draws a glyph.
  // window.PB_ICONS, from the project's brand.json uiIcons, sets the stroke and can point a name at another icon.
  const ICON_PATHS = { check: '<path d="M5 12l5 5l10 -10"/>', close: '<path d="M18 6l-12 12"/><path d="M6 6l12 12"/>', back: '<path d="M15 6l-6 6l6 6"/>', forward: '<path d="M9 6l6 6l-6 6"/>', expand: '<path d="M6 9l6 6l6 -6"/>', minus: '<path d="M5 12l14 0"/>', plus: '<path d="M12 5l0 14"/><path d="M5 12l14 0"/>',
    maximize: '<path d="M4 8v-2a2 2 0 0 1 2 -2h2"/><path d="M4 16v2a2 2 0 0 0 2 2h2"/><path d="M16 4h2a2 2 0 0 1 2 2v2"/><path d="M16 20h2a2 2 0 0 0 2 -2v-2"/>', spacing: '<path d="M4 4h16v16h-16z"/><path d="M8 8h8v8h-8z"/>', arrange: '<path d="M18 9l3 3l-3 3"/><path d="M15 12h6"/><path d="M6 9l-3 3l3 3"/><path d="M3 12h6"/><path d="M9 18l3 3l3 -3"/><path d="M12 15v6"/><path d="M15 6l-3 -3l-3 3"/><path d="M12 3v6"/>',
    inputs: '<path d="M4 6l8 0"/><path d="M16 6l4 0"/><path d="M14 4v4"/><path d="M4 12l2 0"/><path d="M10 12l10 0"/><path d="M8 10v4"/><path d="M4 18l11 0"/><path d="M19 18l1 0"/><path d="M17 16v4"/>', view: '<path d="M10 12a2 2 0 1 0 4 0a2 2 0 0 0 -4 0"/><path d="M21 12c-2.4 4 -5.4 6 -9 6c-3.6 0 -6.6 -2 -9 -6c2.4 -4 5.4 -6 9 -6c3.6 0 6.6 2 9 6"/>',
    changes: '<path d="M12 8l0 4l2 2"/><path d="M3.05 11a9 9 0 1 1 .5 4m-.5 5v-5h5"/>', undo: '<path d="M9 14l-4 -4l4 -4"/><path d="M5 10h11a4 4 0 1 1 0 8h-1"/>', product: '<path d="M9 3h6"/><path d="M10 3v5l-4 9a2 2 0 0 0 2 3h8a2 2 0 0 0 2 -3l-4 -9v-5"/>', select: '<path d="M3 3l7.07 16.97l2.51 -7.39l7.39 -2.51l-16.97 -7.07"/><path d="M13 13l6 6"/>' }
  function icon(name, size) {
    const I = window.PB_ICONS || {}, d = (I.paths && I.paths[name]) || ICON_PATHS[name] || "", s = size || 16
    return `<svg class="ic" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${+I.stroke || 2}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`
  }
  // New text from elsewhere into a field someone may be typing in. The caret stays in its own paragraph, after the same
  // words; someone who hasn't written yet gets a paragraph of their own, not a place in the middle of another's.
  function syncText(ta, v) {
    if (ta.value === v || ta.value.trimEnd() === v) return; if (document.activeElement !== ta) { ta.value = v; return }
    const was = ta.value, a = ta.selectionStart, i = a < 2 ? -1 : was.lastIndexOf("\n\n", a - 2), k = i < 0 ? 0 : i + 2, e = was.indexOf("\n\n", a), mine = was.slice(k, e < 0 ? was.length : e), pre = was.slice(k, a)
    if (!mine.trim()) { ta.value = v ? v.trimEnd() + "\n\n" : ""; ta.setSelectionRange(ta.value.length, ta.value.length); return }
    let at = -1, from = 0; for (const p of v.split("\n\n")) { if (pre && p.startsWith(pre)) { at = from + (pre === mine ? p.length : pre.length); if (p === mine) break } from += p.length + 2 }
    ta.value = v; at = at < 0 ? Math.min(a, v.length) : at; ta.setSelectionRange(at, at)
  }
  function noteField(legend, placeholder, value, onInput) {
    const fs = document.createElement("fieldset"); fs.className = "field"
    fs.innerHTML = `<legend>${esc(legend)}</legend><textarea rows="2" placeholder="${esc(placeholder)}"></textarea><span class="check" aria-hidden="true">${icon("check")}</span>`
    const ta = fs.querySelector("textarea"); ta.value = value || ""; fs.classList.toggle("filled", !!ta.value.trim())
    ta.addEventListener("input", () => { fs.classList.toggle("filled", !!ta.value.trim()); onInput(ta.value) })
    return { el: fs, set: (v) => { if (document.activeElement !== ta) { ta.value = v || ""; fs.classList.toggle("filled", !!ta.value.trim()) } }, sync: (v) => { syncText(ta, v || ""); fs.classList.toggle("filled", !!ta.value.trim()) } }
  }

  // One document, saved by the tuner's rules: 800 ms after changes settle, one write at a time, only when it differs
  // from the last save, and nothing until the first read has answered from the server.
  // Key order differs between what the page writes and what the database returns, so compare with sorted keys:
  // otherwise every save comes back looking like someone else's change.
  const canonJ = (o) => JSON.stringify(o, (k, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((x) => [x, v[x]])) : v))
  // A failed or unanswered write is kept and tried again, and onSave says so: "" saved, "saving", "failed". Leaving the
  // page writes at once instead of waiting out the 800 ms, and this device keeps its own copy until the write lands.
  // each: pass on every answer from the database, not only news; the caller merges (ledger).
  const local = { get(k) { try { return JSON.parse(localStorage.getItem(k) || "null") } catch { return null } }, set(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); return true } catch { return false } } }
  const leaving = new Set()
  addEventListener("pagehide", () => leaving.forEach((f) => f())); document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") leaving.forEach((f) => f()) })
  // A refusal that trying again can't change, and the loss of the store for as long as this page is open (the db's own codes)
  const NEVER = new Set(["invalid_argument", "quota_exceeded", "transform_error"]), GONE = new Set(["revoked", "not_granted", "capability_disabled", "capability_removed"])
  function store(db, path, { onRemote, onState = () => {}, onSave = () => {}, each, scope }) {
    let ready = false, last = null, timer = null, busy = 0, turn = 0, pending = null, tries = 0, stuck = false, lost = false
    const key = "pb:" + (scope || location.pathname) + ":" + path, spare = key + ":unsaved", asJ = (d) => canonJ(each && d ? { ...d, at: 0 } : d)
    const slow = setTimeout(() => { if (ready) return; onState("Still reading saved changes…"); if (pending) onSave("failed") }, 10000)
    function flush() {
      clearTimeout(timer); if (!pending || busy || !ready || stuck || lost) return
      const snap = asJ(pending); if (snap === last) { pending = null; local.set(spare, null); return onSave("") }
      const body = pending, me = (busy = ++turn); pending = null
      let late = null
      const done = (err) => {
        if (me !== busy) return; busy = 0; clearTimeout(late)
        if (!err) { last = snap; tries = 0; if (!pending) { local.set(spare, null); onState("Saved."); onSave("") } return flush() }
        pending ||= body; onState("Not saved: " + (err.message || err)); lost ||= GONE.has(err.code); stuck = lost || NEVER.has(err.code); onSave(stuck ? "stuck" : "failed"); clearTimeout(timer); tries++; if (!stuck) timer = setTimeout(flush, Math.min(30000, 500 * 2 ** tries))
      }
      if (!db) return done(local.set(key, body) ? null : new Error("this browser keeps nothing"))
      late = setTimeout(() => done(new Error("no answer")), 12000)
      let p; try { p = db.doc(path).set(body) } catch (e) { p = Promise.reject(e) }
      p.then(() => done(), (e) => done(e || new Error("failed")))
    }
    leaving.add(flush); addEventListener("online", flush)
    function first(d) {   // what this device still had to save, if it is the newer one
      if (each) return d; const mine = local.get(spare); if (pending || !mine || !mine.at || (d && d.at >= mine.at)) return d
      pending = mine; return mine
    }
    let again = 0
    const listen = () => db.doc(path).onSnapshot((s) => {
      const meta = s.metadata || {}; if (meta.fromCache && !ready) return
      const start = !ready; if (start) { ready = true; clearTimeout(slow); onState("") }
      let d = s.exists ? JSON.parse(JSON.stringify(s.data())) : null; const j = d ? asJ(d) : null
      if (each) { if (!meta.fromCache && !meta.hasPendingWrites) { if (!busy) last = j; onRemote(d) } }
      else if (start || (j !== last && !pending && !busy)) { last = j; if (start) d = first(d); onRemote(d) } // while a save is queued or in flight the page is newer
      if (start || tries === 0) flush()
    }, (e) => { onState("Can't read saved changes: " + (e.message || e)); const code = (e || {}).code; if (GONE.has(code)) { lost = true; onSave("stuck") } else { if (pending) onSave("failed"); if (!NEVER.has(code)) setTimeout(listen, Math.min(60000, 2000 * 2 ** again++)) } })
    if (db) listen()
    else { ready = true; clearTimeout(slow); const d = local.get(key) || local.get("pb:" + location.pathname + ":" + path); last = d ? asJ(d) : null; setTimeout(() => onRemote(first(d)), 0) }
    // again: not an edit, only this copy told once more. After a refusal only an edit is worth another try
    return { save(body, again) { pending = body; if (!each) local.set(spare, body); if (lost) return onSave("stuck"); if (stuck && again) return; onState("Saving…"); if (!stuck && (!again || !tries)) onSave(tries ? "failed" : "saving"); stuck = false; if (!tries || !again) { clearTimeout(timer); timer = setTimeout(flush, tries ? 2000 : 800) } }, flush, get ready() { return ready } }
  }

  // The draft as a ledger: each entry (a note, a part note, a change, the pick…) carries a stamp, so two tabs, two
  // devices or a late answer can never write over each other's words. v[id] = {at, c: {<tab>: edits}, h, x}; c says which
  // edits a version already knows. A version that knows the other's replaces it; two that don't know each other are both
  // kept (text is joined). An id with a stamp and no entry was deleted or sent; h holds short hashes of words taken away.
  // An id names its round (n:A@3), so a note is the same entry wherever a page shows it, on its own round or a later one.
  // x is the hash of the contents the stamp was written for: when it doesn't match, a page from before stamps wrote them.
  function ledger(round) {
    const me = Math.random().toString(36).slice(2, 7), DAYS = 60 * 864e5, copy = (x) => JSON.parse(JSON.stringify(x)); let v = {}, prev = new Map(), clock = 0
    const ONE = ["readiness", "readinessSent", "extra"], isText = (id) => /^(n:|p:|extra$)/.test(id), words = (x) => (x && typeof x === "object" ? x.note || "" : String(x ?? ""))
    const withWords = (x, t) => (x && typeof x === "object" ? { ...x, note: t } : t)
    const hash = (t) => { let a = 5381, b = 52711; for (let i = 0; i < t.length; i++) { a = (a * 33) ^ t.charCodeAt(i); b = (b * 31) ^ t.charCodeAt(i) } return (a >>> 0).toString(36) + (b >>> 0).toString(36) }
    const whole = (x) => hash(canonJ(x)), said = (id, x) => (isText(id) ? hash(words(x).trim()) : whole(x))
    // where an entry sits in a draft of round R. Notes on a variant and picks from another round are listed among the
    // parts as "A:round 2" ("A:round 2:pick"), and its changes as "r2|<key>"; they are no longer drawn, only listed and sent.
    const old = (l, r, note) => ({ variant: l, part: "", label: "Variant", path: "", text: "", round: r, note })
    const OLD = /^(.*):round (\d+)(:pick)?$/, plain = (p, k) => { const m = OLD.exec(k), simple = old(m[1], +m[2], p.note); return canonJ(p) === canonJ(simple) && (!m[3] || p.note === "Picked") ? (m[3] ? m[1] : p.note) : p }
    const partId = (k) => { const m = OLD.exec(k); return !m ? "p:" + k : m[3] ? `pick@${m[2]}` : `n:${m[1]}@${m[2]}` }
    const split = (id) => { const i = id.lastIndexOf("@"); return [id.slice(id.indexOf(":") + 1, i), +id.slice(i + 1)] }
    const tweakKey = (id) => { const [k, r] = split(id); return r === round ? k : `r${r}|${k}` }
    function list(d, R = round) {
      const m = new Map(); for (const k of ONE) if (d[k]) m.set(k, d[k]); if (d.pick) m.set(`pick@${R}`, d.pick)
      for (const [l, t] of Object.entries(d.notes || {})) if (String(t || "").trim()) m.set(`n:${l}@${R}`, t)
      for (const [k, p] of Object.entries(d.parts || {})) if (p) m.set(partId(k), OLD.test(k) ? plain(p, k) : p.round ? p : { ...p, round: R })
      for (const [k, t] of Object.entries(d.tweaks || {})) if (t) { const o = /^r(\d+)\|(.*)$/s.exec(k); m.set(o ? `t:${o[2]}@${o[1]}` : `t:${k}@${+t.round || R}`, t) }
      return m
    }
    function put(id, x) {
      const d = api.draft; if (ONE.includes(id)) { d[id] = x ?? (id === "extra" ? "" : null); return }
      if (id[0] === "t") { const k = tweakKey(id); delete d.tweaks[k]; if (x !== undefined) d.tweaks[k] = x; return }
      if (id.startsWith("p:")) { delete d.parts[id.slice(2)]; if (x !== undefined) d.parts[id.slice(2)] = x; return }
      const pick = id.startsWith("pick@"), [l, r] = pick ? ["", +id.slice(5)] : split(id)
      if (r === round) { if (pick) d.pick = x === undefined ? null : typeof x === "object" ? x.variant : x; else if (x === undefined) delete d.notes[l]; else d.notes[l] = words(x); return }
      for (const k of Object.keys(d.parts)) if (partId(k) === id) delete d.parts[k]
      if (x === undefined) return; const at = pick ? (typeof x === "object" ? x.variant : x) : l
      d.parts[`${at}:round ${r}${pick ? ":pick" : ""}`] = typeof x === "object" ? x : old(at, r, pick ? "Picked" : x)
    }
    const knows = (a, b) => Object.entries(b).every(([k, n]) => (a[k] || 0) >= n), union = (a, b) => { const c = { ...a }; for (const [k, n] of Object.entries(b)) c[k] = Math.max(c[k] || 0, n); return c }
    const hashes = (...l) => { const h = [...new Set(l.flat().filter(Boolean))].sort().slice(-24); return h.length ? { h } : {} }
    // Both texts, once each: a paragraph that is the beginning of one on the other side was caught mid-typing, and goes
    function join(x, y) {
      const a = String(x), b = String(y); if (a === b || a.includes(b)) return a; if (b.includes(a)) return b
      const ys = b.split("\n\n"), used = new Set(), res = a.split("\n\n").map((p) => { const i = ys.findIndex((q, k) => !used.has(k) && q.startsWith(p)); if (i < 0 || !p) return p; used.add(i); return ys[i] })
      return [...res, ...ys.filter((q, i) => !used.has(i) && !res.some((p) => p.startsWith(q)))].join("\n\n")
    }
    // The one rule for what is kept: an entry, always; the stamp of one that's gone, for 60 days. Saving and merging both
    // ask it, so a copy that leaves an old stamp out is never taken for one that's behind.
    const live = (s, has) => has || (!!s && s.at > Date.now() - DAYS)
    const note = () => (prev = new Map([...list(api.draft)].map(([k, x]) => [k, canonJ(x)])))
    const bump = (s) => { clock = Math.max(Date.now(), clock + 1); const c = (s || {}).c || {}; return { at: clock, c: { ...c, [me]: (c[me] || 0) + 1 } } }
    const api = {
      draft: null, join, partId, tweakKey,
      // after any change to the draft: stamp what differs since the last call
      stamp() {
        const now = list(api.draft); for (const id of new Set([...now.keys(), ...prev.keys()])) { const was = prev.get(id); if (canonJ(now.get(id)) === was) continue
          v[id] = { ...bump(v[id]), ...hashes((v[id] || {}).h, was !== undefined && (!now.has(id) || !isText(id)) ? said(id, JSON.parse(was)) : null) } }
        note()
      },
      doc() { const has = list(api.draft); return copy({ ...api.draft, round, v: Object.fromEntries(Object.entries(v).filter(([id, s]) => live(s, has.has(id))).map(([id, s]) => [id, has.has(id) ? { ...s, x: whole(has.get(id)) } : s])), at: new Date().toISOString() }) },
      // takes in another copy of the draft. ids: what changed here. behind: that copy lacks something this one has
      merge(doc) {
        if (!doc) return { ids: [], behind: Object.keys(v).some((id) => live(v[id], list(api.draft).has(id))) }
        const mine = list(api.draft), theirs = list(copy(doc), +doc.round || round), tv = doc.v || {}, ids = []; let behind = false
        for (const id of new Set([...mine.keys(), ...Object.keys(v), ...theirs.keys(), ...Object.keys(tv)])) {
          const a = v[id], x = mine.get(id), y = theirs.get(id); let b = tv[id], to = x, s = a
          if (b && (y === undefined ? !!b.x : b.x !== whole(y))) b = null
          if (!b) {   // no stamp for these contents: a page from before stamps wrote them, or never had them
            if (y === undefined) { behind ||= live(a, x !== undefined); continue }
            const h = said(id, y); if (x !== undefined && said(id, x) === h) continue
            if (a && (a.h || []).includes(h)) { behind = true; continue }   // words already taken away, or taken in, here
            to = x === undefined || !isText(id) ? y : withWords(x, join(words(x), words(y))); s = { ...(a ? bump(a) : { at: Date.parse(doc.at) || 0, c: {} }), ...hashes((a || {}).h, a ? h : null) }; behind ||= !!a
          } else {
            const { x: _, ...t } = copy(b); s = t
            if (!a) to = y
            else { const ab = knows(a.c, b.c), ba = knows(b.c, a.c), more = hashes(a.h, b.h)
              if (ab && ba) { if (canonJ(x) === canonJ(y)) continue; if (canonJ(x ?? "") > canonJ(y ?? "")) { behind = true; continue } to = y }
              else if (ab) { behind ||= live(a, x !== undefined); continue }
              else if (ba) { to = y; s = { ...t, ...more } }
              else { const late = a.at > b.at || (a.at === b.at && canonJ(x ?? "") > canonJ(y ?? "")), [o, n] = late ? [y, x] : [x, y]
                to = n === undefined ? o : n; if (isText(id) && o !== undefined && n !== undefined) to = withWords(n, join(words(o), words(n)))
                s = { at: Math.max(a.at, b.at), c: union(a.c, b.c), ...more }; behind = true } }
          }
          v[id] = s; clock = Math.max(clock, s.at || 0); if (canonJ(x) !== canonJ(to)) { ids.push(id); put(id, to) }
        }
        for (const [id, s] of Object.entries(v)) if (!live(s, mine.has(id) || ids.includes(id))) delete v[id]
        if (ids.some((id) => id[0] === "t")) { const of = new Map([...list(api.draft).keys()].filter((id) => id[0] === "t").map((id) => [tweakKey(id), (v[id] || {}).at || 0])); api.draft.tweaks = Object.fromEntries(Object.entries(api.draft.tweaks).map((e, i) => [e, i]).sort(([a, i], [b, j]) => (of.get(a[0]) || 0) - (of.get(b[0]) || 0) || i - j).map(([e]) => e)) }   // the newest change is the last rule
        note(); return { ids, behind }
      },
      // what a send takes: each id with the version it carried
      take: (ids) => Object.fromEntries(ids.map((id) => [id, { ...((v[id] || {}).c || {}) }])),
      same: (id, c) => { const n = (v[id] || {}).c || {}; return knows(n, c) && knows(c, n) },
      at: (id) => (v[id] || {}).at || 0, list: () => list(api.draft), put,
    }
    return api
  }

  // The send dock: a count of what's unsent, a sheet listing it, and one write of a sends/<id> document.
  // bar (a component page): a fixed strip that always says what is unsent and where the last send is, in one place and
  // one size. bar = {lines(): [what's unsent, the send], again(): the last try failed, extra: {get, set}, send()}
  function dock({ count, rows, buildSend, afterSend, who, bar }) {
    const el = document.createElement("div"); el.id = "dock"; if (bar) el.className = "has-bar"
    const fabHTML = `<button type="button" class="fab" aria-expanded="false"><span class="t">${bar ? "Send" : `Send to ${esc(who)}`}</span><span class="n">0</span></button>`
    el.innerHTML = `<form class="sheet enter" hidden><h3></h3><ul></ul><fieldset class="field"><legend>Anything else</legend><textarea rows="2" placeholder="Optional, e.g. Try a heavier stroke too"></textarea><span class="check" aria-hidden="true">${icon("check")}</span></fieldset><div class="acts"><button type="button" class="btn quiet" data-a="cancel">Cancel</button><button type="submit" class="btn on">Send</button></div></form><p class="dock-msg" role="status" hidden></p>${bar ? `<div class="send-bar"><p class="st" role="status"><b></b><span></span></p>${fabHTML}</div>` : fabHTML}`
    document.body.append(el)
    const sheet = $("form", el), fab = $(".fab", el), msg = $(".dock-msg", el), ta = $("textarea", el), fld = $(".field", el)
    ta.addEventListener("input", () => { fld.classList.toggle("filled", !!ta.value.trim()); if (bar) { bar.extra.set(ta.value); list() } })
    let open = false, msgTimer = null
    const say = (t, ms = 9000) => { msg.textContent = t; msg.hidden = !t; if (t) msg.classList.add("enter"); clearTimeout(msgTimer); if (t && ms) msgTimer = setTimeout(() => { msg.hidden = true; refresh() }, ms); refresh() }
    msg.addEventListener("click", () => { msg.hidden = true; refresh() })
    const text = (n, t) => { if (n.textContent !== t) n.textContent = t }
    function refresh() {
      const n = count(); text($(".n", fab), String(n))
      if (!bar) { fab.hidden = !n && !open; el.hidden = fab.hidden && msg.hidden && sheet.hidden; return }
      const [a, b] = bar.lines(), again = bar.again(); text($(".st b", el), a); text($(".st span", el), b); $(".send-bar", el).classList.toggle("bad", again)
      text($(".t", fab), again ? "Try again" : "Send"); $(".n", fab).hidden = again; fab.disabled = !n && !again && !open
    }
    function list() { const r = rows(); $("h3", sheet).textContent = `Send ${r.length} update${r.length === 1 ? "" : "s"} to ${who}`; $("[type=submit]", sheet).disabled = !!bar && !r.length; $("ul", sheet).replaceChildren(...r.map(([a, b]) => { const li = document.createElement("li"); const x = document.createElement("b"); x.textContent = a; const y = document.createElement("span"); y.textContent = b; li.append(x, y); return li })) }
    function show(v) {
      open = v; sheet.hidden = !v; fab.setAttribute("aria-expanded", String(v))
      if (v) { if (bar) { ta.value = bar.extra.get(); fld.classList.toggle("filled", !!ta.value.trim()) } list(); ta.focus() }
      refresh()
    }
    const press = () => { if (bar && bar.again()) return bar.send(); show(!open) }
    fab.addEventListener("click", press)
    $("[data-a=cancel]", sheet).addEventListener("click", () => show(false))
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && open) show(false) })
    sheet.addEventListener("submit", async (e) => {
      e.preventDefault(); if (bar) { show(false); return bar.send() }
      const btn = $("[type=submit]", sheet); btn.disabled = true
      try { const r = await buildSend(ta.value.trim()); ta.value = ""; fld.classList.remove("filled"); show(false); afterSend(r); say(r.message, 0) }
      catch (err) { say("Not sent: " + (err.message || err)) }
      finally { btn.disabled = false }
    })
    return { refresh, say, open: () => (bar && bar.again() ? bar.send() : show(true)) }
  }
  // The part picker, shared with board.html (its copy must stay identical: review/tests/shared-sync.mjs checks).
  // A page runs it inside a variant frame as `(${partPicker})()`.
  function partPicker() {
    const ACC = "#2a49c4", SVG = "http://www.w3.org/2000/svg"; let hot = null, sel = null, chain = [], idx = -1, paused = false;
    const st = document.createElement("style");
    st.textContent = `[data-part]{outline:1px solid ${ACC}55;outline-offset:-1px}.pb-hot{outline:2px dashed ${ACC}!important;outline-offset:2px!important;cursor:pointer!important}.pb-sel{outline:2px solid ${ACC}!important;outline-offset:2px!important}html.pb-off [data-part]{outline:0}`;
    document.head.appendChild(st);
    const tag = document.createElement("div");
    tag.style.cssText = `position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;background:${ACC};color:#fff;font:600 12px/1 system-ui,sans-serif;padding:6px 8px;border-radius:6px;opacity:0;white-space:nowrap`;
    document.body.appendChild(tag);
    const box = (n) => n.getBoundingClientRect();
    const same = (a, b) => { const r = box(a), q = box(b); return Math.abs(r.left - q.left) < 1.5 && Math.abs(r.top - q.top) < 1.5 && Math.abs(r.width - q.width) < 1.5 && Math.abs(r.height - q.height) < 1.5; };
    const textOf = (n) => ((n.innerText ?? n.textContent) || "").replace(/\s+/g, " ").trim();   // a wrapper around the same words is the same part
    const ownText = (n) => [...n.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim());
    const meaningful = (n) => {                       // a piece worth selecting on its own
      if (n.hasAttribute("data-part")) return true;
      const r = box(n); if (r.width < 6 || r.height < 6) return false;
      if (n.namespaceURI === SVG) return n.localName === "svg" || n.localName === "text" || (n.localName === "g" && (n.hasAttribute("class") || n.hasAttribute("aria-label")));
      if (n.matches("a,button,label,input,select,textarea,img,picture,video,canvas,figure,table,tr,td,th,li,dt,dd,h1,h2,h3,h4,h5,h6,p,[role],[aria-label],[data-part-label],[id]")) return true;
      return ownText(n) || !!n.getAttribute("class");
    };
    const chainFor = (el) => {                        // outermost first; a wrapper the same size as its child counts once (a named one wins)
      const all = []; for (let n = el; n && n.nodeType === 1 && n !== document.body && n !== document.documentElement; n = n.parentElement) if (meaningful(n)) all.unshift(n);
      const out = []; for (const n of all) { const prev = out[out.length - 1];
        if (prev && (same(prev, n) || (!n.hasAttribute("data-part") && textOf(n) && textOf(n) === textOf(prev)))) { if (n.hasAttribute("data-part") && !prev.hasAttribute("data-part")) out[out.length - 1] = n; continue; }
        out.push(n); }
      return out;
    };
    const firstPick = (c) => {                        // nearest named part, else the nearest block at least 60×24
      for (let i = c.length - 1; i >= 0; i--) if (c[i].hasAttribute("data-part")) return i;
      for (let i = c.length - 1; i >= 0; i--) { const r = box(c[i]); if (r.width >= 60 && r.height >= 24) return i; }
      return c.length - 1;
    };
    const choose = (el, alt) => {                     // which element a click on el would select, and the chain it sits in
      if (!el || el.nodeType !== 1) return null; const c = chainFor(el); if (!c.length) return null;
      let i;
      if (alt) i = c.length - 1;
      else if (sel && c.includes(sel)) i = Math.min(c.indexOf(sel) + 1, c.length - 1);
      else if (sel && idx > 0 && c[idx - 1] === chain[idx - 1]) i = Math.min(idx, c.length - 1);   // a neighbour of the selected part: same level
      else i = firstPick(c);
      return { c, i };
    };
    const labelOf = (n) => n.getAttribute("data-part-label") || n.getAttribute("data-part") || n.getAttribute("aria-label") ||
      ((t) => t ? "“" + (t.length > 32 ? t.slice(0, 31) + "…" : t) + "”" : n.localName)(((n.innerText ?? n.textContent) || "").replace(/\s+/g, " ").trim());
    const pathOf = (n) => { const out = [];
      for (; n && n.nodeType === 1 && n !== document.body; n = n.parentElement) {
        let s = n.localName; if (n.id) { out.unshift(s + "#" + n.id); break; }
        const p = n.parentElement; const same = p ? [...p.children].filter((c) => c.localName === n.localName) : [];
        if (same.length > 1) s += ":nth-of-type(" + (same.indexOf(n) + 1) + ")"; out.unshift(s);
      } return out.join(" > "); };
    const place = (n) => { const r = box(n); tag.textContent = labelOf(n);
      tag.style.transform = `translate(${Math.max(4, Math.min(r.left, innerWidth - 160))}px,${Math.max(4, r.top - 28)}px)`; tag.style.opacity = 1; };
    const show = (n) => { if (hot === n) return; if (hot) hot.classList.remove("pb-hot"); hot = n;
      if (!n) { if (sel) place(sel); else tag.style.opacity = 0; return; } if (n !== sel) n.classList.add("pb-hot"); place(n); };
    const post = () => {
      if (sel) sel.classList.remove("pb-sel"); sel = chain[idx]; if (!sel) return; sel.classList.add("pb-sel"); sel.classList.remove("pb-hot"); place(sel);
      const named = chain.slice(0, idx + 1).filter((n, k) => k === idx || n.hasAttribute("data-part"));
      parent.postMessage({ pb: "part", part: sel.getAttribute("data-part") || "", label: labelOf(sel), path: pathOf(sel),
        text: ((sel.innerText ?? sel.textContent) || "").replace(/\s+/g, " ").trim().slice(0, 140),
        trail: named.slice(-4).map(labelOf), parts: named.flatMap((n) => [n.getAttribute("data-part"), n.getAttribute("data-part-base")]).filter(Boolean).reverse(), canOut: idx > 0, canIn: idx < chain.length - 1, rect: rectOf(sel) }, "*");
    };
    const rectOf = (n) => { const r = box(n); return { x: r.left, y: r.top, w: r.width, h: r.height }; };   // where the note overlay goes
    addEventListener("scroll", () => { if (sel) parent.postMessage({ pb: "rect", rect: rectOf(sel) }, "*"); }, { passive: true });
    document.addEventListener("mouseover", (e) => { if (paused) return; const p = choose(e.target, e.altKey); show(p && p.c[p.i]); }, true);
    const stop = (e) => { if (paused) return; e.preventDefault(); e.stopPropagation(); };
    document.addEventListener("submit", stop, true);
    document.addEventListener("click", (e) => { if (paused) return; stop(e); const p = choose(e.target, e.altKey); if (!p) return;
      chain = p.c; idx = p.i; show(null); post(); }, true);
    window.addEventListener("message", (e) => {       // from the board: step to a larger or smaller part, or pause picking
      if (e.source !== parent || !e.data) return; const d = e.data;
      if (d.pb === "step" && sel) { idx = Math.max(0, Math.min(chain.length - 1, idx + (d.dir > 0 ? 1 : -1))); post(); }
      if (d.pb === "pause") { paused = !!d.on; document.documentElement.classList.toggle("pb-off", paused); show(null);
        if (paused) { tag.style.opacity = 0; if (sel) sel.classList.remove("pb-sel"); } else if (sel) { sel.classList.add("pb-sel"); place(sel); } }
    });
  }
  // What a drag shows before its record exists, in the variant frame. One stylesheet rule per held part, written to beat
  // the variant's CSS, its plain inline styles and the saved tweaks. It never touches the part's own style attribute: a
  // longhand written there breaks a shorthand such as `padding: var(--pad)` for good. (An inline !important still wins,
  // here as in the build, so the drag shows what the record will do.)
  function previewer(name) {
    const held = new Map(), at = `data-pb-drag-${name}`, st = document.createElement("style"); st.setAttribute("data-pb-drag", ""); let k = 0;
    const paint = () => { if (!st.isConnected) document.head.appendChild(st);
      st.textContent = [...held.values()].map((h) => `[${at}="${h.k}"]:not(#pb#pb#pb#pb){${Object.entries(h.css).map(([p, v]) => `${p}:${v} !important`).join(";")}}`).join("\n"); };
    return {
      hold(n, p, v) { if (!held.has(n)) { held.set(n, { k: ++k, css: {} }); n.setAttribute(at, k); } held.get(n).css[p] = v; paint(); },
      letGo() { if (!held.size) return; for (const n of held.keys()) n.removeAttribute(at); held.clear(); paint(); },
    };
  }
  // Spacing drags (reference/tray.md): runs in a variant frame beside the part picker, as `(${adjuster})(grid, previewer)`, so it
  // closes over nothing. It works on the picker's selection (.pb-sel): one overlay shows padding, margin and gap in px with
  // their token names, handles drag them, snapped to grid.scale (Alt: free), and arrow keys step the chosen value. Each
  // change goes to the page as {pb: "tweak"}; the page keeps the record and writes the frame's tweak stylesheet.
  function adjuster(grid, { hold, letGo }) {
    const S = (grid && grid.scale || [0]).slice().sort((a, b) => a - b), N = (grid && grid.names) || {}, SNAP = !grid || grid.snap !== false;
    const COL = { p: "#1f8f63", m: "#7a4fc9", g: "#2a49c4" }, OFF = "#9c3b2b", SIDES = ["top", "right", "bottom", "left"];
    let el = null, on = true, raf = 0, drag = null, active = null, swallow = false;
    const ov = document.createElement("div"); ov.setAttribute("data-pb-adjust", "");
    ov.style.cssText = "position:fixed;left:0;top:0;width:0;height:0;z-index:2147483646;pointer-events:none";
    const st = document.createElement("style");
    st.textContent = `[data-pb-adjust] div{position:fixed;box-sizing:border-box}[data-pb-adjust] .b{pointer-events:none}[data-pb-adjust] .c{pointer-events:auto;cursor:pointer;transform:translate(-50%,-50%);background:#fff;font:600 11px/1 system-ui,sans-serif;padding:3px 5px;border-radius:5px;border:1px solid;white-space:nowrap}[data-pb-adjust] .c.off{background:${OFF};border-color:${OFF}!important;color:#fff!important}[data-pb-adjust] .c.on{box-shadow:0 0 0 2px #fff,0 0 0 4px currentColor}[data-pb-adjust] .h{z-index:1;pointer-events:auto;touch-action:none;background:#fff;border:2px solid;border-radius:4px;transform:translate(-50%,-50%)}[data-pb-adjust] .mv{pointer-events:auto;touch-action:none;cursor:move;width:16px;height:16px;border-radius:4px;background:${COL.m};transform:translate(-50%,-50%)}`;
    document.head.appendChild(st); document.documentElement.appendChild(ov);
    const cs = () => getComputedStyle(el), num = (p) => parseFloat(cs().getPropertyValue(p)) || 0;
    const nearest = (v) => { const a = Math.abs(v); let b = S[0]; for (const s of S) if (Math.abs(s - a) < Math.abs(b - a)) b = s; return v < 0 ? -b : b; };
    const snapTo = (v, free) => (free || !SNAP ? Math.round(v) : nearest(v));
    const stepOf = (v, dir, free, neg) => { if (free) return v + dir;
      const all = neg ? [...S.filter((s) => s > 0).map((s) => -s).reverse(), ...S] : S;
      return dir > 0 ? (all.find((s) => s > v + 0.5) ?? all[all.length - 1]) : ([...all].reverse().find((s) => s < v - 0.5) ?? all[0]); };
    const onScale = (v) => S.includes(Math.abs(Math.round(v * 100) / 100));
    const say = (v) => `${Math.round(v * 100) / 100}${N[Math.abs(v)] ? " · " + N[Math.abs(v)] : ""}`;
    const selOf = (n) => { const dp = n.getAttribute("data-part");
      if (dp && document.querySelectorAll(`[data-part="${CSS.escape(dp)}"]`).length === 1) return `[data-part="${CSS.escape(dp)}"]`;
      const out = []; for (; n && n.nodeType === 1 && n !== document.body; n = n.parentElement) { let s = n.localName;
        if (n.id) { out.unshift(s + "#" + CSS.escape(n.id)); return out.join(" > "); }
        const p = n.parentElement, same = p ? [...p.children].filter((c) => c.localName === n.localName) : [];
        if (same.length > 1) s += ":nth-of-type(" + (same.indexOf(n) + 1) + ")"; out.unshift(s); }
      return "body > " + out.join(" > "); };
    const labelOf = (n) => n.getAttribute("data-part-label") || n.getAttribute("data-part") || n.getAttribute("aria-label") ||
      ((t) => (t ? "“" + (t.length > 32 ? t.slice(0, 31) + "…" : t) + "”" : n.localName))(((n.innerText ?? n.textContent) || "").replace(/\s+/g, " ").trim());
    // gap: a flex or grid box with two laid-out children; the axis is where the second child sits
    const gapOf = () => { const d = cs().display; if (!/flex|grid/.test(d)) return null;
      const kids = [...el.children].filter((k) => { const s = getComputedStyle(k); return s.display !== "none" && s.position !== "absolute" && s.position !== "fixed"; });
      if (kids.length < 2) return null; const a = kids[0].getBoundingClientRect(), b = kids[1].getBoundingClientRect();
      return b.left >= a.right - 1 ? { prop: "column-gap", x: (a.right + b.left) / 2, y: (Math.max(a.top, b.top) + Math.min(a.bottom, b.bottom)) / 2, a, b, h: true }
        : { prop: "row-gap", x: (Math.max(a.left, b.left) + Math.min(a.right, b.right)) / 2, y: (a.bottom + b.top) / 2, a, b, h: false }; };
    const box = (cls, x, y, w, h, css = "") => { const d = document.createElement("div"); d.className = cls; d.style.cssText = `left:${x}px;top:${y}px;width:${Math.max(0, w)}px;height:${Math.max(0, h)}px;${css}`; ov.appendChild(d); return d; };
    const chip = (prop, v, x, y, col) => { const d = document.createElement("div"); d.className = "c" + (onScale(v) ? "" : " off") + (active === prop ? " on" : "");
      d.dataset.prop = prop; d.textContent = say(v); d.title = `${prop}: ${say(v)}${onScale(v) ? "" : " (off the scale)"}`;
      d.style.cssText = `left:${x}px;top:${y}px;color:${col};border-color:${col}`; ov.appendChild(d); };
    const handle = (props, x, y, w, h, col, cur) => { const d = box("h", x, y, w, h, `border-color:${col};cursor:${cur}`); d.dataset.props = props.join(" "); };
    function draw() {
      raf = 0; ov.replaceChildren(); if (!el || !on || !el.isConnected) return;
      const r = el.getBoundingClientRect(), P = {}, M = {}, B = {};
      for (const s of SIDES) { P[s] = num("padding-" + s); M[s] = num("margin-" + s); B[s] = num(`border-${s}-width`); }
      const ix = r.left + B.left, iy = r.top + B.top, iw = r.width - B.left - B.right, ih = r.height - B.top - B.bottom;
      const pf = `background:${COL.p}2e`, mf = `background:${COL.m}24`;
      box("b", ix, iy, iw, P.top, pf); box("b", ix, iy + ih - P.bottom, iw, P.bottom, pf);
      box("b", ix, iy + P.top, P.left, ih - P.top - P.bottom, pf); box("b", ix + iw - P.right, iy + P.top, P.right, ih - P.top - P.bottom, pf);
      if (M.top > 0) box("b", r.left, r.top - M.top, r.width, M.top, mf); if (M.bottom > 0) box("b", r.left, r.bottom, r.width, M.bottom, mf);
      if (M.left > 0) box("b", r.left - M.left, r.top, M.left, r.height, mf); if (M.right > 0) box("b", r.right, r.top, M.right, r.height, mf);
      const cx = ix + iw / 2, cy = iy + ih / 2;
      handle(["padding-top"], cx, iy + P.top, 22, 8, COL.p, "ns-resize"); handle(["padding-bottom"], cx, iy + ih - P.bottom, 22, 8, COL.p, "ns-resize");
      handle(["padding-left"], ix + P.left, cy, 8, 22, COL.p, "ew-resize"); handle(["padding-right"], ix + iw - P.right, cy, 8, 22, COL.p, "ew-resize");
      const mv = document.createElement("div"); mv.className = "mv"; mv.dataset.props = "margin-left margin-top"; mv.title = "Drag to move (margin)";
      mv.style.cssText = `left:${r.left}px;top:${r.top}px`; ov.appendChild(mv);
      const g = gapOf(); if (g) { const v = num(g.prop);
        if (g.h) box("b", g.a.right, Math.min(g.a.top, g.b.top), g.b.left - g.a.right, Math.max(g.a.bottom, g.b.bottom) - Math.min(g.a.top, g.b.top), `background:${COL.g}2a`);
        else box("b", Math.min(g.a.left, g.b.left), g.a.bottom, Math.max(g.a.right, g.b.right) - Math.min(g.a.left, g.b.left), g.b.top - g.a.bottom, `background:${COL.g}2a`);
        handle([g.prop], g.x, g.y, g.h ? 8 : 22, g.h ? 22 : 8, COL.g, g.h ? "ew-resize" : "ns-resize"); chip(g.prop, v, g.x + (g.h ? 0 : 70), g.y + (g.h ? -28 : 0), COL.g); }
      const pc = { top: [cx + 30, iy + P.top / 2], bottom: [cx + 30, iy + ih - P.bottom / 2], left: [ix + P.left / 2, cy - 26], right: [ix + iw - P.right / 2, cy - 26] };
      const mc = { top: [cx, r.top - M.top / 2], bottom: [cx, r.bottom + M.bottom / 2], left: [r.left - M.left / 2, cy], right: [r.right + M.right / 2, cy] };
      for (const s of SIDES) { if (P[s] || active === "padding-" + s) chip("padding-" + s, P[s], ...pc[s], COL.p); if (M[s] || active === "margin-" + s) chip("margin-" + s, M[s], ...mc[s], COL.m); }
    }
    const redraw = () => { if (!raf) raf = requestAnimationFrame(draw); };
    const send = (prop, from, to) => { if (from === to) return;
      parent.postMessage({ pb: "tweak", sel: selOf(el), label: labelOf(el), part: el.getAttribute("data-part") || "", prop, from, to }, "*"); };
    const set = (prop, v) => hold(el, prop, v + "px");
    // The overlay's own events stop at the window, before the picker's listeners on the document see them.
    const mine = (e) => e.target && e.target.closest && e.target.closest("[data-pb-adjust]");
    addEventListener("mouseover", (e) => { if (mine(e)) e.stopImmediatePropagation(); }, true);
    addEventListener("click", (e) => { if (swallow) { swallow = false; e.stopImmediatePropagation(); e.preventDefault(); return; }
      if (!mine(e)) return; e.stopImmediatePropagation(); e.preventDefault(); const c = e.target.closest(".c"); if (c) { active = c.dataset.prop; redraw(); } }, true);
    addEventListener("pointerdown", (e) => { const h = mine(e) && e.target.closest("[data-props]"); if (!h || !el || e.button !== 0) return;
      e.stopImmediatePropagation(); e.preventDefault(); const props = h.dataset.props.split(" ");
      try { document.documentElement.setPointerCapture(e.pointerId); } catch {}   // the handle is redrawn as it moves, so the root holds the pointer
      drag = { props, x: e.clientX, y: e.clientY, start: props.map(num) }; active = props[0]; }, true);
    addEventListener("pointermove", (e) => { if (!drag) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      drag.props.forEach((p, i) => { const d = /-(left|right)$|column-gap/.test(p) ? dx : dy, sign = /-(right|bottom)$/.test(p) && p.startsWith("padding") ? -1 : 1;
        const raw = drag.start[i] + sign * d; set(p, snapTo(p.startsWith("margin") ? raw : Math.max(0, raw), e.altKey)); });
      redraw(); }, true);
    const drop = () => { drag = null; letGo(); redraw(); };
    addEventListener("pointercancel", () => { if (drag) drop(); }, true);
    addEventListener("pointerup", () => { if (!drag) return; const d = drag; drag = null; swallow = true; setTimeout(() => (swallow = false), 300);
      const to = d.props.map((p) => Math.round(num(p) * 100) / 100); if (to.every((v, i) => v === d.start[i])) return drop();   // nothing changed, so no record will take over from the preview
      d.props.forEach((p, i) => send(p, d.start[i], to[i])); redraw(); }, true);
    addEventListener("keydown", (e) => { if (!el || !active || !on || !/^Arrow/.test(e.key)) return; e.preventDefault(); e.stopImmediatePropagation();
      const from = num(active), to = stepOf(from, /Up|Right/.test(e.key) ? 1 : -1, e.altKey, active.startsWith("margin"));
      set(active, active.startsWith("margin") ? to : Math.max(0, to)); send(active, from, num(active)); redraw(); }, true);
    addEventListener("scroll", redraw, { passive: true, capture: true }); addEventListener("resize", redraw);
    addEventListener("message", (e) => { if (e.source !== parent || !e.data) return; const d = e.data;
      if (d.pb === "adjust") { on = !!d.on; if (!on && drag) drop(); if (on) { const s = document.querySelector(".pb-sel"); if (s !== el) active = null; el = s; } redraw(); }
      if (d.pb === "pause") { on = !d.on; redraw(); }
      if (d.pb === "tweaks-applied") { letGo(); redraw(); }
    });
    el = document.querySelector(".pb-sel"); redraw();
  }
  // The tray's frame script (reference/tray.md): runs in the focused variant's frame beside the picker, as
  // `(${trayFrame})(grid)`, and closes over nothing. It keeps the selection: a plain click is the picker's one part;
  // Shift-, Cmd- or Ctrl-click adds or removes a part; a mouse drag from empty space selects what it covers; on a phone a
  // long press starts select mode, where each tap adds or removes. Each selected part gets an outline and its number in
  // an overlay, so nothing in the variant moves. In arrange mode a drag on the selection moves it and the corner handle
  // resizes it, snapped to grid.base (Alt: free). It writes nothing: it reports to the page, which keeps the records.
  function trayFrame(grid, { hold, letGo }) {
    const STEP = grid && grid.base > 0 ? grid.base : 4, SNAP = !grid || grid.snap !== false, ACC = "#2a49c4";
    let set = [], multi = false, arrange = false, drag = null, swallow = false, press = null, marq = null, raf = 0;
    const ov = document.createElement("div"); ov.setAttribute("data-pb-tray", "");
    ov.style.cssText = "position:fixed;left:0;top:0;width:0;height:0;z-index:2147483645;pointer-events:none";
    const st = document.createElement("style");
    st.textContent = `[data-pb-tray] div{position:fixed;box-sizing:border-box;pointer-events:none}[data-pb-tray] .o{outline:2px solid ${ACC};outline-offset:2px;border-radius:2px}[data-pb-tray] .n{transform:translate(-50%,-50%);min-width:18px;height:18px;padding:0 5px;border-radius:9px;background:${ACC};color:#fff;font:600 11px/18px system-ui,sans-serif;text-align:center}[data-pb-tray] .m{border:1px solid ${ACC};background:${ACC}1a}[data-pb-tray] .gr{pointer-events:auto;touch-action:none;cursor:move;width:52px;height:30px;transform:translate(-50%,-50%);background:#fff;border:2px solid ${ACC};border-radius:15px}[data-pb-tray] .gr::after{content:"";position:absolute;left:14px;right:14px;top:50%;height:4px;margin-top:-2px;border-radius:2px;background:${ACC}}[data-pb-tray] .rs{pointer-events:auto;touch-action:none;cursor:nwse-resize;width:18px;height:18px;transform:translate(-50%,-50%);background:#fff;border:2px solid ${ACC};border-radius:5px}html.pb-arr .pb-mv{cursor:move;touch-action:none}html.pb-marq{user-select:none}@media (pointer:coarse){[data-pb-tray] .rs{width:30px;height:30px;border-radius:9px}}`;
    document.head.appendChild(st); document.documentElement.appendChild(ov);
    const selOf = (n) => { const dp = n.getAttribute("data-part");
      if (dp && document.querySelectorAll(`[data-part="${CSS.escape(dp)}"]`).length === 1) return `[data-part="${CSS.escape(dp)}"]`;
      const out = []; for (; n && n.nodeType === 1 && n !== document.body; n = n.parentElement) { let s = n.localName;
        if (n.id) { out.unshift(s + "#" + CSS.escape(n.id)); return out.join(" > "); }
        const p = n.parentElement, same = p ? [...p.children].filter((c) => c.localName === n.localName) : [];
        if (same.length > 1) s += ":nth-of-type(" + (same.indexOf(n) + 1) + ")"; out.unshift(s); }
      return "body > " + out.join(" > "); };
    const labelOf = (n) => n.getAttribute("data-part-label") || n.getAttribute("data-part") || n.getAttribute("aria-label") ||
      ((t) => (t ? "“" + (t.length > 32 ? t.slice(0, 31) + "…" : t) + "”" : n.localName))(((n.innerText ?? n.textContent) || "").replace(/\s+/g, " ").trim());
    const partOf = (t) => { if (!t || t.nodeType !== 1) return null; const n = t.closest("[data-part]"); return n || (t === document.body || t === document.documentElement ? null : t); };
    const mine = (e) => e.target && e.target.closest && e.target.closest("[data-pb-tray],[data-pb-adjust]");
    const snap = (v, free) => (free || !SNAP ? Math.round(v) : Math.round(v / STEP) * STEP);
    const report = () => parent.postMessage({ pb: "sel", multi, items: set.map((n) => ({ sel: selOf(n), label: labelOf(n), part: n.getAttribute("data-part") || "" })) }, "*");
    const box = (cls, x, y, w, h) => { const d = document.createElement("div"); d.className = cls; d.style.left = x + "px"; d.style.top = y + "px"; if (w != null) { d.style.width = Math.max(0, w) + "px"; d.style.height = Math.max(0, h) + "px"; } ov.appendChild(d); return d; };
    const union = () => { const rs = set.map((n) => n.getBoundingClientRect()); return { left: Math.min(...rs.map((r) => r.left)), top: Math.min(...rs.map((r) => r.top)), right: Math.max(...rs.map((r) => r.right)), bottom: Math.max(...rs.map((r) => r.bottom)) }; };
    // a part that fills most of the screen moves by its grip only, so the part itself still scrolls
    const big = () => { const u = union(); return u.bottom - u.top > innerHeight * 0.7; };
    // the picker follows a pick made here (one part left of a group), so its outline, the chip and the note name that part
    const sync = () => { const s = document.querySelector(".pb-sel"); if (s && set.length && !set.includes(s)) s.classList.remove("pb-sel");
      if (!multi && set.length === 1 && !set[0].classList.contains("pb-sel")) { const was = swallow; swallow = false; set[0].dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, altKey: true })); swallow = was; } };
    function draw() {
      raf = 0; ov.replaceChildren(); set = set.filter((n) => n.isConnected);
      for (const n of document.querySelectorAll(".pb-mv")) if (!set.includes(n)) n.classList.remove("pb-mv");
      if (set.length > 1 || multi) set.forEach((n, i) => { const r = n.getBoundingClientRect(); box("o", r.left, r.top, r.width, r.height); box("n", r.left, r.top).textContent = i + 1; });
      document.documentElement.classList.toggle("pb-arr", arrange);
      if (arrange && set.length) { const u = union(), tall = big(); set.forEach((n) => n.classList.toggle("pb-mv", !tall));
        box("rs", tall ? Math.min(u.right, innerWidth - 20) : u.right, tall ? Math.min(u.bottom, innerHeight - 20) : u.bottom).title = "Resize";
        if (tall) box("gr", (Math.max(0, u.left) + Math.min(innerWidth, u.right)) / 2, Math.max(u.top, 20)).title = "Move"; }
      if (marq) box("m", Math.min(marq.x, marq.x2), Math.min(marq.y, marq.y2), Math.abs(marq.x2 - marq.x), Math.abs(marq.y2 - marq.y));
    }
    const redraw = () => { if (!raf) raf = requestAnimationFrame(draw); };
    const seed = () => { if (!set.length) { const s = document.querySelector(".pb-sel"); if (s) set = [s]; } };
    const toggle = (n) => { if (!n) return; seed(); const i = set.indexOf(n); if (i >= 0) set.splice(i, 1); else set.push(n); report(); redraw(); sync(); };
    const eat = () => { swallow = true; setTimeout(() => (swallow = false), 400); };
    // window capture runs before the picker's document listeners, so a click this script takes never reaches the picker
    addEventListener("click", (e) => {
      if (swallow) { swallow = false; e.stopImmediatePropagation(); e.preventDefault(); return; }
      if (mine(e)) return;
      if (!(multi || e.shiftKey || e.metaKey || e.ctrlKey)) { setTimeout(() => { const s = document.querySelector(".pb-sel"); set = s ? [s] : []; report(); redraw(); }, 0); return; }
      e.stopImmediatePropagation(); e.preventDefault(); toggle(partOf(e.target));
    }, true);
    addEventListener("contextmenu", (e) => { if (press && press.fired) e.preventDefault(); }, true);
    addEventListener("pointerdown", (e) => {
      const at = (q) => e.target.closest && e.target.closest(q), rs = at("[data-pb-tray] .rs"), gr = at("[data-pb-tray] .gr");
      if (mine(e) && !rs && !gr) return;
      const on = gr || (set.length && !big() && set.some((n) => n.contains(e.target)));
      if (arrange && e.button === 0 && set.length && (rs || on)) { e.preventDefault(); e.stopImmediatePropagation(); const cs = set.map((n) => getComputedStyle(n));
        try { (rs || gr ? document.documentElement : e.target).setPointerCapture(e.pointerId); } catch {}   // only a picked part or a handle holds the pointer (a handle is redrawn as it moves, so the root holds it); elsewhere a swipe scrolls
        drag = { rs: !!rs, x: e.clientX, y: e.clientY, base: cs.map((c) => (c.translate && c.translate !== "none" ? c.translate.match(/calc\([^)]*\)|\S+/g) : [])), w: parseFloat(cs[0].width) || set[0].getBoundingClientRect().width, h: parseFloat(cs[0].height) || set[0].getBoundingClientRect().height }; return; }
      if (e.pointerType === "mouse") { if (e.button === 0 && !(e.target.closest && e.target.closest("[data-part]"))) marq = { x: e.clientX, y: e.clientY, x2: e.clientX, y2: e.clientY, on: false, add: e.shiftKey || e.metaKey || e.ctrlKey }; return; }
      const t = e.target; press = { x: e.clientX, y: e.clientY, fired: false, timer: setTimeout(() => { press.fired = true; multi = true; seed(); const n = partOf(t); if (n && !set.includes(n)) set.push(n); report(); redraw(); }, 450) };
    }, true);
    addEventListener("pointermove", (e) => {
      if (press && !press.fired && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 8) { clearTimeout(press.timer); press = null; }
      if (marq) { marq.x2 = e.clientX; marq.y2 = e.clientY; if (!marq.on && Math.hypot(marq.x2 - marq.x, marq.y2 - marq.y) > 6) { marq.on = true; document.documentElement.classList.add("pb-marq"); } if (marq.on) redraw(); return; }
      if (!drag) return; if (!drag.on && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 4) return; drag.on = true;
      const dx = snap(e.clientX - drag.x, e.altKey), dy = snap(e.clientY - drag.y, e.altKey);
      if (drag.rs) set.forEach((n) => { hold(n, "width", Math.max(STEP, snap(drag.w + dx, e.altKey)) + "px"); hold(n, "height", Math.max(STEP, snap(drag.h + dy, e.altKey)) + "px"); });
      else set.forEach((n, i) => { const [x = "0px", y = "0px"] = drag.base[i]; hold(n, "translate", `calc(${x} + ${dx}px) calc(${y} + ${dy}px)`); });
      drag.dx = dx; drag.dy = dy; drag.alt = e.altKey; redraw();
    }, true);
    addEventListener("pointercancel", () => { if (drag) { drag = null; letGo(); redraw(); }
      if (press) { clearTimeout(press.timer); press = null; } if (marq) { marq = null; document.documentElement.classList.remove("pb-marq"); redraw(); } }, true);   // the page took the swipe as a scroll
    addEventListener("pointerup", () => {
      if (press) { clearTimeout(press.timer); if (press.fired) eat(); press = null; }
      if (marq) { const m = marq; marq = null; document.documentElement.classList.remove("pb-marq");
        if (m.on) { eat(); const L = Math.min(m.x, m.x2), T = Math.min(m.y, m.y2), R = Math.max(m.x, m.x2), B = Math.max(m.y, m.y2);
          const inside = (n) => { const r = n.getBoundingClientRect(); return r.width > 0 && r.left >= L && r.right <= R && r.top >= T && r.bottom <= B; };
          let got = [...document.querySelectorAll("[data-part]")].filter(inside);
          if (!got.length) got = [...document.body.querySelectorAll("*")].filter((n) => !n.closest("[data-pb-tray],[data-pb-adjust]") && inside(n) && !inside(n.parentElement));
          if (m.add) { seed(); for (const n of got) if (!set.includes(n)) set.push(n); } else set = got;
          try { getSelection().removeAllRanges(); } catch {} report(); sync(); }
        redraw(); return; }
      if (!drag) return; const d = drag; drag = null; if (!d.on) return; eat();   // no movement: the click goes on to the picker
      if (d.rs && (d.dx || d.dy)) parent.postMessage({ pb: "resize", w: Math.max(STEP, snap(d.w + d.dx, d.alt)), h: Math.max(STEP, snap(d.h + d.dy, d.alt)), from: [d.w, d.h] }, "*");
      else if (!d.rs && (d.dx || d.dy)) parent.postMessage({ pb: "move", dx: d.dx, dy: d.dy }, "*");
      else letGo();   // back where it started: no record will take over from the preview
      redraw();
    }, true);
    addEventListener("keydown", (e) => { if (!arrange || !set.length || !/^Arrow/.test(e.key)) return; e.preventDefault(); e.stopImmediatePropagation();
      const s = e.altKey ? 1 : STEP; parent.postMessage({ pb: "move", dx: e.key === "ArrowLeft" ? -s : e.key === "ArrowRight" ? s : 0, dy: e.key === "ArrowUp" ? -s : e.key === "ArrowDown" ? s : 0 }, "*"); }, true);
    addEventListener("scroll", redraw, { passive: true, capture: true }); addEventListener("resize", redraw);
    addEventListener("message", (e) => { if (e.source !== parent || !e.data) return; const d = e.data;
      if (d.pb === "multi") { multi = !!d.on; seed(); report(); redraw(); sync(); }
      if (d.pb === "clear") { for (const n of set) n.classList.remove("pb-sel"); set = []; report(); redraw(); }
      if (d.pb === "arrange") { arrange = !!d.on; if (!arrange && drag) { drag = null; letGo(); } redraw(); }
      if (d.pb === "step" && !multi) setTimeout(() => { const s = document.querySelector(".pb-sel"); if (s) { set = [s]; report(); redraw(); } }, 0);   // Larger or Smaller moved the pick: the handles follow
      if (d.pb === "tweaks-applied") { letGo(); redraw(); }
    });
  }
  // A row of page links: [label, [{text, url}]]. Only claude.ai artifact urls become links; text is set as text.
  const PAGE = /^https:\/\/claude\.ai\/artifact\/[A-Za-z0-9_-]+\/?$/
  function linkRow(el, label, items) {
    const ok = items.filter((x) => x && x.text); if (!ok.length) return
    const p = document.createElement("p"); p.className = "sub links"; const b = document.createElement("span"); b.textContent = label + " "; p.append(b)
    ok.forEach((x, i) => { if (i) p.append(", "); if (PAGE.test(x.url || "")) { const a = document.createElement("a"); a.href = x.url; a.target = "_top"; a.textContent = x.text; p.append(a) } else { const s = document.createElement("span"); s.textContent = x.text; p.append(s) } })
    el.append(p)
  }
  // Made of / Used in: nested badges, one level of indent per level of nesting, each a link to that component's page.
  // nodes: [{id, title, url, repeat, readiness, children}]; a repeat is a piece already listed above, shown without its children.
  const READY = { designing: "Designing", ready: "Ready for dev", waiting: "Waiting", blocked: "Blocked", built: "Built" }
  function badgeTree(el, label, nodes) {
    if (!nodes || !nodes.length) return
    const box = document.createElement("div"); box.className = "tree"; const l = document.createElement("span"); l.className = "tree-l"; l.textContent = label; box.append(l)
    const list = (ns) => { const ul = document.createElement("ul"); for (const n of ns) { const li = document.createElement("li")
      const b = document.createElement(PAGE.test(n.url || "") ? "a" : "span"); b.className = "badge" + (n.repeat ? " repeat" : "")
      if (b.tagName === "A") { b.href = n.url; b.target = "_top" }
      if (n.readiness) { const d = document.createElement("i"); d.className = "dot r-" + n.readiness; d.title = READY[n.readiness] || n.readiness; b.append(d); b.title = `${n.title}: ${READY[n.readiness] || n.readiness}` }
      b.append(n.title + (n.repeat ? " (above)" : "")); li.append(b); if (n.children && n.children.length) li.append(list(n.children)); ul.append(li) } return ul }
    box.append(list(nodes)); el.append(box)
  }
  const brandLinks = (el) => linkRow(el, "Source:", (data.context || []).filter((x) => x.url).map((x) => ({ text: x.label || (x.tag === "brand" ? "Brand source" : x.tag), url: x.url })))
  const sendId = () => "s-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6)
  async function getDb() { try { return window.claude && claude.use ? await claude.use("db") : null } catch { return null } }

  return { $, esc, data, theme, frame, broadcast, setTheme, seg, noteField, syncText, GONE, store, ledger, local, leaving, dock, sendId, getDb, cssVal, partPicker, previewer, adjuster, trayFrame, linkRow, brandLinks, badgeTree, READY, icon, msg: null }
})()
