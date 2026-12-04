// bottle/you-key.mjs — the reader's age identity, from the passkey, on every visit, stored nowhere.
//
// anecdote.channel D12: masks are DERIVED, not separately enrolled -- one credential, per-purpose
// secrets from the WebAuthn prf extension with the purpose as the salt. This is that, for one purpose:
// the 32 bytes prf returns for this origin's salt ARE an age X25519 scalar (age itself uses 32 random
// bytes), so `encodeIdentity` turns them straight into an AGE-SECRET-KEY the composer's age battery
// opens files with. The public half is printed once, as the enrollment still, and goes into
// recipients.txt by a person's hand. That line is the arrangement.
//
// Two irreversibles, stated where they bite: the RP ID is location.hostname and a credential cannot
// move; prf must be asked for at create() or it is never available for that credential.
//
// THE FALLBACK IS LABELLED, NOT HIDDEN. Where prf is absent, `mintFallback` makes a random identity
// and keeps it in localStorage: a separately enrolled key, at rest in this browser, which D12 names as
// the deniable escape hatch and which is strictly weaker than the derived one. The page says which it
// is using.

import { encodeIdentity, recipientOf, mintAgeIdentity } from "../anecdote.channel/composer/age-mint.mjs";

const te = new TextEncoder();
// The purpose is the salt (D12: one credential, per-purpose secrets). "age" is the reader identity whose
// public half goes into recipients.txt; "vault" is the backstage's, kept apart so publishing one recipient
// never names the other. Changing a purpose string changes the identity: treat each as decide-once.
const SALT = (purpose = "age") => te.encode(location.hostname + "/" + purpose + "/v1");
const rnd = (n) => crypto.getRandomValues(new Uint8Array(n));
const CRED = "you.credId";                // the credential id, so allowCredentials can name it (public, not secret)
const FALLBACK = "you.fallbackIdentity";  // only ever set by mintFallback
const ACCOUNTS = "you.accounts";          // every passkey minted on this device here: [{credId, spki, alg, label, at}] (public)

const b64u = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

export { b64u, unb64u };

export function capabilities() {
  return { secure: !!window.isSecureContext, webauthn: typeof PublicKeyCredential !== "undefined", credId: localStorage.getItem(CRED), fallback: !!localStorage.getItem(FALLBACK) };
}

// The passkeys made on this device, newest last. A person makes as many as they like; each is an account.
export const accounts = () => { try { return JSON.parse(localStorage.getItem(ACCOUNTS) || "[]"); } catch { return []; } };

// Mint a passkey with prf requested. Returns { enabled } -- if prf came back disabled, the credential
// is useless for this and the caller should say so rather than fall through silently.
// EVERY CALL IS A NEW ACCOUNT. The person names it (`label`, shown in their passkey picker); the RP name
// is this host, so the system prompt says plainly which domain the passkey is for.
export async function enroll(label = "") {
  const name = String(label || "").trim().slice(0, 64) || "account " + (accounts().length + 1);
  const c = await navigator.credentials.create({ publicKey: {
    rp: { id: location.hostname, name: location.hostname },
    user: { id: rnd(16), name, displayName: name },
    challenge: rnd(32),
    pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
    extensions: { prf: {} },
  }});
  const enabled = !!c.getClientExtensionResults().prf?.enabled;
  // The credential's public key (SPKI) and algorithm: public, kept so a signature this passkey makes
  // later -- the frame's presence statement -- can be checked by anyone holding the team record.
  const spki = c.response.getPublicKey ? c.response.getPublicKey() : null;
  const alg = c.response.getPublicKeyAlgorithm ? c.response.getPublicKeyAlgorithm() : null;
  const rec = { credId: b64u(c.rawId), spki: spki ? b64u(spki) : null, alg, label: name, at: new Date().toISOString() };
  if (enabled) {
    localStorage.setItem(CRED, rec.credId);
    if (spki) localStorage.setItem(CRED + ".spki", rec.spki);
    if (alg != null) localStorage.setItem(CRED + ".alg", String(alg));
    try { localStorage.setItem(ACCOUNTS, JSON.stringify([...accounts(), rec])); } catch {}
  }
  return { enabled, ...rec };
}

// The gesture: assert with prf evaluated at this origin's salt → an age identity, in memory only.
// `challenge` is optional: the frame passes the site's, so the same gesture also yields a signed
// proof (`assertion`) the site checks against the account's public key (frame/verify.mjs).
// `pick: true` names no credential, so the person picks which account from their passkey list;
// `credId` names exactly one (the register wizard, after the person chose it from this device's list).
export async function derive(purpose = "age", challenge = null, { pick = false, credId: only = null } = {}) {
  const credId = only || (pick ? null : localStorage.getItem(CRED));
  const a = await navigator.credentials.get({ publicKey: {
    challenge: challenge || rnd(32), rpId: location.hostname, userVerification: "required",
    allowCredentials: credId ? [{ type: "public-key", id: unb64u(credId) }] : [],
    extensions: { prf: { eval: { first: SALT(purpose) } } },
  }});
  const r = a.getClientExtensionResults().prf;
  if (!r || !r.results || !r.results.first) throw new Error("the authenticator returned no prf result for this credential");
  const identity = encodeIdentity(new Uint8Array(r.results.first));
  const res = a.response;
  const assertion = { credId: b64u(a.rawId), clientDataJSON: b64u(res.clientDataJSON), authenticatorData: b64u(res.authenticatorData), signature: b64u(res.signature), userHandle: res.userHandle ? b64u(res.userHandle) : null };
  return { identity, recipient: await recipientOf(identity), source: "prf", assertion };
}

export async function mintFallback() {
  let identity = localStorage.getItem(FALLBACK);
  if (!identity) { ({ identity } = await mintAgeIdentity()); localStorage.setItem(FALLBACK, identity); }
  return { identity, recipient: await recipientOf(identity), source: "fallback (at rest in this browser)" };
}
