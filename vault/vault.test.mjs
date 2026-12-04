// node vault/vault.test.mjs — seal, list, open, export, import, and refuse: the vault without the authenticator.
import { encodeIdentity, recipientOf, mintAgeIdentity } from "../anecdote.channel/composer/age-mint.mjs";
import { empty, put, remove, open, parse, merge, serialize } from "./vault.mjs";
let fails = 0; const ok = (c, m) => { if (!c) { console.error("FAIL: " + m); fails++; } else console.log("  ok: " + m); };
const throws = async (f) => { try { await f(); return false; } catch { return true; } };

// the identity the passkey would hand over at purpose "vault": 32 bytes → age identity
const identity = encodeIdentity(crypto.getRandomValues(new Uint8Array(32)));
const recipient = await recipientOf(identity);

let v = empty(recipient);
v = await put(v, "stripe/restricted", "rk_live_example_not_real", "Checkout Sessions: Read");
v = await put(v, "r2/token", "r2-secret-example");
ok(v.entries.length === 2 && v.entries[0].name === "r2/token", "two values, sorted by name");
ok(!serialize(v).includes("rk_live_example_not_real") && !serialize(v).includes("r2-secret-example"), "no plaintext anywhere in the exported file");
ok(v.entries.every((e) => atob(e.sealed).startsWith("age-encryption.org/v1")), "each value is a real age v1 file");
ok(await open(identity, v.entries[1]) === "rk_live_example_not_real", "the derived identity opens one value");

v = await put(v, "stripe/restricted", "rk_live_rotated", "rotated");
ok(v.entries.length === 2 && await open(identity, v.entries.find((e) => e.name === "stripe/restricted")) === "rk_live_rotated", "putting the same name replaces it");

const back = parse(serialize(v), recipient);
ok(back.entries.length === 2, "an export reads back");
const elsewhere = (await mintAgeIdentity()).recipient;
ok(await throws(() => parse(serialize(v), elsewhere)), "an export for a different passkey is refused on import");

const stranger = await mintAgeIdentity();
ok(await throws(() => open(stranger.identity, v.entries[0])), "a stranger's identity opens nothing");

const other = await put(empty(recipient), "station/signer", "ssh-key-example");
const merged = merge(remove(v, "r2/token"), other);
ok(merged.entries.map((e) => e.name).join(",") === "station/signer,stripe/restricted", "merge keeps both sides, remove takes one out");
ok(await throws(() => put(v, "../bad name!", "x")), "a bad name is refused");
ok(await throws(() => put(v, "empty", "")), "an empty value is refused");

if (fails) { console.error(`${fails} failed`); process.exit(1); } console.log("vault tests passed");
