// staff/staff.mjs — THE STAFF REGISTRY: the You users this control point acknowledges, in public.
//
// THE BASE CASE of "a You user can manage data piles they run here": before anything is delegated to an
// account, the operator has to be able to say, publicly and checkably, *this passkey is someone I know*.
// The registry is that sentence, once per person, and the role it grants today is one word: "edit".
//
// HOW AN ENTRY IS MADE. The user runs the wizard (register/) on their own phone and picks ONE of their
// passkeys. The wizard signs a registration statement with it and shows a tiny bundle as one QR still:
//   { t, n: moniker, r: age recipient, c: credential id, k: public key (SPKI), a: alg, at, p: proof }
// The operator's camera reads it (staff/), this module re-checks the proof, and the operator
// acknowledges it. The entry keeps the proof, so ANYONE holding the published list can re-verify that
// each listed key really signed its own registration at this control point (verifyRegistry, bin/staff).
//
// WHAT IS PUBLIC. Everything here is public by design: moniker, key, fingerprint, recipient, proof. A
// registry is a list of acknowledgements, not of secrets. The fingerprint -- sha256 of the SPKI, base64url
// -- is the short form a person compares by eye. Nothing in it says who a person is beyond the moniker.
import { verifyProof } from "../frame/verify.mjs";

export const SCHEMA = "you.staff/v1", BUNDLE = "you.register/v1";
export const ROLES = ["edit"];
const te = new TextEncoder();
const RECIPIENT = /^age1[02-9ac-hj-np-z]{58}$/, B64U = /^[A-Za-z0-9_-]+$/, MONIKER = /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/;
const b64u = (u8) => btoa(String.fromCharCode(...u8)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s) => Uint8Array.from(atob(String(s).replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const sha = async (u8) => new Uint8Array(await crypto.subtle.digest("SHA-256", u8));

export const fingerprint = async (spki) => b64u(await sha(unb64u(spki)));
// The short form for reading aloud: first 12 characters, in groups of four.
export const shortPrint = (fp) => fp.slice(0, 12).replace(/(.{4})(?=.)/g, "$1 ");

// What the passkey signs to register: the domain, the moniker, the recipient, the time. Binding the
// recipient means a published entry's recipient is one the key holder chose, not one added later.
export async function registrationChallenge({ rpId, moniker, recipient, at }) {
  return b64u(await sha(te.encode(["you/register/v1", rpId, moniker, recipient, at].join("\n"))));
}

export function encodeBundle({ moniker, recipient, credId, spki, alg, at, proof }) {
  const { clientDataJSON, authenticatorData, signature } = proof;
  return JSON.stringify({ t: BUNDLE, n: moniker, r: recipient, c: credId, k: spki, a: alg, at, p: [clientDataJSON, authenticatorData, signature] });
}

export function parseBundle(text) {
  let b; try { b = JSON.parse(text); } catch { throw new Error("not a registration still"); }
  if (!b || b.t !== BUNDLE) throw new Error("not a registration still");
  if (!MONIKER.test(b.n || "")) throw new Error("the moniker is missing or malformed");
  if (!RECIPIENT.test(b.r)) throw new Error("the still carries no age recipient");
  if (!B64U.test(b.c || "") || !B64U.test(b.k || "")) throw new Error("the still carries no passkey");
  if (![-7, -257, -8].includes(b.a)) throw new Error("unsupported key algorithm");
  if (!(typeof b.at === "string" && !isNaN(Date.parse(b.at)))) throw new Error("the still carries no time");
  if (!Array.isArray(b.p) || b.p.length !== 3 || !b.p.every((x) => B64U.test(x))) throw new Error("the still carries no proof");
  return { moniker: b.n, recipient: b.r, credId: b.c, spki: b.k, alg: b.a, at: b.at, proof: { credId: b.c, clientDataJSON: b.p[0], authenticatorData: b.p[1], signature: b.p[2] } };
}

// Check a registration: the key signed the statement, at this control point, with Face ID or PIN.
export async function checkRegistration(reg, { rpId, youOrigin }) {
  const challenge = await registrationChallenge({ rpId, moniker: reg.moniker, recipient: reg.recipient, at: reg.at });
  await verifyProof({ proof: reg.proof, spki: reg.spki, alg: reg.alg, challenge, rpId, youOrigin });
  return { ...reg, fingerprint: await fingerprint(reg.spki) };
}

export const empty = (domain) => ({ schema: SCHEMA, domain, staff: [] });

// Acknowledge a CHECKED registration. One entry per key; a moniker names one key at a time.
export function acknowledge(registry, checked, { roles = ["edit"], projects = [], now = Date.now() } = {}) {
  if (!checked.fingerprint) throw new Error("check the registration first");
  if (roles.some((r) => !ROLES.includes(r))) throw new Error("unknown role");
  if (registry.staff.some((s) => s.fingerprint === checked.fingerprint)) throw new Error("that passkey is already acknowledged");
  if (registry.staff.some((s) => s.moniker === checked.moniker)) throw new Error("the moniker " + checked.moniker + " already names someone");
  const entry = {
    moniker: checked.moniker, fingerprint: checked.fingerprint, roles, projects,
    recipient: checked.recipient, credId: checked.credId, spki: checked.spki, alg: checked.alg,
    registeredAt: checked.at, acknowledgedAt: new Date(now).toISOString(),
    evidence: [checked.proof.clientDataJSON, checked.proof.authenticatorData, checked.proof.signature],
  };
  return { ...registry, staff: [...registry.staff, entry].sort((a, b) => a.moniker.localeCompare(b.moniker)) };
}

export const withdraw = (registry, fingerprint) => ({ ...registry, staff: registry.staff.filter((s) => s.fingerprint !== fingerprint) });

export function parseRegistry(text) {
  const r = JSON.parse(text);
  if (!r || r.schema !== SCHEMA || !Array.isArray(r.staff)) throw new Error("not a " + SCHEMA + " file");
  return r;
}

// Re-verify every entry from the published file alone. Returns [{ moniker, ok, error? }].
export async function verifyRegistry(registry, { rpId, youOrigin }) {
  const out = [];
  for (const s of registry.staff) {
    try {
      const reg = { moniker: s.moniker, recipient: s.recipient, credId: s.credId, spki: s.spki, alg: s.alg, at: s.registeredAt,
        proof: { credId: s.credId, clientDataJSON: s.evidence[0], authenticatorData: s.evidence[1], signature: s.evidence[2] } };
      const c = await checkRegistration(reg, { rpId, youOrigin });
      if (c.fingerprint !== s.fingerprint) throw new Error("the fingerprint does not match the key");
      out.push({ moniker: s.moniker, ok: true });
    } catch (e) { out.push({ moniker: s.moniker, ok: false, error: e.message }); }
  }
  return out;
}
