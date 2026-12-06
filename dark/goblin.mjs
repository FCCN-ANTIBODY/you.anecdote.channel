// dark/goblin.mjs — THE GOBLIN: authority must pass authority. One owner, and plain hooks to keep it so.
//
// The rules a held bottle judges the next one by, carried in .bottle/ of the bottle itself. Kept this
// simple on purpose; a fuller constitution is a later thing and does not belong here.
//
// A bottle names its owner in .bottle/owner.json: one passkey's public key, with that passkey's own
// assertion over the owner statement, so the file proves itself. The key never leaves the device that
// made it (the authenticator holds it, TPM-like): that is the supreme key control both anecdote and you
// assume. Staff passkeys work under the owner and are expected in operation; none of them can be the
// owner, and a team is made from the one, never ambiguously.
//
// The judge, run on this phone against the HELD bottle, before a newer one is taken forward:
//   1. the new commit descends from the held one (the bottle carries recent commits for this);
//   2. if the held bottle has no owner yet, the first owner that proves itself is pinned (first contact);
//   3. if it has one, the new bottle names the same owner, or it carries .bottle/handover.json: the HELD
//      owner's own assertion handing ownership to the new key, which must also prove itself.
// Nothing else changes ownership. Whoever holds the domain, or the repository, can serve a bottle, but
// cannot make this phone take a new owner without the old owner's device saying so. Removing a tool, or
// carrying someone's fork of one, is just content, and the judge has no opinion on it.

import { verifyProof } from "../frame/verify.mjs";
import { descends } from "./dark.mjs";

export const OWNER = "you.owner/v1", HANDOVER = "you.handover/v1";
const te = new TextEncoder(), td = new TextDecoder();
const b64u = (u8) => btoa(String.fromCharCode(...u8)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s) => Uint8Array.from(atob(String(s).replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const sha = async (u8) => new Uint8Array(await crypto.subtle.digest("SHA-256", u8));

export const fingerprint = async (spki) => b64u(await sha(unb64u(spki)));
export const ownerChallenge = async (origin, fp) => b64u(await sha(te.encode(OWNER + "\n" + origin + "\n" + fp)));
export const handoverChallenge = async (origin, fromFp, toFp) => b64u(await sha(te.encode(HANDOVER + "\n" + origin + "\n" + fromFp + "\n" + toFp)));
const proofOf = (p) => ({ credId: p[0], clientDataJSON: p[1], authenticatorData: p[2], signature: p[3] });
const rpOf = (origin) => new URL(origin).hostname;

// The owner statement, from a passkey's public half and its assertion over ownerChallenge(origin, fp).
export async function ownerStatement({ origin, credId, spki, alg, assertion }) {
  return { schema: OWNER, origin, fingerprint: await fingerprint(spki), credId, spki, alg,
    proof: [assertion.credId, assertion.clientDataJSON, assertion.authenticatorData, assertion.signature] };
}
export async function handoverStatement({ origin, from, to, assertion }) {
  return { schema: HANDOVER, origin, from: from.fingerprint, to: to.fingerprint,
    proof: [assertion.credId, assertion.clientDataJSON, assertion.authenticatorData, assertion.signature] };
}

// An owner statement that proves itself: the key's fingerprint is what it says, and that key signed it.
export async function checkOwner(o) {
  if (!o || o.schema !== OWNER) throw new Error("not an owner statement");
  if ((await fingerprint(o.spki)) !== o.fingerprint) throw new Error("the owner's fingerprint does not match its key");
  if (o.proof[0] !== o.credId) throw new Error("the owner statement was signed by a different passkey");
  await verifyProof({ proof: proofOf(o.proof), spki: o.spki, alg: o.alg, challenge: await ownerChallenge(o.origin, o.fingerprint), rpId: rpOf(o.origin), youOrigin: o.origin });
  return o;
}

export async function checkHandover(h, held, next) {
  if (!h || h.schema !== HANDOVER) throw new Error("not a handover");
  if (h.from !== held.fingerprint || h.to !== next.fingerprint) throw new Error("the handover is not from the held owner to this one");
  if (h.proof[0] !== held.credId) throw new Error("the handover was not signed by the held owner's passkey");
  await verifyProof({ proof: proofOf(h.proof), spki: held.spki, alg: held.alg, challenge: await handoverChallenge(held.origin, h.from, h.to), rpId: rpOf(held.origin), youOrigin: held.origin });
}

const json = (rules, path) => { const b = rules?.get(path); if (!b) return null; try { return JSON.parse(td.decode(b)); } catch { throw new Error(path + " is not JSON"); } };

// Judge `next` (an opened bottle: { commit, rules, objects }) against what is held ({ commit, owner }).
// Returns the owner to hold with it (or null). Throws, saying why, when it must be refused.
export async function judge(held, next) {
  if (held && held.commit !== next.commit.id && !descends(next.objects, next.commit.id, held.commit))
    throw new Error("refused: " + next.commit.id.slice(0, 7) + " does not descend from the held " + held.commit.slice(0, 7) + ". The held bottle stays.");
  const owner = json(next.rules, "/.bottle/owner.json");
  if (owner) await checkOwner(owner).catch((e) => { throw new Error("refused: its owner statement does not hold (" + e.message + ")"); });
  const was = held?.owner;
  if (!was) return owner;                                                    // first contact pins it
  if (!owner) throw new Error("refused: the held bottle has an owner and this one names none. The held bottle stays.");
  if (owner.fingerprint === was.fingerprint) return owner;
  const h = json(next.rules, "/.bottle/handover.json");
  if (!h) throw new Error("refused: this bottle names a different owner, and the held owner did not hand it over. The held bottle stays.");
  await checkHandover(h, was, owner).catch((e) => { throw new Error("refused: " + e.message + ". The held bottle stays."); });
  return owner;
}
