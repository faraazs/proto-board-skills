// What one session does with one send on a component page (reference/sends.md, "Who claims").
// A claim is {status: "claimed", by: {name}, for: {name}, claimedAt}: by picked it up, for does the work. A claim from
// before "for" was by the session that does the work.
// me: this session's name. owner: the page's owner. pass: the owner this session hands sends to, when it is the hub.
// -> {do: "claim" | "work" | "leave", update?, why}
const name = (x) => String((x && typeof x === "object" ? x.name : x) || "").trim()
const eq = (a, b) => !!a && a.toLowerCase() === b.toLowerCase()
export function sendFor(send, { me, owner = "", pass = "", now = new Date().toISOString() }) {
  const s = send || {}, by = name(s.by), to = name(s.for) || by
  if (s.status === "done") return { do: "leave", why: "done" }
  if (s.status === "claimed") return eq(to, me) ? { do: "work", why: eq(by, me) ? "you claimed it" : `${by || "someone"} claimed it for you`, done: { status: "done", doneAt: now } } : { do: "leave", why: `claimed for ${to || "someone else"}` }
  if (s.status !== "open") return { do: "leave", why: `status ${s.status || "missing"}` }
  const mine = name(s.to) || owner, who = pass || me
  if (!pass && mine && !eq(mine, me)) return { do: "leave", why: `open, and it is for ${mine}` }
  return { do: "claim", update: { status: "claimed", by: { name: me }, for: { name: who }, claimedAt: now }, why: eq(who, me) ? "open, and yours" : `open: claim it for ${who}, then pass it on` }
}
