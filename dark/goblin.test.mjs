// dark/goblin.test.mjs — the goblin (one owner; authority must pass authority), with software passkeys (P-256, DER signatures, the real
// WebAuthn byte layout) standing in for the device-held keys.
import { judge, ownerStatement, handoverStatement, ownerChallenge, handoverChallenge, fingerprint } from "./goblin.mjs";
let fails = 0;
const ok = (c, m) => { console.log((c ? "  ok: " : "  FAIL: ") + m); if (!c) fails++; };
const refused = async (p, re) => { try { await p; return false; } catch (e) { return re.test(e.message) || (console.log("    said: " + e.message), false); } };
const subtle = crypto.subtle, te = new TextEncoder();
const b64u = (u8) => Buffer.from(u8).toString("base64url");
const sha = async (u8) => new Uint8Array(await subtle.digest("SHA-256", u8));
const rawToDer = (raw) => { const int = (b) => { let i = 0; while (i < 31 && b[i] === 0) i++; b = b.subarray(i); if (b[0] & 0x80) b = Uint8Array.of(0, ...b); return [0x02, b.length, ...b]; };
  const body = [...int(raw.subarray(0, 32)), ...int(raw.subarray(32))]; return Uint8Array.from([0x30, body.length, ...body]); };
const ORIGIN = "https://you.discoverywritten.com";

async function passkey(credId) {
  const pair = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const spki = b64u(new Uint8Array(await subtle.exportKey("spki", pair.publicKey)));
  const assert = async (challenge, origin = ORIGIN) => {
    const cd = te.encode(JSON.stringify({ type: "webauthn.get", challenge, origin }));
    const ad = new Uint8Array(37); ad.set(await sha(te.encode(new URL(origin).hostname))); ad[32] = 0x05; ad[36] = 1;
    const signed = new Uint8Array(69); signed.set(ad); signed.set(await sha(cd), 37);
    const raw = new Uint8Array(await subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey, signed));
    return { credId, clientDataJSON: b64u(cd), authenticatorData: b64u(ad), signature: b64u(rawToDer(raw)) };
  };
  const me = { credId, spki, alg: -7, fp: await fingerprint(spki), assert };
  me.statement = async () => ownerStatement({ origin: ORIGIN, credId, spki, alg: -7, assertion: await assert(await ownerChallenge(ORIGIN, me.fp)) });
  return me;
}
const owner = await passkey("owner"), staff = await passkey("staff"), thief = await passkey("thief"), heir = await passkey("heir");

// Bottles as the judge sees them: a commit with parents, and the .bottle/ rules it carries.
const commits = new Map();
const commit = (id, parent) => (commits.set(id, { type: "commit", content: te.encode("tree t\n" + (parent ? "parent " + parent + "\n" : "") + "\nm\n") }), id);
commit("A"); commit("B", "A"); commit("C", "B"); commit("X");
const bottle = (id, rules = {}) => ({ commit: { id }, objects: commits, rules: new Map(Object.entries(rules).map(([k, v]) => [k, te.encode(JSON.stringify(v))])) });

const mine = await owner.statement();
ok((await judge(null, bottle("A", { "/.bottle/owner.json": mine }))).fingerprint === owner.fp, "first contact: the owner that proves itself is pinned");
ok((await judge(null, bottle("A"))) === null, "a bottle with no owner yet is held with none");
ok((await judge({ commit: "A", owner: null }, bottle("B", { "/.bottle/owner.json": mine }))).fingerprint === owner.fp, "an ownerless held bottle takes its first owner from a descendant");
const held = { commit: "A", owner: mine };
ok((await judge(held, bottle("C", { "/.bottle/owner.json": mine }))).fingerprint === owner.fp, "a descendant with the same owner is taken forward");
ok(await refused(judge(held, bottle("X", { "/.bottle/owner.json": mine })), /does not descend/), "a commit with no line to the held one is refused, owner or not");
ok(await refused(judge(held, bottle("B")), /names none/), "dropping the owner is refused");
ok(await refused(judge(held, bottle("B", { "/.bottle/owner.json": await thief.statement() })), /did not hand it over/), "another signer, however valid its own statement, is refused");
ok(await refused(judge(held, bottle("B", { "/.bottle/owner.json": await staff.statement() })), /did not hand it over/), "a staff passkey cannot become the owner by naming itself");
const forged = { ...(await thief.statement()), spki: owner.spki, fingerprint: owner.fp, credId: "owner" };
ok(await refused(judge(held, bottle("B", { "/.bottle/owner.json": forged })), /does not hold/), "an owner statement claiming the owner's key, signed by another, is refused");
const heirs = await heir.statement();
const handover = await handoverStatement({ origin: ORIGIN, from: mine, to: heirs, assertion: await owner.assert(await handoverChallenge(ORIGIN, owner.fp, heir.fp)) });
ok((await judge(held, bottle("B", { "/.bottle/owner.json": heirs, "/.bottle/handover.json": handover }))).fingerprint === heir.fp, "the held owner's own signed handover passes ownership on");
const selfie = await handoverStatement({ origin: ORIGIN, from: mine, to: await thief.statement(), assertion: await thief.assert(await handoverChallenge(ORIGIN, owner.fp, thief.fp)) });
ok(await refused(judge(held, bottle("B", { "/.bottle/owner.json": await thief.statement(), "/.bottle/handover.json": { ...selfie, proof: ["owner", ...selfie.proof.slice(1)] } })), /signature does not match/), "a handover signed by anyone but the held owner is refused");
ok(await refused(judge(held, bottle("B", { "/.bottle/owner.json": await thief.statement(), "/.bottle/handover.json": handover })), /not from the held owner to this one/), "a real handover to someone else cannot be reused for another key");

if (fails) { console.error(fails + " failed"); process.exit(1); } console.log("goblin tests passed");
