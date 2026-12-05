// node frame/frame.test.mjs — who may embed, which requests are well formed, and the proof check against a
// software authenticator that signs exactly the way a passkey does.
import { apexOf, mayEmbed, checkRequest, PROTOCOL } from "./frame.mjs";
import { verifyProof, derToRaw, workChallenge } from "./verify.mjs";
let fails = 0; const ok = (c, m) => { if (!c) { console.error("FAIL: " + m); fails++; } else console.log("  ok: " + m); };
const rejects = async (p, re) => { try { await p; return false; } catch (e) { return re ? re.test(e.message) : true; } };

// ---- who may embed: the domain is the rule ----
ok(apexOf("you.discoverywritten.com") === "discoverywritten.com", "the apex of you.discoverywritten.com");
const Y = "you.discoverywritten.com";
ok(mayEmbed("https://discoverywritten.com", Y), "the apex may embed");
ok(mayEmbed("https://stagecraft.discoverywritten.com", Y), "a sibling subdomain (a helm service) may embed");
ok(!mayEmbed("https://discoverywritten.com.evil.example", Y), "a look-alike is refused");
ok(!mayEmbed("https://evildiscoverywritten.com", Y), "a suffix that is not a label boundary is refused");
ok(!mayEmbed("http://discoverywritten.com", Y), "plain http is refused");
ok(!mayEmbed("https://anecdote.channel", Y), "another domain is refused");
ok(mayEmbed("http://localhost:8766", "you.localhost"), "localhost works for development");

// ---- requests ----
const base = { protocol: PROTOCOL, id: "r1" };
ok(checkRequest({ ...base, op: "hello" }) === null, "hello is well formed");
ok(checkRequest({ ...base, op: "prove", challenge: "A".repeat(43) }) === null, "prove with a 32-byte challenge is well formed");
ok(checkRequest({ ...base, op: "prove" }) !== null, "prove without a challenge is refused");
ok(checkRequest({ ...base, op: "gesture", challenge: "A".repeat(43) }) !== null, "an op that is not offered is refused");
ok(checkRequest({ ...base, protocol: "you.frame/v1", op: "hello" }) !== null, "the old protocol is refused");
ok(checkRequest({ ...base, op: "release", want: ["CLOUDFLARE_PAGES_TOKEN", "CLOUDFLARE_ACCOUNT_ID"] }) === null, "release with variable names is well formed");
ok(checkRequest({ ...base, op: "release" }) !== null, "release without names is refused");
ok(checkRequest({ ...base, op: "release", want: ["lower"] }) !== null, "release refuses a name that is not a variable name");
ok(checkRequest({ ...base, op: "release", want: ["A", "A"] }) !== null, "release refuses a repeated name");
ok(checkRequest({ ...base, op: "release", want: Array.from({ length: 9 }, (_, i) => "V" + i) }) !== null, "release refuses more than 8 names");

// ---- the proof: a software authenticator, P-256, DER signatures, the real byte layout ----
const subtle = crypto.subtle, te = new TextEncoder();
const b64u = (u8) => Buffer.from(u8).toString("base64url");
const sha = async (u8) => new Uint8Array(await subtle.digest("SHA-256", u8));
const pair = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const spki = b64u(new Uint8Array(await subtle.exportKey("spki", pair.publicKey)));
const rawToDer = (raw) => { const int = (b) => { let i = 0; while (i < 31 && b[i] === 0) i++; b = b.subarray(i); if (b[0] & 0x80) b = Uint8Array.of(0, ...b); return [0x02, b.length, ...b]; };
  const body = [...int(raw.subarray(0, 32)), ...int(raw.subarray(32))]; return Uint8Array.from([0x30, body.length, ...body]); };
async function assert({ challenge, rpId = Y, origin = "https://" + Y, topOrigin = "https://discoverywritten.com", flags = 0x05 }) {
  const cd = te.encode(JSON.stringify({ type: "webauthn.get", challenge, origin, crossOrigin: true, topOrigin }));
  const ad = new Uint8Array(37); ad.set(await sha(te.encode(rpId))); ad[32] = flags; ad[36] = 7;
  const signed = new Uint8Array(37 + 32); signed.set(ad); signed.set(await sha(cd), 37);
  const raw = new Uint8Array(await subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey, signed));
  return { credId: "acct-1", clientDataJSON: b64u(cd), authenticatorData: b64u(ad), signature: b64u(rawToDer(raw)) };
}
const raw = crypto.getRandomValues(new Uint8Array(64)); raw[0] = 0x80; raw[32] = 0;
ok(derToRaw(rawToDer(raw)).every((v, i) => v === raw[i]), "DER to raw round-trips, leading zeros and high bits included");

const { challenge, nonce } = await workChallenge("cs_test_order_42");
const args = { spki, alg: -7, challenge, rpId: Y, youOrigin: "https://" + Y, siteOrigin: "https://discoverywritten.com" };
const r = await verifyProof({ ...args, proof: await assert({ challenge }) });
ok(r.account === "acct-1" && r.signCount === 7 && r.userVerified, "a good proof verifies, naming the account");
ok((await workChallenge("cs_test_order_42", nonce)).challenge === challenge, "the site can recompute a work challenge from its nonce");
ok(await rejects(verifyProof({ ...args, proof: await assert({ challenge: (await workChallenge("other")).challenge }) }), /different challenge/), "a proof for other work is refused");
ok(await rejects(verifyProof({ ...args, proof: await assert({ challenge, rpId: "evil.example" }) }), /different domain/), "a passkey for another domain is refused");
ok(await rejects(verifyProof({ ...args, proof: await assert({ challenge, origin: "https://evil.example" }) }), /not https/), "a proof made elsewhere is refused");
ok(await rejects(verifyProof({ ...args, proof: await assert({ challenge, topOrigin: "https://evil.example" }) }), /asked for by/), "a proof asked for by another site is refused");
ok(await rejects(verifyProof({ ...args, proof: await assert({ challenge, flags: 0x01 }) }), /user verification/), "presence without verification is refused");
const other = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
ok(await rejects(verifyProof({ ...args, spki: b64u(new Uint8Array(await subtle.exportKey("spki", other.publicKey))), proof: await assert({ challenge }) }), /does not match/), "the wrong account key is refused");

if (fails) { console.error(`${fails} failed`); process.exit(1); } console.log("frame tests passed");
