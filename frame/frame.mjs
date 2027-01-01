// the rules of the embedded gesture, kept apart from the page so they can be tested.
export const PROTOCOL = "you.frame/v2";
export const OPS = ["hello", "prove", "open", "release"];

// The domain this control point serves: its own host minus the first label.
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
