// node staff/staff.test.mjs — register, check, acknowledge, publish, re-verify, refuse. A software
// authenticator signs the way a passkey does (P-256, DER, the real authenticator-data layout).
import { mintAgeIdentity } from "../anecdote.channel/composer/age-mint.mjs";
import { registrationChallenge, encodeBundle, parseBundle, checkRegistration, empty, acknowledge, withdraw, parseRegistry, verifyRegistry, fingerprint, shortPrint } from "./staff.mjs";
let fails = 0; const ok = (c, m) => { if (!c) { console.error("FAIL: " + m); fails++; } else console.log("  ok: " + m); };
const rejects = async (p, re) => { try { await p; return false; } catch (e) { return re ? re.test(e.message) : true; } };

const subtle = crypto.subtle, te = new TextEncoder();
const b64u = (u8) => Buffer.from(u8).toString("base64url");
const sha = async (u8) => new Uint8Array(await subtle.digest("SHA-256", u8));
const rawToDer = (raw) => { const int = (b) => { let i = 0; while (i < 31 && b[i] === 0) i++; b = b.subarray(i); if (b[0] & 0x80) b = Uint8Array.of(0, ...b); return [0x02, b.length, ...b]; };
  const body = [...int(raw.subarray(0, 32)), ...int(raw.subarray(32))]; return Uint8Array.from([0x30, body.length, ...body]); };
const RP = "you.discoverywritten.com", ORIGIN = "https://" + RP, ctx = { rpId: RP, youOrigin: ORIGIN };
async function passkey() {
  const pair = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const spki = b64u(new Uint8Array(await subtle.exportKey("spki", pair.publicKey)));
  const sign = async (challenge, { origin = ORIGIN, rpId = RP } = {}) => {
    const cd = te.encode(JSON.stringify({ type: "webauthn.get", challenge, origin, crossOrigin: false }));
    const ad = new Uint8Array(37); ad.set(await sha(te.encode(rpId))); ad[32] = 0x05;
    const signed = new Uint8Array(69); signed.set(ad); signed.set(await sha(cd), 37);
    const raw = new Uint8Array(await subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey, signed));
    return { clientDataJSON: b64u(cd), authenticatorData: b64u(ad), signature: b64u(rawToDer(raw)) };
  };
  return { spki, credId: b64u(crypto.getRandomValues(new Uint8Array(16))), sign };
}
async function register(pk, moniker, opts) {
  const recipient = (await mintAgeIdentity()).recipient, at = new Date().toISOString();
  const proof = await pk.sign(await registrationChallenge({ rpId: RP, moniker, recipient, at }), opts);
  return encodeBundle({ moniker, recipient, credId: pk.credId, spki: pk.spki, alg: -7, at, proof });
}

const dana = await passkey();
const still = await register(dana, "dana");
ok(still.length < 700, `the bundle is ${still.length} characters: one QR still`);
const checked = await checkRegistration(parseBundle(still), ctx);
ok(checked.fingerprint === await fingerprint(dana.spki), "a registration checks, and carries its fingerprint " + shortPrint(checked.fingerprint));
let reg = acknowledge(empty("discoverywritten.com"), checked);
ok(reg.staff.length === 1 && reg.staff[0].roles[0] === "edit", "acknowledged with the edit role");
ok(await rejects(Promise.resolve().then(() => acknowledge(reg, checked)), /already acknowledged/), "the same passkey is acknowledged once");

const published = JSON.stringify(reg);
const again = await verifyRegistry(parseRegistry(published), ctx);
ok(again.length === 1 && again[0].ok, "anyone can re-verify the published list from the file alone");

const tampered = parseRegistry(published); tampered.staff[0].recipient = (await mintAgeIdentity()).recipient;
ok(!(await verifyRegistry(tampered, ctx))[0].ok, "swapping a listed recipient breaks that entry's evidence");
const swapped = parseRegistry(published); swapped.staff[0].moniker = "mallory";
ok(!(await verifyRegistry(swapped, ctx))[0].ok, "renaming a listed person breaks it too");

const b = parseBundle(still); b.moniker = "someone-else";
ok(await rejects(checkRegistration(b, ctx), /different challenge/), "a still edited after signing is refused");
ok(await rejects(checkRegistration(parseBundle(await register(await passkey(), "eve", { rpId: "evil.example" })), ctx), /different domain/), "a passkey for another domain is refused");
ok(await rejects(checkRegistration(parseBundle(await register(await passkey(), "eve", { origin: "https://evil.example" })), ctx), /not https/), "a registration made elsewhere is refused");

const sam = await checkRegistration(parseBundle(await register(await passkey(), "dana")), ctx);
ok(await rejects(Promise.resolve().then(() => acknowledge(reg, sam)), /already names/), "a moniker names one passkey");
ok(withdraw(reg, checked.fingerprint).staff.length === 0, "an acknowledgement can be withdrawn");
ok(await rejects(Promise.resolve().then(() => parseBundle('{"t":"you.register/v1"}'))), "a malformed still is refused");

if (fails) { console.error(`${fails} failed`); process.exit(1); } console.log("staff tests passed");
