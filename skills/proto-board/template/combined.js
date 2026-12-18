;(async () => {
  const { $, esc, data: D, frame, setTheme, seg, noteField, store, dock, sendId, getDb } = PB
  const app = $("#app")
  let draft = { picks: {}, notes: {} } // picks: {component: label}; notes: {"component/label": text}
  app.innerHTML = `<div class="wrap"><header style="display:grid;gap:6px"><h1></h1><p class="sub">Every component's latest round. Pick and note across them, then send it all as one batch; each part goes to the session that owns that component. Open a component to fine-tune it with sliders.</p></header><div class="bar tools"></div><div class="comps" style="display:grid;gap:14px"></div></div>`
  $("h1", app).textContent = D.board
  PB.brandLinks($("header", app))
  // Build order: what nothing else uses, with its pieces nested under it; the dot is each one's readiness
  PB.badgeTree($("header", app), "Build order", D.order || [])
  if ((D.order || []).length) { const key = document.createElement("p"); key.className = "sub ready-key"; for (const [k, t] of Object.entries(PB.READY)) { const s = document.createElement("span"); const d = document.createElement("i"); d.className = "dot r-" + k; s.append(d, t); key.append(s) } $("header", app).append(key) }
  let size = "phone"
  $(".tools", app).append(seg("Frame", [["phone", "Phone"], ["desktop", "Desktop"]], size, (v) => { size = v; draw() }), seg("Theme", [["light", "Light"], ["dark", "Dark"]], PB.theme.v, setTheme))
  const fields = {}
  function draw() {
    const box = $(".comps", app); box.replaceChildren()
    for (const c of D.components) {
      const sec = document.createElement("section"); sec.className = "comp"; sec.id = c.id
      sec.innerHTML = `<div class="comp-h"><h2></h2><span class="with"></span></div><p class="sub"><b></b><span></span></p><div class="track"></div>`
      $("h2", sec).textContent = c.title
      if (c.readiness) { const r = document.createElement("span"); r.className = `rchip r-${c.readiness.state}`; r.textContent = c.readiness.label + (c.readiness.reason ? `: ${c.readiness.reason}` : ""); $(".comp-h", sec).append(r) }
      const w = $(".with", sec); w.textContent = `with ${c.owner?.name || "no session yet"}`
      if (c.url) { const a = document.createElement("a"); a.href = c.url; a.textContent = "Fine-tune"; a.style.marginLeft = "10px"; w.append(a) }
      $(".sub b", sec).textContent = `Round ${c.round}`; $(".sub span", sec).textContent = c.brief
      const track = $(".track", sec)
      for (const v of c.variants) {
        const card = document.createElement("article"); card.className = "v"; card.dataset.c = c.id; card.dataset.label = v.label
        card.innerHTML = `<div class="v-head"><span class="v-name"></span><span class="rec" hidden>Recommended</span></div><div class="slot"></div><div class="bar"><button type="button" class="btn pick"></button></div>`
        $(".v-name", card).textContent = `Variant ${v.label}`; $(".rec", card).hidden = !v.recommended
        $(".slot", card).append(frame(v.src, c.frames[size], `${c.title}, variant ${v.label}, ${size}`))
        $(".pick", card).addEventListener("click", () => { draft.picks[c.id] = draft.picks[c.id] === v.label ? null : v.label; paint(); save() })
        const key = `${c.id}/${v.label}`
        const nf = noteField(`Note on ${v.label}`, "What should change", draft.notes[key], (t) => { draft.notes[key] = t; save() })
        fields[key] = nf; card.append(nf.el); track.append(card)
      }
      box.append(sec)
    }
    paint()
  }
  function paint() { for (const card of app.querySelectorAll(".v")) { const on = draft.picks[card.dataset.c] === card.dataset.label; card.classList.toggle("picked", on); const b = $(".pick", card); b.classList.toggle("on", on); b.textContent = on ? `Picked ${card.dataset.label}` : `Pick ${card.dataset.label}` } }
  const db = await getDb()
  const st = store(db, "picks/combined", { onState: () => {}, onRemote: (d) => { if (!d) return; draft = { picks: d.picks || {}, notes: d.notes || {} }; paint(); for (const [k, f] of Object.entries(fields)) f.set(draft.notes[k]); ui.refresh() } })
  function save() { ui.refresh(); st.save({ picks: draft.picks, notes: draft.notes, at: new Date().toISOString() }) }
  const title = (id) => (D.components.find((c) => c.id === id) || {}).title || id
  const entries = () => {
    const by = {}
    for (const [id, l] of Object.entries(draft.picks)) if (l) (by[id] ||= { component: id, pick: null, notes: {} }).pick = l
    for (const [k, t] of Object.entries(draft.notes)) if (String(t || "").trim()) { const [id, l] = k.split("/"); (by[id] ||= { component: id, pick: null, notes: {} }).notes[l] = t }
    return Object.values(by).map((e) => { const c = D.components.find((x) => x.id === e.component); return { ...e, round: c?.round, base: c?.base, to: c?.owner || null } })
  }
  const ui = dock({
    who: D.orchestrator?.name || "Claude",
    count: () => entries().reduce((n, e) => n + (e.pick ? 1 : 0) + Object.keys(e.notes).length, 0),
    rows: () => entries().flatMap((e) => [...(e.pick ? [[title(e.component), `Pick ${e.pick}`]] : []), ...Object.entries(e.notes).map(([l, t]) => [`${title(e.component)} · ${l}`, t])]),
    buildSend: async (extra) => {
      if (!db) throw new Error("this view can't reach the board's database; publish the page with db")
      const id = sendId(), es = entries()
      await db.doc(`sends/${id}`).set({ at: new Date().toISOString(), status: "open", kind: "combined", entries: es, note: extra })
      const n = `${es.length} component${es.length === 1 ? "" : "s"}`, who = D.orchestrator?.name || "Claude"
      let m = 0; try { const w = ((await db.doc("meta/board").get()).data() || {}).watch; m = w && +w.every > 0 && +w.every <= 60 && Date.now() - Date.parse(w.at) < w.every * 150000 ? +w.every : 0 } catch (e) {}
      return { id, message: m ? `Sent ${n}. ${who} checks the board every ${m} min and passes each to its session then.` : `Saved ${n}. No one is watching the board right now: say “board sent: ${D.board}” in ${who}'s chat to start them.` }
    },
    afterSend: () => { draft = { picks: {}, notes: {} }; for (const f of Object.values(fields)) f.set(""); paint(); save() },
  })
  draw(); ui.refresh()
})()
