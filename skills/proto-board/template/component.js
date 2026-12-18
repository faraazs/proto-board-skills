;(async () => {
  const { $, esc, data: D, frame, broadcast, setTheme, seg, noteField, syncText, GONE: LOST, store, ledger, dock, sendId, getDb, cssVal, icon } = PB
  const app = $("#app"), by = Object.fromEntries(D.params.map((p) => [p.key, p]))
  const orig = Object.fromEntries(D.params.map((p) => [p.key, p.value]))
  const range = Object.fromEntries(D.params.filter((p) => p.type === "range").map((p) => [p.key, [p.min, p.max]]))
  const HEX = /^#[0-9a-f]{6}$/i, textOk = (p, v) => String(v).replace(/[\u0000-\u001f<>]/g, "").slice(0, p.maxLength > 0 ? p.maxLength : 200)
  const okVal = (p, v) => (p.type === "toggle" ? typeof v === "boolean" : p.type === "options" ? (p.options || []).some((o) => o.value === v) : p.type === "color" ? typeof v === "string" && HEX.test(v) : p.type === "text" ? typeof v === "string" : typeof v === "number" && Number.isFinite(v))
  let vals = { ...orig }, draft = { pick: null, notes: {}, parts: {}, tweaks: {}, readiness: null, readinessSent: null, extra: "" }, sentChanges = "[]", drawn = false
  const L = ledger(D.round); L.draft = draft; L.stamp()
  const ownerName = D.owner?.name || "Claude"
  const RULE = /^\s*([a-z][\w.-]*)\s*(<=|>=|<|>|==|!=)\s*(-?[\d.]+|[a-z][\w.-]*)\s*$/i
  const evalRule = (r) => { const m = String(r.if).match(RULE); if (!m) return true; const a = vals[m[1]], b = /^-?[\d.]+$/.test(m[3]) ? +m[3] : vals[m[3]]; return a == null || b == null ? false : { "<": a < b, "<=": a <= b, ">": a > b, ">=": a >= b, "==": a === b, "!=": a !== b }[m[2]] }
  // when: "key op value" on a param; it shows only while that holds. A value that isn't a number or a key is a word.
  const whenOk = (p) => { if (!p.when) return true; const m = String(p.when).match(RULE); if (!m) return true; const a = vals[m[1]], b = /^-?[\d.]+$/.test(m[3]) ? +m[3] : m[3] in vals ? vals[m[3]] : m[3] === "true" ? true : m[3] === "false" ? false : m[3]; return a == null ? true : { "<": a < b, "<=": a <= b, ">": a > b, ">=": a >= b, "==": a === b, "!=": a !== b }[m[2]] }
  const canon = (o) => JSON.stringify(Object.keys(o || {}).sort().map((k) => [k, o[k]])) // the database returns keys sorted
  const changes = () => Object.fromEntries(Object.entries(vals).filter(([k, v]) => v !== orig[k] && !(typeof v === "string" && typeof orig[k] === "string" && by[k] && by[k].type === "color" && v.toLowerCase() === orig[k].toLowerCase())))
  const varsNow = () => Object.fromEntries(D.params.filter((p) => p.css).map((p) => [p.css, cssVal(p, vals[p.key])]))
  // a text's attribute is its plain words, cleaned as the build cleans them (textValue in pb.mjs); only its CSS variable is quoted
  const paramsMsg = () => ({ type: "pb:params", vars: varsNow(), values: { ...vals }, attrs: Object.fromEntries(D.params.filter((p) => p.attr).map((p) => [p.attr, p.type === "text" ? textOk(p, vals[p.key]) : cssVal(p, vals[p.key])])) })


  // ---- layout: the header, a read-only grid of variant cards, and earlier rounds. Editing happens in focus. ----
  app.innerHTML = `<div class="wrap">
    <header style="display:grid;gap:6px"><h1></h1><p class="sub"><b></b><span class="brief"></span></p><p class="sub with"></p></header>
    <div class="bar tools"></div>
    <main style="display:grid;gap:12px"><div class="track"></div><div class="past" hidden></div><details class="hist"><summary>${icon("expand")}Earlier rounds</summary><ul></ul></details></main></div>`
  $("h1", app).textContent = D.title
  $(".sub b", app).textContent = `Round ${D.round}`
  $(".brief", app).textContent = D.brief
  $(".with", app).textContent = `${D.board} · with ${ownerName}`
  if (D.combined) { const a = document.createElement("a"); a.href = D.combined; a.target = "_top"; a.textContent = "All components"; a.style.marginLeft = "10px"; a.style.color = "var(--accent)"; $(".with", app).append(a) }
  { const head = $("header", app); PB.brandLinks(head); const L = D.links || {}
    const T = D.tree || {}; PB.badgeTree(head, "Made of", T.madeOf); PB.badgeTree(head, "Used in", T.usedIn) }
  // ---- readiness: built and waiting come from the build; ready and blocked change through your next send ----
  // One row, one height in every state: the chip on the left, the buttons or the reason field in the slot on the right.
  // The reason field is made once and kept, so a save echo never takes focus or text from it.
  const R = D.readiness || { state: "designing", label: "Designing" }, rrow = document.createElement("div"); rrow.className = "ready-row"
  const chip = document.createElement("span"), slot = document.createElement("span"); slot.className = "ready-slot"; rrow.append(chip, slot)
  $("header", app).append(rrow)
  let reasonNf = null, cancelB = null
  const wordOf = (w) => !w ? "" : typeof w.blocked === "string" && w.blocked.trim() ? "Blocked" : w.blocked === null ? "Unblocked" : w.ready === true ? "Ready for dev" : w.ready === false ? "Not ready" : ""
  // a sent change counts until the rebuilt page shows it
  const stillPending = (w) => !!w && ((w.ready === true && !["ready", "waiting"].includes(R.state)) || (w.ready === false && ["ready", "waiting"].includes(R.state)) || (typeof w.blocked === "string" && w.blocked.trim() && R.state !== "blocked") || (w.blocked === null && R.state === "blocked"))
  function paintReady() {
    const want = draft.readiness || {}, isReady = ["ready", "waiting"].includes(R.state), isBlocked = R.state === "blocked"
    const sent = stillPending(draft.readinessSent) ? wordOf(draft.readinessSent) : "", next = wordOf(want)
    chip.className = `rchip r-${R.state}`
    chip.textContent = R.label + (next ? ` → ${next}` : sent ? ` → ${sent} (sent)` : "")
    chip.title = [R.label + (R.reason ? `: ${R.reason}` : ""), next ? `${next} goes with your next send` : sent ? `${sent} was sent; the page shows it once it's rebuilt` : ""].filter(Boolean).join(". ")
    if (R.state === "built") { slot.replaceChildren(); return }
    const setWant = (w) => { draft.readiness = Object.keys(w).length ? w : null; paintReady(); saveDraft() }
    if (typeof want.blocked === "string" && !isBlocked) {
      if (!reasonNf) {
        reasonNf = noteField("What's blocking it", "e.g. Waiting on the pricing copy", want.blocked, (t) => { draft.readiness = { ...(draft.readiness || {}), blocked: t }; paintReady(); saveDraft() })
        reasonNf.el.classList.add("reason"); reasonNf.el.querySelector("textarea").rows = 1
        cancelB = document.createElement("button"); cancelB.type = "button"; cancelB.className = "btn quiet"; cancelB.textContent = "Cancel"
        cancelB.addEventListener("click", () => { const w = { ...(draft.readiness || {}) }; delete w.blocked; setWant(w) })
      }
      reasonNf.set(want.blocked)
      if (!reasonNf.el.isConnected) { slot.replaceChildren(reasonNf.el, cancelB); reasonNf.el.querySelector("textarea").focus() }
      return
    }
    const btn = (label, on, fn) => { const b = document.createElement("button"); b.type = "button"; b.className = "btn quiet" + (on ? " on" : ""); b.setAttribute("aria-pressed", String(!!on)); b.textContent = label; b.addEventListener("click", fn); return b }
    const bs = []
    if (!isBlocked) bs.push(btn(isReady ? "Not ready" : "Ready for dev", "ready" in want, () => { const w = { ...want }; if ("ready" in w) delete w.ready; else w.ready = !isReady; setWant(w) }))
    if (isBlocked) bs.push(btn("Unblock", want.blocked === null, () => { const w = { ...want }; if (w.blocked === null) delete w.blocked; else w.blocked = null; setWant(w) }))
    else bs.push(btn("Blocked…", false, () => setWant({ ...want, blocked: "" })))
    slot.replaceChildren(...bs)
  }
  const hist = $(".hist ul", app); if (!D.history.length) $(".hist", app).hidden = true
  for (const h of D.history) { const li = document.createElement("li"); const t = document.createElement("span"); t.textContent = `Round ${h.n}: ${h.brief}${h.picked ? ` — picked ${h.picked}` : ""}${h.note ? `. ${h.note}` : ""}`
    if (h.src) { const b = document.createElement("button"); b.type = "button"; b.className = "h-thumb"; b.title = `View round ${h.n}`; b.setAttribute("aria-label", `View round ${h.n}`); b.append(frame(h.src, D.frames.phone, `Round ${h.n}, variant ${h.shown}`, () => 120)); b.addEventListener("click", () => showRound(h.n)); li.append(b) }
    li.append(t); hist.append(li) }
  // ---- round switcher: an earlier round shows the variant it kept, read only; picks and notes stay on this round ----
  const past = D.history.filter((h) => h.src)
  let viewing = D.round
  function showRound(n) {
    const h = past.find((x) => x.n === +n), view = $(".past", app), track = $(".track", app)
    if (roundSeg) roundSeg.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(+x.dataset.v === (h ? h.n : D.round))))
    viewing = h ? h.n : D.round
    if (!h) { view.hidden = true; view.replaceChildren(); track.hidden = false; return }
    track.hidden = true; view.hidden = false; view.replaceChildren()
    const head = document.createElement("p"); head.className = "sub"; head.textContent = `Round ${h.n}${h.picked ? ` · picked ${h.picked}` : ` · variant ${h.shown}`}${h.brief ? ` · ${h.brief}` : ""}`
    const back = document.createElement("button"); back.type = "button"; back.className = "btn quiet"; back.textContent = `Back to round ${D.round}`; back.addEventListener("click", () => showRound(D.round))
    head.append(" ", back); view.append(head, frame(h.src, D.frames[size], `Round ${h.n}, variant ${h.shown}, ${size}`))
  }
  const roundSeg = past.length ? seg("Round", [...past.map((h) => [String(h.n), String(h.n)]), [String(D.round), `${D.round} (now)`]], String(D.round), showRound) : null
  { const tools = $(".tools", app); if (roundSeg) tools.append(roundSeg); else tools.hidden = true }
  let size = "phone"

  // The Inputs panel: built with the page, so saved slider values restore into it, and shown in the tray's Inputs tool.
  const tp = document.createElement("div"); tp.className = "tune"
  tp.innerHTML = `<div class="checks" aria-live="polite"></div><div class="parts" hidden></div><div class="offer-at"><div class="offer enter" role="dialog" aria-label="Saved slider values" hidden></div></div><div class="groups"></div><div class="tune-foot"><button type="button" class="btn quiet" data-reset-all>Reset all</button><p class="save" aria-live="polite"></p></div>`

  // ---- variant cards: read only; the corner button opens one in focus ----
  const notes = {}
  const cardOf = (label) => app.querySelector(`.v[data-label="${CSS.escape(label)}"]`)
  function drawVariants() {
    const track = $(".track", app); track.replaceChildren()
    for (const v of D.variants) {
      const card = document.createElement("article"); card.className = "v"; card.dataset.label = v.label
      card.innerHTML = `<div class="v-head"><span class="v-name"></span><span class="v-n"></span><span class="rec" hidden>Recommended</span></div><p class="why"></p><div class="slot"><button type="button" class="open" aria-label="Open variant ${esc(v.label)}">${icon("maximize", 20)}</button></div><div class="bar"><button type="button" class="btn pick">Pick ${esc(v.label)}</button></div>`
      $(".v-name", card).textContent = `Variant ${v.label}`
      $(".rec", card).hidden = !v.recommended; $(".why", card).textContent = v.why; $(".why", card).hidden = !v.why
      $(".slot", card).prepend(frame(v.src, D.frames[size], `Variant ${v.label}, ${size}`)); const vf = $("iframe", card); vf.addEventListener("load", () => { applyTweaks(v.label, vf); if (Object.keys(draft.parts).length) setTimeout(paintChanges, 400) })
      $(".open", card).addEventListener("click", () => openFocus(v.label))
      $(".pick", card).addEventListener("click", () => togglePick(v.label))
      const nf = noteField(`Note on ${v.label}`, "e.g. Keep this weight, open the counter a little", draft.notes[v.label], (t) => { draft.notes[v.label] = t; saveDraft() }); nf.el.addEventListener("focusout", () => flushDraft())
      notes[v.label] = nf; card.append(nf.el); track.append(card)
    }
    paintPicks(); paintChanges()
  }
  const togglePick = (label) => { draft.pick = draft.pick === label ? null : label; paintPicks(); saveDraft() }
  function paintPicks() {
    for (const card of app.querySelectorAll(".v")) { const on = draft.pick === card.dataset.label; card.classList.toggle("picked", on); const b = $(".pick", card); b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); b.textContent = on ? `Picked ${card.dataset.label}` : `Pick ${card.dataset.label}` }
    if (focused) { const b = $(".f-pick", fx), on = draft.pick === focused; b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); b.textContent = on ? `Picked ${focused}` : `Pick ${focused}` }
  }

  // ---- change records (reference/tray.md): {variant, round, size, targets, label, part, prop, from, to, token}, one per
  // edit however many parts it touches, kept in draft.tweaks beside the part notes. The page writes each frame's tweak
  // stylesheet from them on every load, so a refresh or a frame switch shows the same thing, and the send carries them. ----
  const tgt = (t) => (Array.isArray(t.targets) ? t.targets : [t.sel])
  const keyOf = (label, targets, prop) => `${label}|${targets.join(",")}|${prop}`
  const isMove = (p) => p === "translate-x" || p === "translate-y"
  const arr = (v, n) => (Array.isArray(v) ? v : Array(n).fill(+v || 0))
  const zero = (v) => (Array.isArray(v) ? v.every((x) => !x) : !v)
  const tweaksOf = (label) => Object.values(draft.tweaks || {}).filter((t) => t.variant === label && t.round === D.round)
  let stack = [] // each edit's records as they were before it ({k, prev}), newest last, for Undo last
  function applyTweaks(label, f) {
    for (const fr of f ? [f] : [cardOf(label) && $("iframe", cardOf(label)), label === focused ? fframe : null]) {
      try { const d = fr && fr.contentDocument; if (!d || !d.head) continue
        let st = d.getElementById("pb-tweaks"); if (!st) { st = d.createElement("style"); st.id = "pb-tweaks" }
        if (!st.isConnected || (d.body && !(d.body.compareDocumentPosition(st) & 4))) d.documentElement.append(st) // after the tweaks built into the variant (in its body), so a new edit to the same part shows
        st.textContent = tweakCSS(tweaksOf(label)); fr.contentWindow.postMessage({ pb: "tweaks-applied" }, "*") } catch {}
    }
  }
  // m: {targets, label, part, prop, from, to, static}. A move adds to the one before it on the same parts; anything else
  // replaces it. Back to where it started (and never sent) removes the record.
  function addTweak(label, m, edit) {
    let k = keyOf(label, m.targets, m.prop); const mv = isMove(m.prop)
    if (mv && draft.tweaks[k] && draft.tweaks[k].sentAt) k += "~" + Date.now().toString(36)   // a sent move stays as sent; this one moves on from it
    const old = draft.tweaks[k], n = m.targets.length
    const to = mv && old ? (Array.isArray(old.to) || Array.isArray(m.to) ? arr(old.to, n).map((x, i) => x + arr(m.to, n)[i]) : old.to + m.to) : m.to
    const from = old ? old.from : m.from, own = mv ? (old ? old.own : ownOf(m.targets)) : null
    if (old) delete draft.tweaks[k]   // re-added last: the newest edit is the last rule, so it wins
    if (!((mv ? zero(to) : to === from) && !(old && old.sentAt)))
      draft.tweaks[k] = { variant: label, round: D.round, size, targets: m.targets, label: m.label, part: m.part || "", prop: m.prop, from: from ?? null, to, token: !mv && typeof to === "number" && /^(padding|margin)-|gap$/.test(m.prop) ? (D.grid && D.grid.names && D.grid.names[Math.abs(to)]) || null : null, ...(own ? { own } : {}), ...(m.static ? { static: true } : {}), ...(typeof m.text === "string" && cleanText(m.text) ? { text: cleanText(m.text) } : {}) }
    const step = { k, prev: old ? { ...old } : null }; if (edit) edit.push(step); else stack.push([step])
    afterTweak(label)
  }
  // Where the parts' own CSS puts them, before any tweak: [x, y] per target, or null when none is moved. A move is a
  // translate too, so without this it would replace the part's own. Read with the tweaks, the drag's preview,
  // animations and transitions off. A px offset is a number; one with a % keeps its CSS text, so it still follows the part's size.
  const xyOf = (t) => (t && t !== "none" ? t.match(/calc\([^)]*\)|\S+/g) : [])
  function ownOf(targets) {
    const d = fdoc(); if (!d || !d.head) return null
    const still = d.createElement("style"); still.textContent = "*,*::before,*::after{transition:none !important;animation:none !important}"; d.head.append(still)
    const off = [...d.querySelectorAll("style#pb-tweaks, style[data-pb-drag]")].filter((s) => s.sheet)
    const read = () => targets.map((s) => { let n = null; try { n = d.querySelector(s) } catch {} const [x = "0px", y = "0px"] = n ? xyOf(cs(n).translate) : []; return [x, y].map((v) => (v.includes("%") ? v : parseFloat(v) || 0)) })
    for (const s of off) s.sheet.disabled = true
    const own = read()
    for (const s of off) s.sheet.disabled = false
    read(); still.remove()   // settle back before transitions return, so nothing animates
    return own.some(([x, y]) => x || y) ? own : null
  }
  function afterTweak(label) { applyTweaks(label); paintChanges(); saveDraft(); paintTool() }
  // Undo: an unsent record goes; a sent one is sent back (to its start; a move as its reverse, marked revert)
  function undoRec(k, quiet) {
    const r = draft.tweaks[k]; if (!r) return
    delete draft.tweaks[k]
    if (r.sentAt && isMove(r.prop)) draft.tweaks[k] = { ...r, sentAt: undefined, revert: true, to: Array.isArray(r.to) ? r.to.map((x) => -x) : -r.to }
    else if (r.sentAt && r.from != null) draft.tweaks[k] = { ...r, sentAt: undefined, to: r.from }
    if (draft.tweaks[k]) { delete draft.tweaks[k].sentAt; delete draft.tweaks[k].text }   // the wording described the change, not its undoing
    if (!quiet) afterTweak(r.variant)
  }
  const unsentTweaks = () => Object.values(draft.tweaks || {}).filter((t) => !t.sentAt)
  const fmt = (v) => (v == null ? "–" : Array.isArray(v) ? "each" : typeof v === "boolean" ? (v ? "on" : "off") : typeof v === "string" ? (/^#[0-9a-f]{6}$/i.test(v) ? v : `“${v.length > 24 ? v.slice(0, 23) + "…" : v}”`) : String(Math.round(v * 100) / 100))
  const cleanText = (v) => String(v).replace(/[\u0000-\u001f<>]/g, "").replace(/\s+/g, " ").trim().slice(0, 60)
  const tweakText = (t) => typeof t.text === "string" && cleanText(t.text) ? cleanText(t.text) : isMove(t.prop) ? `${t.prop === "translate-x" ? "x" : "y"} ${Array.isArray(t.to) ? (t.revert ? "back" : "lined up") : (t.to > 0 ? "+" : "") + fmt(t.to)}${t.revert && !Array.isArray(t.to) ? " (back)" : ""}`
    : `${t.prop} ${fmt(t.from)} → ${fmt(t.to)}${t.token ? " (" + t.token + ")" : ""}`
  // everything changed on a variant, newest first: its records, the slider values (page-wide), its part notes
  // A note whose part isn't in this build (or whose variant isn't in this round) stays, with its words, and can be sent.
  const GONE = "A note on a part that’s gone", hasVariant = (l) => D.variants.some((v) => v.label === l)
  const within1 = (d, q) => { try { return d.querySelectorAll(q) } catch { return [] } }
  const docOf = (label) => { for (const f of [label === focused ? fframe : null, cardOf(label) && $("iframe", cardOf(label))]) try { const d = f && f.getAttribute("src") && f.contentDocument; if (d && d.readyState === "complete" && d.location.href !== "about:blank" && d.body && d.body.firstElementChild) return d } catch {} return null }
  function whereIs(p) {   // the part a note is on: its path, else the one part with its name. undefined: can't tell yet
    const d = docOf(p.variant); if (!d) return undefined
    const n = [...within1(d, p.path.split(" > ").map((s, i) => (i ? s : s.replace(/^(\w+)#(.+)$/, (m, t, id) => `${t}#${CSS.escape(id)}`))).join(" > "))].find((x) => x.closest("body") && (!p.part || x.getAttribute("data-part") === p.part)); if (n) return n
    const all = p.part ? within1(d, `[data-part="${CSS.escape(p.part)}"]`) : []; return all.length === 1 ? all[0] : null
  }
  const gone = (p) => !!p.path && (!hasVariant(p.variant) || whereIs(p) === null)
  const partName = (p) => (gone(p) ? GONE : `${p.variant}${p.round !== D.round ? `, round ${p.round}` : ""}: ${p.label}`)
  function changesOf(label) {
    const tw = Object.entries(draft.tweaks || {}).filter(([, t]) => t.variant === label || !hasVariant(t.variant)).map(([k, t]) => ({ k, label: t.label, text: (t.round !== D.round ? `round ${t.round}: ` : "") + tweakText(t) + (t.sentAt ? " · sent" : ""), sent: !!t.sentAt, undo: () => undoRec(k) })).reverse()
    const inSent = !unsentTune()
    const inp = Object.entries(changes()).map(([key, v]) => ({ k: "in:" + key, label: by[key].label, text: `${fmt(orig[key])} → ${fmt(v)}${by[key].unit ? " " + by[key].unit : ""}${inSent ? " · sent" : ""}`, sent: inSent, undo: () => setVal(key, orig[key]) }))
    const pn = Object.entries(draft.parts).filter(([, p]) => p.variant === label || !hasVariant(p.variant)).map(([k, p]) => ({ k, label: gone(p) ? GONE : p.round !== D.round ? `${p.label}, round ${p.round}` : p.label, text: "note: " + p.note + (p.branch ? " · own thread" : ""), note: true, open: () => openNote(k), undo: (quiet) => dropNote(k, quiet) }))
    return [...tw, ...inp, ...pn]
  }
  function paintChanges() {
    for (const c of app.querySelectorAll(".v")) { const n = changesOf(c.dataset.label).filter((x) => !x.sent && !x.k.startsWith("in:")).length; $(".v-n", c).textContent = n > 0 ? `${n} change${n === 1 ? "" : "s"}` : "" }
    if (focused) paintRail()
    if (active === "changes") paintTool()
    if (ui) paintSend()
  }

  // ---- focus: one variant, grown from its card, with the tray at the bottom (phone) or a floating dock and a tool
  // panel beside it (desktop). The stage keeps the dock's and the panel's room from the start, so nothing moves. ----
  const RM = matchMedia("(prefers-reduced-motion: reduce)"), desk = matchMedia("(min-width: 900px)")
  const fx = document.createElement("div"); fx.className = "focus"; fx.setAttribute("role", "dialog"); fx.setAttribute("aria-modal", "true"); fx.setAttribute("aria-label", "Variant in focus")
  fx.innerHTML = `<div class="f-bg"></div><div class="f-win">
    <div class="f-top"><button type="button" class="btn ico quiet f-back" aria-label="Back to all variants">${icon("back", 22)}</button><div class="f-h"><h2 tabindex="-1"><b></b><span></span></h2><p class="f-st" role="status"></p></div><span class="f-fit"></span><button type="button" class="btn f-pick" aria-pressed="false"></button></div>
    <div class="f-stage"><div class="f-canvas"></div></div>
    <section class="c-panel" aria-label="Tool"><button type="button" class="grab" data-grab aria-label="Tool height"><i></i></button><div class="p-title" data-grab><b></b><button type="button" class="btn ico quiet p-close" aria-label="Close the tool">${icon("close", 18)}</button></div><div class="p-body"></div></section>
    <div class="crumb" hidden><button type="button" class="btn quiet cr-up" data-step="-1"><span class="cr-ic">${icon("back", 18)}</span><span class="cr-p"></span></button><b class="cr-n"></b><button type="button" class="btn quiet cr-in" data-step="1">Inside</button><button type="button" class="btn quiet cr-note">Note</button></div>
    <button type="button" class="d-tab" aria-label="Show the tools" hidden><i></i></button>
    <div class="f-dock"><button type="button" class="d-grab" aria-label="Hide the tools"><i></i></button><div class="rail"><button type="button" class="btn ico quiet undo-last" aria-label="Undo the last change">${icon("undo", 20)}</button><button type="button" class="btn ico quiet sel-tog" aria-pressed="false" aria-label="Select several parts">${icon("select", 20)}</button><div class="pills" aria-label="Changes"></div><div class="selbar" hidden><span class="sel-n"></span><button type="button" class="btn quiet" data-s="clear">Clear</button><button type="button" class="btn quiet" data-s="done">Done</button></div><button type="button" class="btn on c-send"><span class="w">Send</span> <span class="n">0</span></button></div><nav class="strip" aria-label="Tools"></nav></div>
  </div>`
  const scrim = document.createElement("div"); scrim.className = "pb-scrim"; document.body.append(scrim, fx)
  const fcanvas = $(".f-canvas", fx), panel = $(".c-panel", fx), pbody = $(".p-body", fx), fdock = $(".f-dock", fx)
  let focused = null, fframe = null, mode = "select", items = [], multi = false, fit = true, active = null, ui = null
  const view = { grid: false, outlines: false }
  const tell = (msg) => { try { fframe && fframe.contentWindow && fframe.contentWindow.postMessage(msg, "*") } catch {} }
  const fdoc = () => { try { return fframe && fframe.contentDocument } catch { return null } }
  function inject(code) { try { const d = fdoc(); const sc = d.createElement("script"); sc.textContent = code; (d.body || d.documentElement).append(sc) } catch {} }
  function frameReady() {
    if (!fframe || fframe.dataset.picker || !fdoc() || fdoc().readyState !== "complete") return
    watchHands(fframe.contentWindow); inject(`(${PB.partPicker})()`); inject(`(${PB.trayFrame})(${JSON.stringify(D.grid || null)}, (${PB.previewer})("tray"))`); fframe.dataset.picker = "1"
    applyTweaks(focused, fframe); applyView(); setMode(mode, true)
    const t = TOOLS.find((x) => x.id === active); if (t && wantsPick(t)) autoPick()   // the tool opened before the variant had loaded
  }
  // defer: the frame loads after focus has revealed the dock, so a heavy variant (a 3D scene parsing its libs and
  // compiling shaders on the page's thread) can't hold up the dock
  function mountFrame(defer) {
    const v = D.variants.find((x) => x.label === focused), [w] = D.frames[size]
    const box = frame(v.src, D.frames[size], `Variant ${v.label}, ${size}, in focus`); box.classList.add("f-frame")
    fframe = $("iframe", box); fframe.loading = "eager"; items = []; paintSel()
    if (defer) { fframe.dataset.src = fframe.getAttribute("src"); fframe.removeAttribute("src") }
    fcanvas.classList.toggle("actual", size === "desktop" && !fit); if (size === "desktop" && !fit) box.style.width = `${w}px`
    fcanvas.replaceChildren(box); fframe.addEventListener("load", () => { if (!fframe || !fframe.getAttribute("src")) return; delete fframe.dataset.picker; frameReady() })
    paintFit(); return box
  }
  function paintFit() {
    const el = $(".f-fit", fx); el.replaceChildren()
    if (size === "desktop") el.append(seg("Size", [["fit", "Fit"], ["actual", "100%"]], fit ? "fit" : "actual", (v) => { fit = v === "fit"; const box = $(".f-frame", fx), [w] = D.frames[size]; fcanvas.classList.toggle("actual", !fit); if (box) box.style.width = fit ? `min(100%, ${w}px)` : `${w}px` }))
  }
  function setSize(v) { size = v; drawVariants(); if (focused) mountFrame(); if (viewing !== D.round) showRound(viewing) }
  // the frame's mode: select (the default: a click picks a part, a click inside it picks a smaller one, and the picked
  // part can be dragged and resized at once), adjust (Spacing's drags instead), inputs (as select; a pick also filters the sliders)
  function setMode(m, force) {
    if (m === mode && !force) return; mode = m; closePop(); paintCrumb()
    if (!fframe || !fframe.dataset.picker) return
    if (m === "adjust" && !fframe.dataset.adjust) { inject(`(${PB.adjuster})(${JSON.stringify(D.grid || null)}, (${PB.previewer})("adjust"))`); fframe.dataset.adjust = "1" }
    if (fframe.dataset.adjust) tell({ pb: "adjust", on: m === "adjust" })
    tell({ pb: "arrange", on: arranging() })
  }
  // Dragging a picked part moves it, except in Spacing and while a tool that needs the variant's own drags is open:
  // `arrange: false` on the tool (Product's default, so a 3D model turns), or ctx.arrange(false) for part of its time.
  let arrangeSet = null
  const arranging = () => { if (mode === "adjust") return false; if (arrangeSet !== null) return arrangeSet; const t = active && TOOLS.find((x) => x.id === active); return t ? t.arrange ?? t.id !== "product" : true }
  const setArrange = (on) => { arrangeSet = on == null ? null : !!on; tell({ pb: "arrange", on: arranging() }) }
  const wantsPick = (t) => t.mode === "adjust" || t.id === "arrange"
  function autoPick() { try { const d = fdoc(), n = d.querySelector("[data-part]") || d.body.firstElementChild; if (n && !items.length) n.click() } catch {} }
  function applyView() {
    const d = fdoc(); if (!d || !d.head) return; let st = d.getElementById("pb-view"); if (!st) { st = d.createElement("style"); st.id = "pb-view"; d.head.append(st) }
    const g = Math.max(8, (D.grid && D.grid.base) || 4)
    st.textContent = (view.grid ? `html::after{content:"";position:fixed;inset:0;pointer-events:none;z-index:2147483600;background-image:linear-gradient(rgba(42,73,196,.13) 1px,transparent 1px),linear-gradient(90deg,rgba(42,73,196,.13) 1px,transparent 1px);background-size:${g}px ${g}px}` : "") +
      (view.outlines ? `body *{outline:1px solid rgba(42,73,196,.3);outline-offset:-1px}[data-pb-tray] *,[data-pb-adjust] *{outline:0}` : "")
  }

  function openFocus(label, instant) {
    if (focused || !D.variants.some((v) => v.label === label)) return
    focused = label; multi = false; mode = "select"; arrangeSet = null; lastPart = null; paintCrumb()
    $(".f-top h2 b", fx).textContent = `Variant ${label}`; $(".f-top h2 span", fx).textContent = ` · ${D.title}, round ${D.round}`
    renderStrip(); paintPicks()
    const box = mountFrame(true), f0 = fframe
    document.body.classList.add("pb-focus"); fx.classList.add("on"); sizeDock()
    if (!(history.state && history.state.pbFocus)) history.pushState({ ...(history.state || {}), pbFocus: label }, "")
    paintRail()
    requestAnimationFrame(() => {
      sizePanel(); const from = cardOf(label) && $(".frame", cardOf(label))
      if (!instant && !RM.matches && from && from.getBoundingClientRect().width) {
        const a = from.getBoundingClientRect(), b = box.getBoundingClientRect()
        box.style.transition = "none"; box.style.transformOrigin = "0 0"; box.style.transform = `translate(${a.left - b.left}px, ${a.top - b.top}px) scale(${a.width / b.width})`
        box.getBoundingClientRect(); box.style.transition = "transform var(--d-long) var(--ease)"; box.style.transform = ""
      }
      requestAnimationFrame(() => fx.classList.add("ready"))   // the dock and top bar slide in with the grow, not after it
      // the frame loads once the dock has landed (its slide ended; the timer covers a slide that never runs)
      const load = () => { if (fframe === f0 && f0.dataset.src) { f0.src = f0.dataset.src; delete f0.dataset.src } }
      const landed = (e) => { if (e.target === fdock && e.propertyName === "transform") { fdock.removeEventListener("transitionend", landed); load() } }
      fdock.addEventListener("transitionend", landed)
      setTimeout(() => { fdock.removeEventListener("transitionend", landed); load() }, RM.matches || dockOff ? 60 : 500)
      setTimeout(() => $(".f-top h2", fx).focus({ preventScroll: true }), instant || RM.matches ? 0 : 260)
    })
  }
  function closeFocus() {
    if (!focused) return; const label = focused; closePop(); closeTool(true); fx.classList.remove("ready")
    const box = $(".f-frame", fx), card = cardOf(label), to = card && $(".frame", card)
    const finish = () => { fx.classList.remove("on", "closing"); document.body.classList.remove("pb-focus"); fcanvas.replaceChildren(); fframe = null; focused = null; items = []; multi = false; paintChanges(); const o = card && $(".open", card); if (o) o.focus({ preventScroll: true }) }
    if (RM.matches || !box || !to) return finish()
    const a = to.getBoundingClientRect(), b = box.getBoundingClientRect()
    fx.classList.add("closing"); box.style.transition = "transform var(--d-long) var(--ease)"; box.style.transform = `translate(${a.left - b.left}px, ${a.top - b.top}px) scale(${a.width / b.width})`
    setTimeout(finish, 380)
  }
  const back = () => { if (history.state && history.state.pbFocus) history.back(); else closeFocus() }
  addEventListener("popstate", () => { if (focused && !(history.state && history.state.pbFocus)) closeFocus() })
  document.addEventListener("keydown", (e) => {
    if (!focused || e.key !== "Escape" || e.defaultPrevented) return
    if (document.querySelector("#dock .sheet:not([hidden])")) return
    if (active) closeTool(); else back()
  })
  $(".f-back", fx).addEventListener("click", back)
  $(".f-pick", fx).addEventListener("click", () => togglePick(focused))

  // ---- the tool panel: rises from behind the dock (phone: half and full, dragged or flicked; desktop: full, beside
  // the item). Transform and opacity only; the body scrolls under a fixed title. ----
  let stop = "hidden"; panel.inert = true
  const dockH = () => fdock.offsetHeight
  function sizeDock() { fx.style.setProperty("--dock-h", dockH() + "px"); document.documentElement.style.setProperty("--pb-dock-h", dockH() + "px") }
  function stops() { const H = $(".f-win", fx).clientHeight, d = dockH(); if (desk.matches) return { full: Math.max(200, H - d - 32 - 84) }; const avail = H - d; return { half: Math.round(Math.min(avail * 0.6, 440)), full: avail - 64 } }
  const order = () => (desk.matches ? ["full"] : ["half", "full"])
  function place(v, anim) {
    panel.classList.toggle("anim", !!anim && !RM.matches); panel.classList.toggle("shown", v > 0); panel.inert = v <= 0
    if (desk.matches) { panel.style.transform = ""; pbody.style.height = pbody.style.flex = ""; return }
    pbody.style.flex = "none"   // else flex: 1 ignores the height, and the dock covers the end of a tall tool
    if (v > 0) pbody.style.height = Math.max(0, Math.round(v - pbody.offsetTop)) + "px"
    panel.style.transform = v <= 0 ? "" : `translateY(${Math.round(stops().full - v)}px)`
  }
  function go(n, anim = true) { const S = stops(); if (n !== "hidden" && S[n] == null) n = "full"; stop = n; place(n === "hidden" ? 0 : S[n], anim); panel.dataset.stop = n }
  function sizePanel() { if (!focused) return; sizeDock(); panel.style.height = stops().full + "px"; if (stop !== "hidden") go(stop, false) }
  addEventListener("resize", sizePanel); desk.addEventListener("change", sizePanel)
  panel.addEventListener("pointerdown", (ev) => {
    const g = ev.target.closest("[data-grab]"); if (!g || desk.matches || (ev.target.closest("button") && !ev.target.closest(".grab"))) return
    const S = stops(), names = order(), vals = names.map((n) => S[n]), lo = Math.min(...vals), hi = Math.max(...vals), y0 = ev.clientY, v0 = S[stop] || 0, pts = [[ev.timeStamp, ev.clientY]]; let moved = false, cur = v0
    try { g.setPointerCapture(ev.pointerId) } catch {}
    const mv = (m) => { const d = y0 - m.clientY; if (Math.abs(d) > 5) moved = true; if (!moved) return; let v = v0 + d; if (v > hi) v = hi + (v - hi) * 0.25; if (v < lo) v = lo - (lo - v) * 0.25; cur = v; place(v, false); pts.push([m.timeStamp, m.clientY]); if (pts.length > 6) pts.shift() }
    const up = () => { g.removeEventListener("pointermove", mv); g.removeEventListener("pointerup", up); g.removeEventListener("pointercancel", up); if (!moved) return
      const [t1, y1] = pts[0], [t2, y2] = pts[pts.length - 1], vel = (y1 - y2) / Math.max(16, t2 - t1), proj = cur + vel * 220
      if (proj < lo - 60) return closeTool()
      let best = names[0]; for (const n of names) if (Math.abs(S[n] - proj) < Math.abs(S[best] - proj)) best = n; go(best) }
    g.addEventListener("pointermove", mv); g.addEventListener("pointerup", up); g.addEventListener("pointercancel", up)
  })
  $(".grab", fx).addEventListener("click", (e) => { if (e.detail === 0 && !desk.matches) go(stop === "half" ? "full" : "half") })
  $(".grab", fx).addEventListener("keydown", (e) => { const names = order(), i = names.indexOf(stop)
    if (e.key === "ArrowUp" && i < names.length - 1) { e.preventDefault(); go(names[i + 1]) }
    if (e.key === "ArrowDown") { e.preventDefault(); if (i > 0) go(names[i - 1]); else closeTool() } })
  $(".p-close", fx).addEventListener("click", () => closeTool())

  // ---- tools: one registry. Each module says when it applies to an item and mounts its panel the first time it opens.
  // component.json or board.json "tray": "auto" (the default) takes every module that applies; a list names them. ----
  const item = { level: D.level || null, params: D.params, tray: D.tray || "auto" }
  const knob = (name, body, cls = "") => { const k = document.createElement("fieldset"); k.className = "knob " + cls; k.innerHTML = `<legend><span class="name"></span></legend>`; $(".name", k).textContent = name; k.append(body); return k }
  const grp = (title, ...kids) => { const s = document.createElement("section"); s.className = "grp"; s.innerHTML = `<div class="grp-h"><span></span></div>`; $(".grp-h span", s).textContent = title; s.append(...kids); return s }
  const btn = (label, fn, cls = "btn") => { const b = document.createElement("button"); b.type = "button"; b.className = cls; b.textContent = label; b.addEventListener("click", fn); return b }
  function stepper(key, name, val, onStep, off) {
    const row = document.createElement("div"); row.className = "row stepper"
    row.innerHTML = `<button type="button" class="btn st" data-d="-1" data-key="${esc(key)}:-1" aria-label="Less ${esc(name)}">${icon("minus", 20)}</button><output class="num"></output><button type="button" class="btn st" data-d="1" data-key="${esc(key)}:1" aria-label="More ${esc(name)}">${icon("plus", 20)}</button>`
    $("output", row).textContent = val; for (const b of row.querySelectorAll(".st")) { b.disabled = !!off; b.addEventListener("click", () => onStep(+b.dataset.d)) }
    return knob(name, row, val === "–" ? "mixed" : "")
  }
  // re-render a panel and keep keyboard focus on the same control
  function rerender(box, kids) { const a = document.activeElement, key = a && box.contains(a) && a.dataset.key; box.replaceChildren(...kids); if (key) { const n = box.querySelector(`[data-key="${CSS.escape(key)}"]`); if (n) n.focus({ preventScroll: true }) } }
  const sels = () => items.map((i) => i.sel)
  const els = () => { const d = fdoc(); if (!d) return []; return sels().map((s) => { try { return d.querySelector(s) } catch { return null } }).filter(Boolean) }
  const groupLabel = () => (items.length === 1 ? items[0].label : items.length <= 3 ? items.map((i) => i.label).join(", ") : `${items.length} parts`)
  const groupPart = () => (items.length === 1 ? items[0].part : "")
  const cs = (n) => n.ownerDocument.defaultView.getComputedStyle(n)
  const pxOf = (n, p) => { if (isMove(p)) { const k = p === "translate-x" ? 0 : 1, len = k ? n.offsetHeight : n.offsetWidth; let v = 0; for (const [, sg, x, u] of (xyOf(cs(n).translate)[k] || "").matchAll(/([+-]?)\s*([\d.]+)(px|%)/g)) v += (sg === "-" ? -1 : 1) * x * (u === "%" ? (len || 0) / 100 : 1); return Math.round(v * 100) / 100 } if (p === "z-index") { const z = parseInt(cs(n).zIndex, 10); return Number.isFinite(z) ? z : 0 } return Math.round(parseFloat(cs(n).getPropertyValue(p)) * 100) / 100 || 0 }
  // the value every selected part shares, or null when they differ (shown as "–")
  const sharedOf = (p) => { const vs = els().map((n) => pxOf(n, p)); return vs.length && vs.every((v) => v === vs[0]) ? vs[0] : null }
  const say = (v, names) => (v == null ? "–" : `${v}${names && D.grid && D.grid.names && D.grid.names[Math.abs(v)] ? " · " + D.grid.names[Math.abs(v)] : ""}`)
  const SC = ((D.grid && D.grid.scale) || [0, 4, 8, 12, 16, 24, 32, 48, 64]).slice().sort((a, b) => a - b), BASE = (D.grid && D.grid.base) || 4
  const nextOnScale = (v, dir) => (dir > 0 ? SC.find((s) => s > v + 0.5) ?? SC[SC.length - 1] : [...SC].reverse().find((s) => s < v - 0.5) ?? SC[0])
  function setAll(p, to, extra = {}, edit) { if (!items.length || !focused) return; addTweak(focused, { targets: sels(), label: groupLabel(), part: groupPart(), prop: p, from: sharedOf(p), to, ...extra }, edit) }
  function moveBy(dx, dy) { const edit = []; if (dx) addTweak(focused, { targets: sels(), label: groupLabel(), part: groupPart(), prop: "translate-x", from: 0, to: dx }, edit); if (dy) addTweak(focused, { targets: sels(), label: groupLabel(), part: groupPart(), prop: "translate-y", from: 0, to: dy }, edit); if (edit.length) stack.push(edit) }
  const isStatic = () => els().some((n) => cs(n).position === "static" && !/flex|grid/.test(cs(n.parentElement).display))
  // align and distribute: each part moves by its own amount, one record per axis
  function lineUp(how) {
    const ns = els(); if (ns.length < 2) return; const rs = ns.map((n) => n.getBoundingClientRect()), x = /left|centre|right|across/.test(how)
    const L = Math.min(...rs.map((r) => r.left)), R = Math.max(...rs.map((r) => r.right)), T = Math.min(...rs.map((r) => r.top)), B = Math.max(...rs.map((r) => r.bottom))
    let d
    if (how === "left") d = rs.map((r) => L - r.left); else if (how === "right") d = rs.map((r) => R - r.right); else if (how === "centre") d = rs.map((r) => (L + R) / 2 - (r.left + r.right) / 2)
    else if (how === "top") d = rs.map((r) => T - r.top); else if (how === "bottom") d = rs.map((r) => B - r.bottom); else if (how === "middle") d = rs.map((r) => (T + B) / 2 - (r.top + r.bottom) / 2)
    else { const k = x ? ["left", "right", "width"] : ["top", "bottom", "height"], idx = rs.map((_, i) => i).sort((a, b) => rs[a][k[0]] - rs[b][k[0]]), gap = ((x ? R - L : B - T) - rs.reduce((s, r) => s + r[k[2]], 0)) / (rs.length - 1)
      d = Array(rs.length).fill(0); let at = x ? L : T; for (const i of idx) { d[i] = at - rs[i][k[0]]; at += rs[i][k[2]] + gap } }
    d = d.map((v) => Math.round(v)); if (d.every((v) => !v)) return
    const edit = []; addTweak(focused, { targets: sels(), label: groupLabel(), part: groupPart(), prop: x ? "translate-x" : "translate-y", from: 0, to: d }, edit); stack.push(edit)
  }
  const TOOLS = [
    { id: "spacing", label: "Spacing", icon: "spacing", mode: "adjust", applies: () => true,
      mount(box) { return { paint() {
        const ns = els(); if (!ns.length) return rerender(box, [grp("Spacing", Object.assign(document.createElement("p"), { className: "hint", textContent: "No part picked" }))])
        const fields = (props) => props.map(([p, name]) => { const v = sharedOf(p); return stepper(p, name, say(v, true), (dir) => { const base = v ?? Math.max(...ns.map((n) => pxOf(n, p))); setAll(p, Math.max(p.startsWith("margin") ? -Infinity : 0, nextOnScale(base, dir))) }) })
        const flex = ns.every((n) => /flex|grid/.test(cs(n).display))
        rerender(box, [grp(groupLabel(), ...fields([["padding-top", "Top"], ["padding-right", "Right"], ["padding-bottom", "Bottom"], ["padding-left", "Left"]])),
          grp("Outside", ...fields([["margin-top", "Above"], ["margin-bottom", "Below"]])), ...(flex ? [grp("Between", ...fields([["row-gap", "Rows"], ["column-gap", "Columns"]]))] : [])])
      } } } },
    { id: "arrange", label: "Arrange", icon: "arrange", mode: "select", applies: () => true,
      mount(box) { return { paint() {
        const ns = els(); if (!ns.length) return rerender(box, [grp("Arrange", Object.assign(document.createElement("p"), { className: "hint", textContent: "No part picked" }))])
        const pos = ["translate-x", "translate-y"].map((p) => stepper(p, p === "translate-x" ? "Across" : "Down", say(sharedOf(p)), (dir) => moveBy(p === "translate-x" ? dir * BASE : 0, p === "translate-y" ? dir * BASE : 0)))
        const sz = ["width", "height"].map((p) => { const v = sharedOf(p); return stepper(p, p === "width" ? "Width" : "Height", say(v), (dir) => { const b = v ?? Math.max(...ns.map((n) => pxOf(n, p))); setAll(p, Math.max(BASE, Math.round((b + dir * BASE) / BASE) * BASE)) }) })
        const z = sharedOf("z-index"), layer = document.createElement("div"); layer.className = "bar"
        layer.append(btn("Bring forward", () => setAll("z-index", (z ?? Math.max(...ns.map((n) => pxOf(n, "z-index")))) + 1, isStatic() ? { static: true } : {})), btn("Send back", () => setAll("z-index", (z ?? Math.min(...ns.map((n) => pxOf(n, "z-index")))) - 1, isStatic() ? { static: true } : {})))
        const al = document.createElement("div"); al.className = "bar"
        for (const [h, t] of [["left", "Left"], ["centre", "Centre"], ["right", "Right"], ["top", "Top"], ["middle", "Middle"], ["bottom", "Bottom"]]) { const b = btn(t, () => lineUp(h)); b.disabled = ns.length < 2; b.dataset.key = "al:" + h; al.append(b) }
        const di = document.createElement("div"); di.className = "bar"
        for (const [h, t] of [["across", "Space across"], ["down", "Space down"]]) { const b = btn(t, () => lineUp(h)); b.disabled = ns.length < 3; b.dataset.key = "di:" + h; di.append(b) }
        rerender(box, [grp(groupLabel(), ...pos, ...sz), grp(`Layer · ${say(z)}`, layer), grp("Align", al, di)])
      } } } },
    { id: "inputs", label: "Inputs", icon: "inputs", mode: "inputs", applies: (it) => it.params.length > 0, mount(box) { box.append(tp) } },
    { id: "view", label: "View", icon: "view", mode: "select", applies: () => true,
      mount(box) {
        const tog = (name, key) => { const row = document.createElement("div"); row.className = "row opts"; row.setAttribute("role", "group"); row.setAttribute("aria-label", name)
          for (const [v, t] of [[true, "On"], [false, "Off"]]) { const b = btn(t, () => { view[key] = v; applyView(); paint() }); b.dataset.v = String(v); row.append(b) } return knob(name, row) }
        const paint = () => { for (const b of box.querySelectorAll(".opts button")) { const k = b.closest(".knob").querySelector(".name").textContent === "Grid" ? "grid" : "outlines", on = String(view[k]) === b.dataset.v; b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)) } }
        box.append(grp("Frame", seg("Frame", [["phone", "Phone"], ["desktop", "Desktop"]], size, setSize), seg("Theme", [["light", "Light"], ["dark", "Dark"]], PB.theme.v, setTheme)), grp("Overlays", tog("Grid", "grid"), tog("Outlines", "outlines")))
        paint(); return { paint } } },
    { id: "changes", label: "Changes", icon: "changes", mode: "select", applies: () => true,
      mount(box) { const ul = document.createElement("ul"); ul.className = "chg"; box.append(ul); return { paint() {
        const all = changesOf(focused); if (!all.length) return ul.replaceChildren(Object.assign(document.createElement("li"), { className: "chg-empty", textContent: countAll() ? `Nothing on this variant. ${countAll()} not sent.` : "No changes" }))
        ul.replaceChildren(...all.map((c) => { const li = document.createElement("li"); li.className = c.sent ? "sent" : ""; li.innerHTML = `<div class="what"><b></b><span></span></div>`; $("b", li).textContent = c.label; $("span", li).textContent = c.text; if (c.note) { li.insertAdjacentHTML("beforeend", noteX); $(".note-x", li).addEventListener("click", () => c.undo()) } else li.append(btn("Undo", () => c.undo(), "btn quiet")); return li }))
      } } } },
    // a hook point: product-prototype's tuner mounts into this slot (PB.tray.slot("product")); until then it is empty
    { id: "product", label: "Product", icon: "product", mode: "select", applies: (it) => it.level === "object",
      mount(box) { const s = document.createElement("div"); s.className = "pb-slot"; s.dataset.pbSlot = "product"; box.append(grp("Product", s, Object.assign(document.createElement("p"), { className: "hint", textContent: "The product tuner from product-prototype goes here." }))) } },
  ]
  const toolIds = () => (Array.isArray(item.tray) ? item.tray.filter((id) => TOOLS.some((t) => t.id === id)) : TOOLS.filter((t) => t.applies(item)).map((t) => t.id))
  const mounted = {}
  function renderStrip() {
    $(".strip", fx).replaceChildren(...toolIds().map((id) => { const t = TOOLS.find((x) => x.id === id), b = document.createElement("button"); b.type = "button"; b.className = "tool"; b.dataset.id = id; b.setAttribute("aria-pressed", "false"); b.innerHTML = `${icon(t.icon, 20)}<span></span>`; $("span", b).textContent = t.label; b.addEventListener("click", () => (active === id ? closeTool() : openTool(id))); return b }))
    markStrip()
  }
  const markStrip = () => { for (const b of fx.querySelectorAll(".strip .tool")) b.setAttribute("aria-pressed", String(b.dataset.id === active)) }
  const paintTool = () => { if (active && mounted[active] && mounted[active].api.paint) mounted[active].api.paint() }
  function openTool(id, at) {
    const t = TOOLS.find((x) => x.id === id); if (!t || !focused || !toolIds().includes(id)) return
    if (dockOff) showDock(true)
    active = id; $(".p-title b", fx).textContent = t.label
    arrangeSet = null
    if (!mounted[id]) { const box = document.createElement("div"); box.className = "tool-box enter"; box.dataset.tool = id; pbody.append(box); mounted[id] = { box, api: t.mount(box, ctx) || {} } }
    for (const [k, m] of Object.entries(mounted)) m.box.hidden = k !== id
    pbody.scrollTop = 0; markStrip(); setMode(t.mode || "select"); setArrange(arrangeSet)
    if (wantsPick(t)) autoPick()
    if (t.mode === "inputs" && items.length) tuneParts(items.map((i) => i.part).filter(Boolean))
    paintTool(); go(at || (desk.matches ? "full" : stop === "full" ? "full" : "half"))
  }
  function closeTool(quiet) { active = null; markStrip(); if (!quiet) { setMode("select"); setArrange(null) } go("hidden"); paintCrumb() }
  const ctx = { item, get label() { return focused }, frame: () => fframe, items: () => items, addTweak, setAll, setVal: (key, v) => setParam(key, v), arrange: setArrange, slot: (id) => fx.querySelector(`[data-pb-slot="${CSS.escape(id)}"]`) }

  // ---- the rail: what changed on this variant, newest first; a tap on a pill undoes it. Select mode swaps in a count. ----
  const restText = () => (countAll() ? `${countAll()} not sent` : "No changes")   // nothing on this variant, but maybe elsewhere
  function paintRail() {
    const pills = $(".pills", fx), mine = changesOf(focused).filter((c) => !c.sent)
    pills.replaceChildren(...(mine.length ? mine.map((c) => { const b = document.createElement("button"); b.type = "button"; b.className = "pill"; b.setAttribute("aria-label", `${c.note ? "Open" : "Undo"} ${c.label} ${c.text}`); b.innerHTML = `<b></b><span></span>${c.note ? "" : icon("close", 14)}`; $("b", b).textContent = c.label; $("span", b).textContent = c.text; b.addEventListener("click", c.note ? c.open : c.undo); return b }) : [Object.assign(document.createElement("span"), { className: "pills-empty", textContent: restText() })]))
    $(".undo-last", fx).disabled = !mine.some((c) => !c.note) && !stack.some((s) => s[0] && s[0].note && s[0].prev.variant === focused && !draft.parts[s[0].note])
  }
  function paintSel() {
    if (!fx) return; const on = multi || items.length > 1
    $(".selbar", fx).hidden = !on; $(".pills", fx).hidden = on; $(".sel-n", fx).textContent = `${items.length} selected`
    const t = $(".sel-tog", fx); t.setAttribute("aria-pressed", String(multi)); t.classList.toggle("on", multi)
  }
  $(".undo-last", fx).addEventListener("click", () => {
    while (stack.length) { const top = stack[stack.length - 1]
      if (top[0] && top[0].note) { stack.pop(); const { note, prev } = top[0]; if (prev.variant !== focused || draft.parts[note]) continue
        draft.parts[note] = prev; paintChanges(); saveDraft(); if (partAt && partKey(partAt.variant, partAt) === note) { if (popKey) $(".part-pop", fx).keep = null; openPop(partAt); if (lastPart) tunePart(lastPart.parts || (lastPart.part ? [lastPart.part] : [])) } return }
      if (top[0] && top[0].input) { stack.pop(); const { input, prev } = top[0]; if (vals[input] !== prev) { delete burst[input]; return setVal(input, prev) } continue }
      const steps = stack.pop().filter(({ k }) => draft.tweaks[k] && draft.tweaks[k].variant === focused && !draft.tweaks[k].sentAt)
      if (steps.length) { for (const { k, prev } of steps.reverse()) { delete draft.tweaks[k]; if (prev) draft.tweaks[k] = prev } return afterTweak(focused) } }
    const c = changesOf(focused).find((x) => !x.sent && !x.note); if (c) c.undo(true)   // never a note: only its × (or emptying it) takes one away
  })
  $(".sel-tog", fx).addEventListener("click", () => { multi = !multi; tell({ pb: "multi", on: multi }); paintSel() })
  $(".selbar", fx).addEventListener("click", (e) => { const b = e.target.closest("[data-s]"); if (!b) return; if (b.dataset.s === "clear") { tell({ pb: "clear" }); closePop() } multi = false; tell({ pb: "multi", on: false }); paintSel() })
  $(".c-send", fx).addEventListener("click", () => ui.open())

  // ---- the picked part: a chip above the dock names it, steps up to its parent or into a smaller part, and opens its
  // note. Nothing pops over the part, so it stays free to drag. ----
  let lastPart = null
  const crumb = $(".crumb", fx)
  function paintCrumb() {
    const on = !!(focused && lastPart && items.length === 1 && lastPart.part === items[0].part && lastPart.label === items[0].label && !multi && !partAt && mode !== "adjust"); crumb.hidden = !on; if (!on) return
    const t = lastPart.trail || [], parent = t.length > 1 ? t[t.length - 2] : ""
    $(".cr-n", crumb).textContent = lastPart.label || items[0].label; $(".cr-p", crumb).textContent = parent || "Larger"
    const up = $(".cr-up", crumb); up.disabled = !lastPart.canOut; up.setAttribute("aria-label", parent ? `Select ${parent}` : "Select the larger part")
    $(".cr-in", crumb).disabled = !lastPart.canIn
  }
  crumb.addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return
    if (b.dataset.step) tell({ pb: "step", dir: +b.dataset.step }); else if (b.classList.contains("cr-note") && lastPart) { openPop(lastPart); tunePart(lastPart.parts || (lastPart.part ? [lastPart.part] : [])) } })

  // ---- the dock hides: drag its handle down (or flick), and a small tab at the bottom edge brings it back. The
  // state is kept per board. Transform only; the stage's bottom room follows, and nothing in the variant moves. ----
  const DOCK_KEY = "pb-dock:" + (D.board || D.id), dtab = $(".d-tab", fx), dgrab = $(".d-grab", fx)
  let dockOff = false; try { dockOff = localStorage.getItem(DOCK_KEY) === "off" } catch {}
  // The room kept under the variant goes when the dock does, but only once that can't clamp the scroll and move the variant
  const stage = $(".f-stage", fx)
  function room() {
    if (!dockOff) return fx.classList.remove("room-off"); if (fx.classList.contains("room-off")) return
    const spare = (parseFloat(getComputedStyle(stage).paddingBottom) || 0) - (desk.matches ? 56 : 48)
    if (stage.scrollTop <= Math.max(0, stage.scrollHeight - spare - stage.clientHeight)) fx.classList.add("room-off")
  }
  stage.addEventListener("scroll", () => { if (dockOff) room() }, { passive: true })
  function showDock(on, anim = true) {
    dockOff = !on; fdock.style.transition = anim && !RM.matches ? "" : "none"; fdock.style.transform = ""; if (!anim) requestAnimationFrame(() => { fdock.style.transition = "" })
    fx.classList.toggle("dock-off", dockOff); dtab.hidden = !dockOff; fdock.inert = dockOff
    dgrab.setAttribute("aria-label", dockOff ? "Show the tools" : "Hide the tools")
    room(); if (dockOff && active) closeTool()
    try { localStorage.setItem(DOCK_KEY, dockOff ? "off" : "on") } catch {}
  }
  showDock(!dockOff, false)
  function dockDrag(ev, el) {
    const y0 = ev.clientY, H = dockH() + 24, base = dockOff ? H : 0, pts = [[ev.timeStamp, ev.clientY]]; let moved = false, cur = base
    try { el.setPointerCapture(ev.pointerId) } catch {}
    fdock.style.transition = "none"
    const mv = (m) => { const d = m.clientY - y0; if (Math.abs(d) > 5) moved = true; if (!moved) return; let v = base + d; if (v < 0) v = v * 0.25; if (v > H) v = H + (v - H) * 0.25; cur = v
      if (dockOff) { fx.classList.remove("dock-off"); dtab.hidden = true } fdock.style.transform = `translateY(${Math.round(v)}px)`; pts.push([m.timeStamp, m.clientY]); if (pts.length > 6) pts.shift() }
    const up = () => { el.removeEventListener("pointermove", mv); el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", up)
      if (!moved) return showDock(dockOff)   // a tap toggles
      const [t1, y1] = pts[0], [t2, y2] = pts[pts.length - 1], vel = (y2 - y1) / Math.max(16, t2 - t1), proj = cur + vel * 220
      showDock(proj < H / 2) }
    el.addEventListener("pointermove", mv); el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up)
  }
  dgrab.addEventListener("pointerdown", (e) => dockDrag(e, dgrab)); dtab.addEventListener("pointerdown", (e) => dockDrag(e, dtab))
  for (const el of [dgrab, dtab]) {
    el.addEventListener("click", (e) => { if (e.detail === 0) showDock(dockOff) })
    el.addEventListener("keydown", (e) => { if (e.key === "ArrowDown" && !dockOff) { e.preventDefault(); showDock(false); dtab.focus() } if (e.key === "ArrowUp" && dockOff) { e.preventDefault(); showDock(true); dgrab.focus() } })
  }

  // ---- part notes: a picked part's note (the chip's Note) floats over the variant, above the part, so nothing moves ----
  let partAt = null
  const partKey = (label, m) => `${label}:${m.path}`
  let popKey = null
  function closePop() { const p = fx.querySelector(".part-pop"); if (p) { if (p.keep) p.keep(); p.remove(); popKey = null; flushDraft() } if (partAt) { partAt = null; paintCrumb() } }
  function placePop(rect) {
    const pop = fx.querySelector(".part-pop"); if (!pop || !partAt || !fframe) return
    const s = fframe.getBoundingClientRect().width / (+fframe.width || 1), fb = fframe.getBoundingClientRect(), cb = fcanvas.getBoundingClientRect(), r = rect || partAt.rect, h = pop.offsetHeight
    const left = fb.left - cb.left + r.x * s, top = fb.top - cb.top + r.y * s
    pop.style.left = `${Math.max(0, Math.min(left, cb.width - pop.offsetWidth))}px`
    // above the part, else below it, and always inside what the stage shows over the dock, so its buttons can be reached
    const st = $(".f-stage", fx).getBoundingClientRect(), lo = st.top - cb.top + 8, hi = st.bottom - cb.top - (dockOff ? 40 : dockH() + (desk.matches ? 24 : 8)), above = top - h - 8, below = top + r.h * s + 8
    pop.style.top = `${Math.max(lo, Math.min(above >= lo ? above : below, hi - h))}px`
  }
  // a note's own ×: 44 px to hit, a small mark, and its place kept whether or not there is a note to delete
  const noteX = `<button type="button" class="note-x" data-k="remove" aria-label="Delete note" title="Delete note">${icon("close", 14)}</button>`
  function dropNote(k, quiet) {   // quiet: Undo last itself took it away, so it isn't offered back
    const prev = draft.parts[k]; if (!prev) return; delete draft.parts[k]; if (quiet !== true) stack.push([{ note: k, prev: { ...prev } }])
    paintChanges(); saveDraft()
  }
  // the note for a part: under its own path, or one written before the part moved in a new build
  function noteKey(label, m) {
    const key = partKey(label, m); if (draft.parts[key] || !m.part) return key
    const d = docOf(label), n = d && [...within1(d, m.path)][0]; if (!n) return key
    const e = Object.entries(draft.parts).find(([, p]) => p.variant === label && p.part === m.part && p.path !== m.path && whereIs(p) === n); return e ? e[0] : key
  }
  // a note from the Changes list or the rail: its box, beside the part, or on its own when the part is gone
  function openNote(k) {
    const p = draft.parts[k]; if (!p || !focused) return; const n = p.variant === focused && p.path ? whereIs(p) : null, r = n && n.getBoundingClientRect()
    if (active) closeTool(); openPop({ key: k, name: partName(p), was: p, label: p.label, part: p.part, path: p.path, text: p.text, rect: r ? { x: r.left, y: r.top, w: r.width, h: r.height } : { x: 0, y: 0, w: 0, h: 0 } })
  }
  function openPop(m) {
    closePop(); const label = focused; partAt = { variant: label, ...m }
    const key = m.key || noteKey(label, m), old = (draft.parts[key] || {}).note || ""; popKey = key
    const pop = document.createElement("div"); pop.className = "part-pop enter"; pop.setAttribute("role", "dialog")
    pop.innerHTML = `<div class="pp-label"></div><div class="bar pp-step"><button type="button" class="btn" data-step="-1">Larger part</button><button type="button" class="btn" data-step="1">Smaller part</button></div><div class="pp-note"><textarea placeholder="What should change here?"></textarea>${noteX}</div><label class="pp-branch"><input type="checkbox"> Make it its own thread</label><div class="bar"><button type="button" class="btn" data-k="done">Done</button></div>`
    const [out, inn] = pop.querySelectorAll("[data-step]"); out.disabled = !m.canOut; inn.disabled = !m.canIn
    for (const b of [out, inn]) b.addEventListener("click", () => tell({ pb: "step", dir: +b.dataset.step }))
    const br = $(".pp-branch input", pop); br.checked = !!(draft.parts[key] || {}).branch
    $(".pp-label", pop).textContent = m.name || `${label}: ${m.trail && m.trail.length > 1 ? m.trail.join(" › ") : m.label}`
    const ta = $("textarea", pop), x = $(".note-x", pop), mark = () => { x.style.visibility = draft.parts[key] ? "" : "hidden" }; ta.value = old; mark()
    const keep = () => { const t = ta.value; if (t.trim()) draft.parts[key] = m.was ? { ...m.was, note: t, branch: br.checked || undefined } : { variant: label, part: m.part || "", label: m.label, path: m.path, text: m.text || "", round: D.round, note: t, ...(br.checked ? { branch: true } : {}) }; else delete draft.parts[key]; mark(); paintChanges(); saveDraft() }
    const was = draft.parts[key] ? { ...draft.parts[key] } : null; let full = was
    const typed = () => { keep(); if (draft.parts[key]) full = { ...draft.parts[key] } }
    ta.addEventListener("input", typed); br.addEventListener("change", typed)
    // closing the box: words that arrived without an input event (dictation) are kept, and a note emptied by hand can be undone
    pop.keep = () => { if (ta.value.trimEnd() !== ((draft.parts[key] || {}).note || "").trimEnd() && (ta.value.trim() || draft.parts[key])) typed(); if (full && !draft.parts[key] && !ta.value.trim() && !dropped) { dropped = true; stack.push([{ note: key, prev: full }]); paintChanges() } }
    let dropped = false; ta.addEventListener("input", () => { dropped = false })
    pop.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); closePop() } })
    pop.addEventListener("click", (e) => { const b = e.target.closest("button[data-k]"); if (!b) return; if (b.dataset.k === "remove") { dropped = true; dropNote(key); ta.value = ""; br.checked = false; mark(); return ta.focus({ preventScroll: true }) } closePop() })
    fcanvas.append(pop); placePop(m.rect); paintCrumb(); ta.focus({ preventScroll: true })
  }
  window.addEventListener("message", (e) => {
    const d = e.data; if (!d || !fframe || e.source !== fframe.contentWindow) return
    if (d.pb === "part") { lastPart = d; if (partAt && !multi) openPop(d); if (mode === "adjust") tell({ pb: "adjust", on: true }); tunePart(d.parts || (d.part ? [d.part] : [])) }
    if (d.pb === "sel") { items = d.items || []; multi = !!d.multi; if (items.length > 1) { closePop(); tuneParts(items.map((i) => i.part).filter(Boolean)) } if (!items.length) closePop(); paintSel(); paintTool(); paintCrumb() }
    if (d.pb === "tweak" && mode === "adjust" && typeof d.sel === "string" && Number.isFinite(d.to) && Number.isFinite(d.from)) addTweak(focused, { targets: [d.sel], label: d.label, part: d.part, prop: d.prop, from: d.from, to: d.to })
    if (d.pb === "move" && arranging() && (Number.isFinite(d.dx) || Number.isFinite(d.dy))) moveBy(+d.dx || 0, +d.dy || 0)
    if (d.pb === "resize" && arranging() && Number.isFinite(d.w) && Number.isFinite(d.h)) { const edit = [], f = Array.isArray(d.from) ? d.from : []; setAll("width", d.w, Number.isFinite(f[0]) ? { from: f[0] } : {}, edit); setAll("height", d.h, Number.isFinite(f[1]) ? { from: f[1] } : {}, edit); stack.push(edit) }
    if (d.pb === "rect" && partAt) placePop(d.rect)
    if (d.pb === "set" && !setParam(d.key, d.value, true)) console.warn("pb:set ignored", String(d.key).slice(0, 40))
  })
  // A variant (or a tool, through ctx.setVal) sets a declared input. The value is checked against the param: a number
  // within its hard limits (a value past min or max widens the slider), a #rrggbb colour, one of the options, a boolean
  // toggle, or text (cleaned, cut to maxLength). It then goes the way an Inputs change goes. A stream of sets on one
  // key (a drag) is one change: one Undo last brings back the value from before it.
  // A variant that answers pb:values late sends back a value the input has already left. Taken as a change, it would
  // be broadcast, answered late again, and so on for ever. So a set that matches a value broadcast in the last second is
  // dropped, unless someone is using the variant itself (a press, or a key or wheel, until 120 ms after): then it is a
  // real change, such as a colour wheel dragged back to where it was.
  const said = {}; let hands = false, handsAt = -1e9
  function sendVals() {
    const now = performance.now(), was = PB.msg && PB.msg.values; PB.msg = paramsMsg()
    if (was) for (const [k, v] of Object.entries(was)) if (v !== vals[k]) said[k] = [...(said[k] || []).filter((s) => now - s.at < 1000), { v, at: now }]
    broadcast(PB.msg)
  }
  function watchHands(w) {
    hands = false; const on = (t, f) => w.addEventListener(t, f, { capture: true, passive: true }), used = () => { handsAt = performance.now() }
    on("pointerdown", (e) => { if (e.button === 0) hands = true }); for (const t of ["pointerup", "pointercancel"]) on(t, () => { if (hands) used(); hands = false })
    on("pointermove", (e) => { if (hands && !e.buttons) { used(); hands = false } }); w.addEventListener("blur", () => { hands = false })
    on("keydown", used); on("wheel", used)
  }
  function lateEcho(key, v) {
    const now = performance.now(); if (hands || now - handsAt < 120) return false
    return (PB.msg && PB.msg.values[key] === v) || (said[key] || []).some((s) => s.v === v && now - s.at < 1000)
  }
  const burst = {}
  function setParam(key, x, fromFrame) {
    const p = typeof key === "string" && Object.hasOwn(by, key) ? by[key] : null; if (!p || !knobs[key]) return false
    if (p.type === "range") { if (typeof x !== "number" || !Number.isFinite(x) || x < (p.hard?.[0] ?? -Infinity) || x > (p.hard?.[1] ?? Infinity)) return false }
    else if (!okVal(p, x)) return false
    if (norm(p, x) === vals[key]) return true   // already there: a variant that answers pb:values with a set must not loop
    if (fromFrame && lateEcho(key, norm(p, x))) return true
    if (!(key in burst)) stack.push([{ input: key, prev: vals[key] }])
    clearTimeout(burst[key]); burst[key] = setTimeout(() => delete burst[key], 600)
    setVal(key, x); return true
  }
  // product-prototype and other skills add or replace a tool before a variant opens: PB.tray.register({id, label, icon, applies, mount})
  PB.tray = { open: openFocus, close: back, tool: openTool, closeTool, slot: ctx.slot, register(m) { const i = TOOLS.findIndex((t) => t.id === m.id); if (i >= 0) TOOLS[i] = m; else TOOLS.push(m)
    const was = mounted[m.id]; if (was) { was.box.remove(); delete mounted[m.id] }   // a tool that arrives late replaces the one already open
    if (focused) { renderStrip(); if (active === m.id) openTool(m.id, stop) } }, dock: (on) => showDock(on), get state() { return { focused, active, stop, mode, items, multi, dockOff, tweaks: draft.tweaks, parts: draft.parts, count: countAll() } } }

  // ---- sliders: the tuner's notched field (product-prototype reference/tune.md) ----
  const groups = [...new Set(D.params.map((p) => p.group || "Settings"))]
  const knobs = {}
  for (const g of groups) {
    const box = document.createElement("section"); box.className = "grp"
    box.innerHTML = `<div class="grp-h"><span></span><button type="button" class="btn quiet" data-reset-group>Reset</button></div>`
    $(".grp-h span", box).textContent = g
    for (const p of D.params.filter((x) => (x.group || "Settings") === g)) {
      const k = document.createElement("fieldset"); k.className = "knob"; k.dataset.part = p.part || ""
      const whose = p.owner ? ` · ${p.owner === "context" ? "brand source" : p.owner}'s` : ""
      if (p.type === "color") {   // swatches in one tap, then any hex in the picker
        k.innerHTML = `<legend><span class="name"></span><button type="button" class="orig" title="Back to the built value"></button><span class="warn"></span></legend><div class="row sw-row" role="group"></div>`
        $(".name", k).textContent = p.label + whose; $(".orig", k).textContent = "built: " + orig[p.key]; $(".sw-row", k).setAttribute("aria-label", p.label)
        for (const o of p.options || []) { const b = document.createElement("button"); b.type = "button"; b.className = "sw"; b.style.setProperty("--sw", o.value); b.title = o.label; b.setAttribute("aria-label", o.label); b.dataset.v = o.value.toLowerCase(); b.addEventListener("click", () => setVal(p.key, o.value.toLowerCase())); $(".sw-row", k).append(b) }
        const pick = document.createElement("input"); pick.type = "color"; pick.className = "sw-pick"; pick.setAttribute("aria-label", `${p.label}: any colour`); pick.addEventListener("input", () => setVal(p.key, pick.value.toLowerCase())); $(".sw-row", k).append(pick)
        $(".orig", k).addEventListener("click", () => setVal(p.key, orig[p.key]))
        knobs[p.key] = { k, pick }; box.append(k); continue
      }
      if (p.type === "text") {   // one fillable field; the variant follows as you type, about 150 ms behind
        k.innerHTML = `<legend><span class="name"></span><button type="button" class="orig" title="Back to the built value">built</button><span class="warn"></span></legend><input type="text" class="tx" autocomplete="off">`
        $(".name", k).textContent = p.label + whose; const tx = $(".tx", k); tx.setAttribute("aria-label", p.label); if (p.maxLength) tx.maxLength = p.maxLength
        let tm = 0; tx.addEventListener("input", () => { clearTimeout(tm); tm = setTimeout(() => { tm = 0; setVal(p.key, tx.value, "text") }, 150) })
        PB.leaving.add(() => { if (!tm) return; clearTimeout(tm); tm = 0; vals[p.key] = norm(p, tx.value); afterChange() })   // the page is left before the words settled: saved now, drawn later
        $(".orig", k).addEventListener("click", () => setVal(p.key, orig[p.key]))
        knobs[p.key] = { k, tx }; box.append(k); continue
      }
      if (p.type !== "range") {
        const opts = p.type === "toggle" ? [[true, "On"], [false, "Off"]] : p.options.map((o) => [o.value, o.label])
        k.innerHTML = `<legend><span class="name"></span><button type="button" class="orig" title="Back to the built value"></button><span class="warn"></span></legend><div class="row opts" role="group"></div>`
        $(".name", k).textContent = p.label + whose; $(".orig", k).textContent = "built: " + (opts.find(([v]) => v === orig[p.key]) || [, String(orig[p.key])])[1]
        $(".opts", k).setAttribute("aria-label", p.label)
        for (const [v, label] of opts) { const b = document.createElement("button"); b.type = "button"; b.className = "btn"; b.textContent = label; b.dataset.v = JSON.stringify(v); b.addEventListener("click", () => setVal(p.key, v)); $(".opts", k).append(b) }
        $(".orig", k).addEventListener("click", () => setVal(p.key, orig[p.key]))
        knobs[p.key] = { k }; box.append(k); continue
      }
      const stepper = p.control === "stepper"   // a count or a fine value: − and + by one step, the number typed in between
      k.innerHTML = `<legend><span class="name"></span><button type="button" class="orig" title="Back to the built value"></button><span class="warn"></span></legend><div class="row${stepper ? " stepper" : ""}">${stepper ? `<button type="button" class="btn st" data-d="-1" aria-label="Less">${PB.icon("minus", 20)}</button>` : `<input type="range" aria-label="">`}<label class="num"><input type="number" inputmode="decimal" aria-label=""><span></span></label>${stepper ? `<button type="button" class="btn st" data-d="1" aria-label="More">${PB.icon("plus", 20)}</button>` : ""}</div>`
      $(".name", k).textContent = p.label + whose; $(".orig", k).textContent = `${orig[p.key]}${p.unit ? " " + p.unit : ""}`
      const r = $("input[type=range]", k), n = $("input[type=number]", k)
      if (stepper) for (const b of k.querySelectorAll(".st")) b.addEventListener("click", () => setVal(p.key, vals[p.key] + +b.dataset.d * (p.step || 1)))
      if (r) r.setAttribute("aria-label", p.label); n.setAttribute("aria-label", `${p.label}${p.unit ? " in " + p.unit : ""}`); $(".num span", k).textContent = p.unit || ""
      n.step = p.step || "any"; if (r) { r.step = n.step; r.addEventListener("input", () => setVal(p.key, +r.value, "range")) }
      n.addEventListener("change", () => { if (n.value !== "" && Number.isFinite(+n.value)) setVal(p.key, +n.value, "num"); else paintKnob(p.key) })
      $(".orig", k).addEventListener("click", () => setVal(p.key, orig[p.key]))
      knobs[p.key] = { k, r, n }; box.append(k)
    }
    $("[data-reset-group]", box).addEventListener("click", () => { for (const p of D.params.filter((x) => (x.group || "Settings") === g)) setVal(p.key, orig[p.key], null, true); afterChange() })
    $(".groups", tp).append(box)
  }
  // ---- parts: with many params, choosing a part shows only the controls that move it ----
  const partNames = [...new Set(D.params.map((p) => p.part).filter(Boolean))]
  let part = ""
  let partSet = []   // several picked parts: their sliders together
  function showPart(x) {
    part = x; if (x !== null) partSet = []
    for (const [key, { k }] of Object.entries(knobs)) k.hidden = (partSet.length ? !partSet.includes(k.dataset.part) : !!part && k.dataset.part !== part) || !whenOk(by[key])
    for (const box of tp.querySelectorAll(".grp")) box.hidden = ![...box.querySelectorAll(".knob")].some((k) => !k.hidden)
    for (const b of tp.querySelectorAll(".parts button")) b.setAttribute("aria-pressed", String((b.dataset.v || "") === part))
  }
  // a picked part with its own sliders: the panel shows that part's sliders, nearest named part first ("Her foot" before "Her")
  function tunePart(ids) {
    const x = ids.find((p) => partNames.includes(p)); const pop = fx.querySelector(".part-pop"); if (!x) return
    showPart(x)
    if (pop && toolIds().includes("inputs") && !pop.querySelector(".pp-tune")) { const n = D.params.filter((p) => p.part === x).length, b = document.createElement("button"); b.type = "button"; b.className = "btn quiet pp-tune"; b.textContent = `${partLabel(x)}: ${n} slider${n === 1 ? "" : "s"}`
      b.addEventListener("click", () => { openTool("inputs"); showPart(x); pbody.scrollTop = 0; const i = tp.querySelector(".knob:not([hidden]) input, .knob:not([hidden]) .row button"); if (i) i.focus({ preventScroll: true }) })
      pop.querySelector(".pp-label").after(b); if (partAt && partAt.rect) placePop(partAt.rect) }
  }
  function tuneParts(ids) { const xs = [...new Set(ids.filter((p) => partNames.includes(p)))]; if (!xs.length) return; if (xs.length === 1) return showPart(xs[0]); partSet = xs; showPart(null); part = "" }
  const partLabel = (x) => (D.parts || {})[x] || x.replace(/[-_.]+/g, " ")
  // With many controls, start on the first part, so the panel opens short
  if (partNames.length > 1) { const first = D.params.length > 16 ? partNames[0] : ""; const pr = $(".parts", tp); pr.hidden = false; pr.append(seg("Part", [["", "All"], ...partNames.map((x) => [x, partLabel(x)])], first, showPart)); if (first) showPart(first) }
  else showPart("")
  $("[data-reset-all]", tp).addEventListener("click", () => { for (const p of D.params) setVal(p.key, orig[p.key], null, true); afterChange() })
  function clampHard(p, x) { const lo = p.hard?.[0] ?? -Infinity, hi = p.hard?.[1] ?? Infinity; return Math.min(hi, Math.max(lo, x)) }
  // the value as it is stored: a number on its step and inside the hard limits, a lower-case colour, clean text
  function norm(p, x) { if (p.type === "color") return x.toLowerCase(); if (p.type === "text") return textOk(p, x); if (p.type !== "range") return x
    x = clampHard(p, x); if (p.step) x = clampHard(p, Math.round(x / p.step) * p.step); return Math.round(x * 1e4) / 1e4 }
  function setVal(key, x, from, quiet) {
    const p = by[key]; if (!okVal(p, x)) return
    x = norm(p, x)
    if (p.type !== "range") { vals[key] = x; paintKnob(key, from); if (!quiet) afterChange(); return }
    const [lo, hi] = range[key]; if (x < lo) range[key][0] = x; if (x > hi) range[key][1] = x // a typed value past the range widens it
    vals[key] = x; paintKnob(key, from); if (!quiet) afterChange()
  }
  function paintKnob(key, from) {
    const { k, r, n } = knobs[key]
    if (by[key].type === "color") { for (const b of k.querySelectorAll(".sw")) { const on = b.dataset.v === vals[key]; b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)) } knobs[key].pick.value = vals[key]; k.classList.toggle("changed", vals[key] !== String(orig[key]).toLowerCase()); return }
    if (by[key].type === "text") { if (from !== "text" && document.activeElement !== knobs[key].tx) knobs[key].tx.value = vals[key]; k.classList.toggle("changed", vals[key] !== orig[key]); return }
    if (by[key].type !== "range") { for (const b of k.querySelectorAll(".opts button")) { const on = JSON.parse(b.dataset.v) === vals[key]; b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)) } k.classList.toggle("changed", vals[key] !== orig[key]); return }
    if (r) { r.min = range[key][0]; r.max = range[key][1]; if (from !== "range") r.value = vals[key] } if (from !== "num") n.value = vals[key]
    k.classList.toggle("changed", vals[key] !== orig[key])
  }
  // ---- checks from the component's check lib: check(values, measure) -> [{id, label, bad, why, part}] ----
  let libCheck = null
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"); svg.setAttribute("aria-hidden", "true"); svg.style.cssText = "position:absolute;width:0;height:0;overflow:hidden"
  const txt = document.createElementNS("http://www.w3.org/2000/svg", "text"); svg.append(txt); document.body.append(svg)
  // width of a line of text in the units of size, with the page's loaded fonts
  const asked = new Set()   // a font is requested once: one that never loads would otherwise be asked for again on every paint
  const measure = (text, f = {}) => { txt.textContent = String(text); txt.setAttribute("font-family", f.family || "sans-serif"); txt.setAttribute("font-size", "100"); txt.setAttribute("font-weight", f.weight || 400); txt.setAttribute("font-stretch", f.stretch || "normal"); const spec = `${f.weight || 400} 16px ${/["',]/.test(f.family || "") ? f.family : JSON.stringify(f.family || "sans-serif")}`; try { if (f.family && !asked.has(spec) && !document.fonts.check(spec)) { asked.add(spec); document.fonts.load(spec).catch(() => {}) } } catch {} txt.setAttribute("letter-spacing", (f.letterSpacing || 0) * 100); return (txt.getComputedTextLength() / 100) * (f.size || 1) }
  if (D.check) {
    for (const href of D.fonts || []) { const l = document.createElement("link"); l.rel = "stylesheet"; l.href = href; document.head.append(l) }
    // A font that finishes loading re-runs the checks, so the first result never stands on fallback metrics
    let queued = 0; document.fonts.addEventListener("loadingdone", () => { if (!queued) queued = requestAnimationFrame(() => { queued = 0; paintChecks() }) })
    import("./" + D.check).then(async (m) => { await document.fonts.ready; libCheck = m.check; paintChecks() }).catch((e) => { libCheck = () => [{ id: "lib", label: "Checks", bad: true, why: "The check module didn't load: " + e.message }]; paintChecks() })
  }
  function paintChecks() {
    let more = []; if (libCheck) try { more = libCheck({ ...vals }, measure) || [] } catch (e) { more = [{ id: "lib", label: "Checks", bad: true, why: "The check module failed: " + e.message }] }
    const res = [...D.rules.map((r) => ({ ...r, bad: !!evalRule(r) })), ...more.map((r) => ({ id: r.id, label: r.label, bad: !!r.bad, why: r.why || "", part: r.part || null }))]
    $(".checks", tp).replaceChildren(...res.map((r) => { const c = document.createElement(r.part && partNames.includes(r.part) ? "button" : "span"); c.className = "chip" + (r.bad ? " bad" : ""); c.textContent = r.label; c.title = r.bad ? r.why : "OK"; if (c.tagName === "BUTTON") { c.type = "button"; c.addEventListener("click", () => showPart(part === r.part ? "" : r.part)) } return c }))
    // A broken rule's reason sits on the top border of the slider it names, so nothing below moves.
    const why = {}; for (const r of res) if (r.bad) { const k = (String(r.if).match(RULE) || [])[1]; if (k && knobs[k]) (why[k] ||= []).push(r.why) }
    for (const [k, { k: el }] of Object.entries(knobs)) { const w = $(".warn", el), t = (why[k] || []).join(" "); w.textContent = t; w.title = t; el.classList.toggle("bad", !!t) }
  }
  // A change is kept on this device at once (the store writes to the board when changes settle, and tries when the page is left); drawing it
  // waits for a frame, or 200 ms when the page gets none
  let raf = 0, late = 0
  function afterChange() { saveTune(); cancelAnimationFrame(raf); raf = requestAnimationFrame(show); late ||= setTimeout(show, 200) }
  function show() { cancelAnimationFrame(raf); clearTimeout(late); late = 0; sendVals(); paintChecks(); D.params.forEach((p) => paintKnob(p.key)); if (D.params.some((p) => p.when)) showPart(part); paintChanges() }

  // ---- saving: tune/<id> = {component, base, changes, at} and picks/<id> = the draft: {round, pick, notes, parts, tweaks,
  // readiness, extra, v, at}. v holds each entry's stamp (pb-shared.js ledger). This device keeps a copy too, written with
  // every keystroke, so closing the tab, a reload or a lost connection never takes a note. ----
  let db = null, noBoard = false, out = null, sends = [], sendsRead = false
  const state = (t) => { $(".save", tp).textContent = t }
  // This device's copy goes by the page's own slug: two boards can share a title, and their pages an origin
  const scope = D.slug ? `${D.slug}:${D.id}` : "", J = `pb-draft:${D.slug || D.board}:${D.id}`, OUT = J + ":out", J0 = `pb-draft:${D.board}:${D.id}`
  // unsaved: "" | "saving" | "failed" (trying again) | "stuck" (refused). overdue: what hasn't reached the board for a while
  let tuneStore = null, draftStore = null, editedBeforeRead = false, unsaved = { draft: "", tune: "" }, kept = { draft: true, tune: true, out: true }, overdue = false, dueTimer = null
  const saves = (k) => (s) => {
    if (unsaved[k] === s) return; unsaved[k] = s; const any = unsaved.draft || unsaved.tune, bad = [unsaved.draft, unsaved.tune].some((x) => x === "failed" || x === "stuck")
    if (!any) { clearTimeout(dueTimer); dueTimer = null; overdue = false } else if (bad) overdue = true; else if (!dueTimer) dueTimer = setTimeout(() => { overdue = true; paintSend() }, 4000)
    paintSend()
  }
  const tuneSpare = `pb:${scope || location.pathname}:tune/${D.id}:unsaved`
  function tuneBody() { return { component: D.id, base: D.base, changes: changes(), sentChanges, at: new Date().toISOString() } }
  function saveTune() { const b = tuneBody(); kept.tune = PB.local.set(tuneSpare, b); if (!tuneStore) { editedBeforeRead = true; saves("tune")("saving"); return } tuneStore.save(b) }
  // The copy on this device, shared by its tabs: read, merged, written. Sends on their way have a record of their own
  function keep() {
    const was = PB.local.get(J)
    if (was && was.doc) { if (composing) waiting.push([was.doc, true]); else { const r = L.merge(was.doc); if (r.ids.length) { settleRound(); repaint(r.ids) } } }
    kept.draft = PB.local.set(J, { doc: L.doc() })
  }
  const outs = () => PB.local.get(OUT) || {}
  function keepOut(o, gone) { const all = outs(); for (const [id, x] of Object.entries(all)) if (!(Date.parse(x.at) > Date.now() - 30 * 864e5)) delete all[id]; if (gone) delete all[o.id]; else all[o.id] = o; kept.out = PB.local.set(OUT, Object.keys(all).length ? all : null) }
  function saveDraft(again) { L.stamp(); keep(); if (draftStore) draftStore.save(L.doc(), again === true); else saves("draft")(noBoard ? "stuck" : "saving"); paintChanges() }
  const flushDraft = () => { if (draftStore) draftStore.flush() }
  // Another copy of the draft (the database's, another tab's, this device's own): merged in, never written over
  let composing = false, waiting = []
  document.addEventListener("compositionstart", () => { composing = true }); document.addEventListener("compositionend", () => setTimeout(() => { composing = false; for (const w of waiting.splice(0)) absorb(...w) }, 0))
  function absorb(doc, quiet) {
    if (composing) { waiting.push([doc, quiet]); return }
    const r = L.merge(doc), moved = settleRound(); if (r.ids.length || moved) repaint(r.ids)
    if (moved || (r.behind && !quiet)) saveDraft(true)
    if (doc && !doc.v && sendsRead) settleOld()
  }
  // A new round: what was written on an earlier one and never sent stays, marked with its round (the ledger lists it
  // under the same id, so a send or a delete on any device takes it everywhere). Changes that were sent are in this round.
  function settleRound() { let moved = false; for (const [k, t] of Object.entries(draft.tweaks)) if (+t.round < D.round && (t.sentAt || t.revert)) { delete draft.tweaks[k]; moved = true } return moved }
  function repaint(ids) {
    if (!drawn) return
    paintPicks(); paintReady(); D.variants.forEach((v) => applyTweaks(v.label))
    for (const [l, nf] of Object.entries(notes)) if (ids.includes(`n:${l}@${D.round}`)) nf.sync(draft.notes[l]); else nf.set(draft.notes[l])
    const ta = $(".part-pop textarea", fx); if (ta && popKey && ids.includes(L.partId(popKey))) syncText(ta, (draft.parts[popKey] || {}).note || "")
    if (ids.includes("extra")) { const n = $("#dock .sheet textarea"); if (n) syncText(n, draft.extra || "") }
    if (reasonNf && ids.includes("readiness") && typeof (draft.readiness || {}).blocked === "string") reasonNf.sync(draft.readiness.blocked)
    paintChanges(); paintTool()
  }
  function restoreTune(t) {
    sentChanges = t.sentChanges || "[]"
    for (const p of D.params) vals[p.key] = p.key in (t.changes || {}) && okVal(p, t.changes[p.key]) ? (p.type === "range" ? clampHard(p, t.changes[p.key]) : t.changes[p.key]) : orig[p.key]
    for (const p of D.params) paintKnob(p.key); sendVals(); paintChecks(); paintChanges()
  }
  function offer(t) {
    const o = $(".offer", tp); o.hidden = false
    o.innerHTML = `<p>Saved slider values from an earlier build are here. Use them on this build?</p><div class="bar"><button type="button" class="btn on" data-k="restore">Restore</button><button type="button" class="btn" data-k="discard">Discard</button></div>`
    o.onclick = (e) => { const b = e.target.closest("button[data-k]"); if (!b) return; o.hidden = true; o.onclick = null; if (b.dataset.k === "restore") restoreTune(t); else sentChanges = "[]"; tuneStore.save(tuneBody()) }
  }
  function attach() {
    if (D.params.length) { tuneStore = store(db, `tune/${D.id}`, { scope, onState: state, onSave: saves("tune"), onRemote: (t) => {
      if (!t || t.component !== D.id) return
      if (t.base === D.base) { if (!editedBeforeRead) restoreTune(t); else saveTune() }
      else if (Object.entries(t.changes || {}).some(([k, v]) => k in orig && orig[k] !== v) && canon(t.changes) !== t.sentChanges) offer(t) // unsent values from another build, not yet built in
    } }); if (editedBeforeRead) saveTune() }
    noBoard = !db; draftStore = store(db, `picks/${D.id}`, { scope, each: true, onSave: (s) => saves("draft")(noBoard && countAll() ? "stuck" : s), onRemote: (d) => absorb(d) })
    if (L.list().size) draftStore.save(L.doc()); if (noBoard && countAll()) saves("draft")("stuck")
    if (db) watchSends()
  }

  // ---- send ----
  const unsentTune = () => (canon(changes()) !== sentChanges && Object.keys(changes()).length ? 1 : 0)
  // what the send says about readiness, or "" when nothing changes (a blocked with no reason yet says nothing)
  const readyWant = () => { const w = draft.readiness || {}; return [typeof w.blocked === "string" && w.blocked.trim() ? `Blocked: ${w.blocked.trim()}` : "", w.blocked === null ? "Unblocked" : "", w.ready === true ? "Ready for dev" : w.ready === false ? "Not ready" : ""].filter(Boolean).join(", ") }
  const noteCount = () => Object.values(draft.notes).filter((t) => String(t || "").trim()).length
  const extraText = () => String(draft.extra || "").trim()
  function countAll() { return (draft.pick ? 1 : 0) + noteCount() + Object.keys(draft.parts).length + unsentTweaks().length + unsentTune() + (readyWant() ? 1 : 0) + (extraText() ? 1 : 0) }
  // inputs ride twice: as "changes" (pb.mjs apply writes them into the params) and, for a param with a --p-* variable, as a
  // record on :root, so pasting a send's tweaks shows every change at once (reference/tray.md)
  const inputRecords = () => (unsentTune() ? Object.entries(changes()).filter(([k]) => by[k].css).map(([k, v]) => ({ variant: "all", round: D.round, size, targets: [":root"], label: by[k].label, part: by[k].part || "", prop: by[k].css, from: orig[k], to: v, token: null, ...(by[k].unit ? { unit: by[k].unit } : {}), ...(by[k].type === "text" || by[k].type === "color" ? { type: by[k].type } : {}), param: k })) : [])
  const bodyNow = (id) => ({ ledger: 1, at: new Date().toISOString(), status: "open", kind: "component", component: D.id, title: D.title, round: D.round, base: D.base, to: D.owner || null, pick: draft.pick, parts: Object.values(draft.parts).map((p) => ({ ...p, ...(gone(p) ? { gone: true } : {}) })), tweaks: [...unsentTweaks().map(({ sentAt, ...t }) => t), ...inputRecords()], notes: Object.fromEntries(Object.entries(draft.notes).filter(([, t]) => String(t || "").trim())), note: extraText(), changes: unsentTune() ? changes() : {}, ...(readyWant() ? { readiness: draft.readiness } : {}) })
  // One send at a time. out = {id, state: "sending" | "failed", ids: the version of each entry it carries, moves, tune}.
  // Nothing is marked sent until the write has landed, and then only what it carried: a note typed or changed while it was
  // on its way stays unsent. Trying again uses the same id, so a send whose answer got lost is never there twice.
  const landed = (s) => s && s.exists && !((s.metadata || {}).fromCache || (s.metadata || {}).hasPendingWrites)
  const within = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error("no answer")), ms))])
  async function sendNow() {
    if (out && out.state === "sending") return; if (!out && !countAll()) return
    const pop = $(".part-pop", fx); if (pop && pop.keep) pop.keep()
    const was = out, id = was ? was.id : sendId(); L.stamp()
    const pack = () => ({ id, state: "sending", ids: L.take([...L.list()].filter(([k, x]) => k !== "readinessSent" && !(k[0] === "t" && x.sentAt) && !(k === "readiness" && !readyWant())).map(([k]) => k)), moves: Object.fromEntries(Object.entries(draft.tweaks).filter(([, t]) => !t.sentAt && isMove(t.prop)).map(([k, t]) => [k, t.to])), at: new Date().toISOString(), tune: unsentTune() ? canon(changes()) : null })
    let me = (out = pack()); keepOut(out); keep(); paintSend()
    try {
      if (!db) await within(dbReady, 12000); if (!db) throw new Error("no database")
      if (was) { const s = await within(db.doc(`sends/${id}`).get(), 8000); if (landed(s)) return settle(was); if (!s || (s.metadata || {}).fromCache || s.exists) throw new Error("no answer"); if (out !== me) return; me = out = pack(); keepOut(out) }   // only the board's own word that it isn't there
      const write = db.doc(`sends/${id}`).set(JSON.parse(JSON.stringify(bodyNow(id)))), mine = me
      write.then(() => settle(mine), () => {})   // a late answer still counts
      await within(write, 20000)
    } catch (e) { if (out === me) { out = { ...me, state: "failed" }; keepOut(out); paintSend() } }
  }
  const told = new Set(); let saidFor = null   // the send the message under the strip is about
  const isOpen = (id) => !sends.some((s) => s.id === id && s.status !== "open")
  function settle(o) {
    for (const [id, c] of Object.entries(o.ids)) {
      const x = L.list().get(id), same = L.same(id, c); if (x === undefined || x.sentAt) continue
      if (id[0] === "t") {
        const k = L.tweakKey(id), now = new Date().toISOString(); if (same) draft.tweaks[k] = { ...x, sentAt: now }
        else if (isMove(x.prop) && k in o.moves) {   // moved on since: the sent part is sent, the rest is a new change
          const n = x.targets.length, to = o.moves[k], rest = Array.isArray(x.to) || Array.isArray(to) ? arr(x.to, n).map((v, i) => v - arr(to, n)[i]) : x.to - to
          draft.tweaks[k] = { ...x, to, sentAt: now }; if (!zero(rest)) draft.tweaks[k + "~" + Date.now().toString(36)] = { ...x, to: rest }
        }
      } else if (same) {
        if (id === "readiness") draft.readinessSent = x
        if (popKey && id === L.partId(popKey)) { const p = $(".part-pop", fx); if (p) { p.keep = null; closePop() } }
        L.put(id, undefined); for (const l of Object.keys(notes)) if (id === `n:${l}@${D.round}`) notes[l].sync("")
      }
    }
    if (o.tune) { sentChanges = o.tune; if (tuneStore) tuneStore.save(tuneBody()) }
    if (!out || out.id === o.id) out = null
    keepOut(o, true)
    stack = []; paintPicks(); paintReady(); saveDraft(); flushDraft(); paintTool()
    if (!watchEvery && !told.has(o.id) && isOpen(o.id)) { saidFor = o.id; ui.say(D.orchestrator ? `Saved for ${ownerName}. ${D.orchestrator.name} passes it on at its next board check, if a board loop is running; otherwise say “board sent: ${D.title}” in its chat.` : `Saved for ${ownerName}. Say “board sent: ${D.title}” in its chat.`, 0) }
    told.add(o.id)
  }
  // A tab still on a build from before the ledger empties the draft when it sends, and can't say why. What it sent is in
  // its send (which has no ledger mark), so the same words, written no later than that, are sent here too.
  function settleOld() {
    const ids = []; for (const s of sends) if (!s.ledger) for (const [id, x] of L.list()) {
      if (L.at(id) > (Date.parse(s.at) || 0)) continue; const r = id.slice(id.lastIndexOf("@") + 1)
      if (id.startsWith("p:") ? (s.parts || []).some((p) => p.variant === x.variant && p.path === x.path && p.note === x.note) : String(s.round) === r && (id.startsWith("n:") ? (s.notes || {})[id.slice(2, id.lastIndexOf("@"))] === x : id.startsWith("pick@") && s.pick === x)) { L.put(id, undefined); ids.push(id) }
    }
    if (ids.length) { saveDraft(); repaint(ids) }
  }
  // ---- where the last send is: its own status, live from sends/<id> (reference/sends.md) ----
  const watchEvery = D.watch && +D.watch.every > 0 ? +D.watch.every : 0
  let sendsWait = 0
  function watchSends() {
    db.collection("sends").onSnapshot((s) => {
      const m = s.metadata || {}; sends = s.docs.map((d) => ({ id: d.id, ...d.data() })).filter((x) => x.component === D.id)
      if (saidFor && !isOpen(saidFor)) { saidFor = null; ui.say("") }   // picked up: what it says to do is done
      if (!m.fromCache && !m.hasPendingWrites) {
        const first = !sendsRead; sendsRead = true; settleOld()
        const here = new Set(sends.map((x) => x.id)); for (const o of Object.values(outs())) if (here.has(o.id) && !(out && out.id === o.id)) settle(o)   // one that landed after all, from any tab
        if (out && here.has(out.id) && (first || out.state === "failed")) settle(out)
        else if (first && out && out.state === "sending" && out.left) out = { ...out, state: "failed" }   // the page closed before it landed
      }
      paintSend()
    }, (e) => { if (!LOST.has((e || {}).code)) setTimeout(watchSends, Math.min(60000, 5000 * 2 ** sendsWait++)) })
  }
  setInterval(() => paintSend(), 30000)
  const doneWithin = (D.watch && +D.watch.done > 0 ? +D.watch.done : 120) * 60000
  const clock = (t) => { const d = new Date(t), day = d.toDateString() === new Date().toDateString(); return d.toLocaleString([], { ...(day ? {} : { month: "short", day: "numeric" }), hour: "numeric", minute: "2-digit" }) }
  function sendState() {
    const at = (x) => Date.parse(x.at) || 0, open = sends.filter((x) => x.status === "open").sort((a, b) => at(a) - at(b)), last = [...sends].sort((a, b) => at(b) - at(a))[0]
    if (open.length) return [watchEvery && Date.now() - at(open[0]) > 2 * watchEvery * 60000 ? "late" : "open"]
    if (!last || last.status === "done") return [last ? "done" : ""]
    const t = Date.parse(last.claimedAt) || at(last); return t && Date.now() - t > doneWithin ? ["long", clock(t)] : ["claimed"]
  }
  // [what's unsent, the send, both on one line for focus]: something to say in every state, so the strip never comes and goes
  function sendLines() {
    const n = countAll(), a = n ? `${n} not sent` : "", two = (head, rest, one) => (n ? [a, one || [head, rest].filter(Boolean).join(". ")] : [head, rest || "", one])
    const line = (x) => [x[0], x[1], n ? [x[0], x[1]].filter(Boolean).join(" · ") : x[2] || [x[0], x[1]].filter(Boolean).join(". ")]
    const held = unsaved.draft || unsaved.tune, safe = kept.draft && kept.tune && kept.out
    if (out && out.state === "sending") return line(two("Sending…"))
    if (held && !safe && (overdue || out)) return line(two("Not saved yet", "Keep this page open.", out ? "It didn’t send. Keep this page open." : "Not saved yet. Keep this page open."))
    if (out) return line(two("It didn’t send", "Everything is still here."))
    if (overdue) return line(unsaved.draft === "stuck" || unsaved.tune === "stuck" ? two("Not saved to the board", "Kept on this device.") : two("Only on this device", "Until it reaches the board.", "Only on this device until it reaches the board."))
    const [s, t] = sendState()
    if (s === "late") { const r = line(two("Not picked up yet", "To start it now, say “board sent” in the chat.")); if (n) r[2] = `${a} · Not picked up yet. Say “board sent” to start it.`; return r }   // two lines at most in the header
    if (s === "open") return line(two("Sent", watchEvery ? `Usually picked up within ${watchEvery} minutes.` : ""))
    if (s === "long") return line(two(`Picked up at ${t}`, "Not done yet", `Last send picked up at ${t}, not done yet`))
    if (s === "claimed") return line(two("Picked up", "", "Last send picked up")); if (s === "done") return line(two("Done", "", "Last send done"))
    return line([a || "Nothing to send", ""])
  }
  function paintSend() {
    if (ui) ui.refresh(); const [, , t] = sendLines(), bad = !!out && out.state === "failed", st = $(".f-st", fx), n = countAll()
    if (st.textContent !== t) st.textContent = t; st.classList.toggle("bad", bad || overdue)
    const none = $(".pills-empty", fx); if (none && none.textContent !== restText()) none.textContent = restText()
    const b1 = $(".c-send", fx), w = bad ? "Try again" : "Send"; if ($(".w", b1).textContent !== w) $(".w", b1).textContent = w; $(".n", b1).hidden = bad; $(".n", b1).textContent = n
  }
  ui = dock({
    who: ownerName,
    count: countAll,
    rows: () => [
      ...(draft.pick ? [[`Pick`, `Variant ${draft.pick}`]] : []),
      ...Object.entries(draft.notes).filter(([, t]) => String(t || "").trim()).map(([l, t]) => [`Note on ${l}`, t]),
      ...Object.values(draft.parts).map((p) => [partName(p) + (p.branch ? " → own thread" : ""), p.note]),
      ...unsentTweaks().map((t) => [`${t.variant}${t.round !== D.round ? `, round ${t.round}` : ""}: ${t.label}`, tweakText(t)]),
      ...(readyWant() ? [["Status", readyWant()]] : []),
      ...(unsentTune() ? [["Slider values", Object.entries(changes()).map(([k, v]) => `${by[k].label} ${orig[k]} → ${v}${by[k].unit ? " " + by[k].unit : ""}`).join(", ")]] : []),
      ...(extraText() ? [["Anything else", extraText()]] : []),
    ],
    bar: { lines: sendLines, again: () => !!out && out.state === "failed", send: sendNow, extra: { get: () => draft.extra || "", set: (t) => { draft.extra = t; saveDraft() } } },
  })
  { // this device's copy, once from the title's key if that is where an earlier build kept it
    const was = PB.local.get(J), before = J0 !== J ? PB.local.get(J0) : null, left = { ...((before || {}).out ? { [before.out.id]: before.out } : {}), ...(J0 !== J ? PB.local.get(J0 + ":out") || {} : {}), ...outs() }
    for (const x of [was, before]) if (x && x.doc) absorb(x.doc, true)
    if (before) { keep(); if (kept.draft) PB.local.set(J0, null) }
    const o = Object.values(left).filter((x) => x && x.ids).sort((a, b) => (Date.parse(a.at) || 0) - (Date.parse(b.at) || 0)).pop(); if (o) { out = { at: new Date().toISOString(), ...o, left: true }; for (const x of Object.values(left)) if (x.ids) keepOut(x.id === out.id ? out : x); if (J0 !== J) PB.local.set(J0 + ":out", null) }
    if (L.list().size) saves("draft")("saving")
  }
  // Another tab on this device: its words are taken in, and it saves them. It may be gone before they land, so a moment
  // later this tab saves what the board still lacks. The store writes nothing the board already has, and keep() isn't
  // called, so two open tabs don't answer each other.
  let lateTimer = null
  const saveLate = () => { if (composing) return later(); L.stamp(); if (draftStore) draftStore.save(L.doc(), true) }, later = () => { clearTimeout(lateTimer); lateTimer = setTimeout(saveLate, 1500) }
  addEventListener("storage", (e) => { if (e.key !== J || !e.newValue) return; try { absorb(JSON.parse(e.newValue).doc, true); later() } catch {} })
  addEventListener("beforeunload", (e) => { if ((unsaved.draft && !kept.draft) || (unsaved.tune && !kept.tune) || (out && out.state === "sending" && !kept.out)) e.preventDefault() })   // nowhere to keep a copy: let the browser ask
  drawn = true; drawVariants(); D.params.forEach((p) => paintKnob(p.key)); paintChecks(); paintReady(); PB.msg = paramsMsg(); paintChanges()
  const dbReady = getDb().then((d) => { db = d; attach() })
  setTimeout(() => { if (out && out.left && out.state === "sending") { out = { ...out, state: "failed" }; paintSend() } }, 10000)
})()
