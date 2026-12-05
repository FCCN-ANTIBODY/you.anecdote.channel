// frame/frame.mjs — the rules of the embedded gesture, kept apart from the page so they can be tested.
//
// WHO MAY EMBED. Pages on this control point's OWN domain, and nothing else: the apex and its other
// subdomains (the helm's services). `you.discoverywritten.com` answers discoverywritten.com and
// *.discoverywritten.com. There is no list to keep -- the domain is the rule, and every site that runs
// its own `you.<apex>` gets the same rule for itself. The node should also send, for /frame/*,
//   Content-Security-Policy: frame-ancestors https://<apex> https://*.<apex>
// so no page outside the domain can even display it; the check here is the second lock.
//
// WHAT A PAGE GETS. A passkey here is a device account: anyone makes as many as they like, and the site
// never learns who is behind one. The gesture yields:
//   hello   → { rpId }                                              no gesture
//   prove   → { account, recipient, proof }  a signature over the page's challenge   gesture
//   open    → { account, plaintext }  an age file sealed to that account's recipient  gesture
//   release → { values: { NAME: value } }  entries from this device's vault, picked by the person  gesture
// `release` is for the person's own tools on this domain (a deploy page that talks to Cloudflare): the
// frame names the asking site, the person picks which vault entry answers each NAME, and the values go
// to that page only, held in its memory for the run. Nothing is sealed to a one-time key, because the
// person asking and the person holding the vault are the same person, on the same phone.
// `proof` is checked with frame/verify.mjs against the account's public key: that is what lets the site
// (or the station) dispatch work on it. The identity itself never leaves the frame.
export const PROTOCOL = "you.frame/v2";
export const OPS = ["hello", "prove", "open", "release"];

// The domain this control point serves: its own host minus the first label. `you.discoverywritten.com`
// → `discoverywritten.com`. A bare host (no dot), such as `localhost`, is its own apex.
export function apexOf(host) {
  const parts = String(host).toLowerCase().split(".");
  return parts.length > 2 ? parts.slice(1).join(".") : parts.length === 2 && parts[1] === "localhost" ? "localhost" : parts.join(".");
}

// May a page at `origin` embed the control point at `youHost`? Same domain, https (or localhost).
export function mayEmbed(origin, youHost) {
  let u; try { u = new URL(origin); } catch { return false; }
  const local = u.hostname === "localhost" || u.hostname.endsWith(".localhost");
  if (u.protocol !== "https:" && !local) return false;
  const apex = apexOf(youHost), h = u.hostname.toLowerCase();
  return h === apex || h.endsWith("." + apex);
}

// A request is { protocol, id, op, ...args }. Returns an error string, or null when it is well formed.
export function checkRequest(msg) {
  if (!msg || typeof msg !== "object") return "not an object";
  if (msg.protocol !== PROTOCOL) return "wrong protocol";
  if (typeof msg.id !== "string" || !msg.id || msg.id.length > 64) return "missing id";
  if (!OPS.includes(msg.op)) return "unknown op: " + msg.op;
  if (msg.op === "prove" && !(typeof msg.challenge === "string" && /^[A-Za-z0-9_-]{22,128}$/.test(msg.challenge))) return "prove needs a base64url challenge of 16 to 96 bytes";
  if (msg.op === "open" && !(typeof msg.sealed === "string" && msg.sealed.length > 0 && msg.sealed.length < 1_000_000)) return "open needs a base64 age file under ~750 KB";
  if (msg.op === "release" && !(Array.isArray(msg.want) && msg.want.length >= 1 && msg.want.length <= 8 && msg.want.every((n) => typeof n === "string" && /^[A-Z][A-Z0-9_]{0,63}$/.test(n)) && new Set(msg.want).size === msg.want.length)) return "release needs 1 to 8 distinct variable names (A–Z, 0–9, _)";
  return null;
}
