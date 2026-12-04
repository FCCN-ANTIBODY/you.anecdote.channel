// frame/frame.mjs — the rules of the embeddable gesture, kept apart from the page so they can be tested.
//
// WHO MAY EMBED. The node lists parent origins under `embedders:` in you.yml. Nothing else is answered.
// The node should ALSO send `Content-Security-Policy: frame-ancestors <those origins>` for /frame/ so a
// page off the list cannot even display it; this check is the second lock, on every message.
//
// WHAT A PARENT GETS. Never an identity. Each parent origin gets its OWN derived identity (the purpose is
// "frame:<parent host>"), so a parent can neither open what is sealed to the vault or to recipients.txt
// nor be linked to another parent by its recipient. It may ask for:
//   hello     → { enrolled, rpId }                                    no gesture
//   gesture   → { recipient, assertion }  a signature over ITS challenge   gesture
//   open      → { plaintext }  an age file sealed to ITS recipient        gesture
export const PROTOCOL = "you.frame/v1";
export const OPS = ["hello", "gesture", "open"];

// The `embedders:` block of you.yml: a YAML list of origins. Read by hand -- the engine has no YAML
// parser and needs exactly this shape, so anything else is ignored rather than guessed at.
export function parseEmbedders(yml) {
  const out = []; let inside = false;
  for (const line of String(yml).split("\n")) {
    if (/^embedders:\s*(#.*)?$/.test(line)) { inside = true; continue; }
    if (!inside) continue;
    const m = /^\s+-\s+"?([^"\s#]+)"?\s*(#.*)?$/.exec(line);
    if (m) { const o = originOf(m[1]); if (o) out.push(o); continue; }
    if (/^\s*(#.*)?$/.test(line)) continue;
    break;   // the next top-level key ends the list
  }
  return [...new Set(out)];
}

export function originOf(s) {
  try { const u = new URL(s); return u.protocol === "https:" || u.hostname === "localhost" ? u.origin : null; } catch { return null; }
}

export const isAllowed = (origin, embedders) => embedders.includes(origin);

export function purposeFor(origin) {
  const o = originOf(origin); if (!o) throw new Error("frame: not an origin: " + origin);
  return "frame:" + new URL(o).host;
}

// A request is { protocol, id, op, ...args }. Returns an error string, or null when it is well formed.
export function checkRequest(msg) {
  if (!msg || typeof msg !== "object") return "not an object";
  if (msg.protocol !== PROTOCOL) return "wrong protocol";
  if (typeof msg.id !== "string" || !msg.id || msg.id.length > 64) return "missing id";
  if (!OPS.includes(msg.op)) return "unknown op: " + msg.op;
  if (msg.op === "gesture" && !(typeof msg.challenge === "string" && /^[A-Za-z0-9_-]{22,128}$/.test(msg.challenge))) return "gesture needs a base64url challenge of 16 to 96 bytes";
  if (msg.op === "open" && !(typeof msg.sealed === "string" && msg.sealed.length > 0 && msg.sealed.length < 1_000_000)) return "open needs a base64 age file under ~750 KB";
  return null;
}
