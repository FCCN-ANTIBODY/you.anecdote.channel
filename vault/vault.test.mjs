// node vault/vault.test.mjs — seal, list, open, export, import, and refuse: the vault without the authenticator.
import { encodeIdentity, recipientOf, mintAgeIdentity } from "../anecdote.channel/composer/age-mint.mjs";
import { empty, put, remove, open, parse, merge, serialize, release, reveal, named, shortcutLink, rename } from "./vault.mjs";
import { decrypt } from "../anecdote.channel/composer/age-seal.mjs";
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


// release: picked values, sealed as NAME=value lines to a one-time key that is not the vault's
{
  const run = await mintAgeIdentity();
  const r = await release(identity, v, [["CLOUDFLARE_PAGES_TOKEN", "stripe/restricted"], ["R2", "r2/token"]], run.recipient);
  ok(!r.includes("rk_live_rotated") && atob(r).startsWith("age-encryption.org/v1"), "a release is an age file with no plaintext");
  const lines = new TextDecoder().decode(await decrypt(run.identity, Uint8Array.from(atob(r), (c) => c.charCodeAt(0))));
  ok(lines === "CLOUDFLARE_PAGES_TOKEN=rk_live_rotated\nR2=r2-secret-example\n", "the one-time key opens it as NAME=value lines");
  ok(await throws(() => decrypt(identity, Uint8Array.from(atob(r), (c) => c.charCodeAt(0)))), "the vault's own identity cannot open a release");
  ok(await throws(() => release(identity, v, [["lower", "r2/token"]], run.recipient)), "a name that is not a variable is refused");
  ok(await throws(() => release(identity, v, [["X", "r2/token"]], recipient)), "releasing to the vault's own recipient is refused");
  const nl = await put(v, "two/lines", "a\nB=injected");
  ok(await throws(() => release(identity, nl, [["X", "two/lines"]], run.recipient)), "a value holding a newline is refused");
}

// reveal: the same picks, handed to the page the person is standing on (the frame's release op)
{
  const r = await reveal(identity, v, [["CLOUDFLARE_PAGES_TOKEN", "stripe/restricted"]]);
  ok(JSON.stringify(r) === JSON.stringify({ CLOUDFLARE_PAGES_TOKEN: "rk_live_rotated" }), "reveal opens the picks as NAME -> value");
  ok(await throws(() => reveal(identity, v, [])), "reveal with nothing picked is refused");
  ok(await throws(() => reveal(identity, v, [["X", "no/such"]])), "reveal of a missing entry is refused");
  ok(named(v, "r2/token") === "r2/token" && named(v, "R2") === "", "only an entry named exactly is preselected; nothing is guessed");
}

// rename: the label moves, the seal does not
{
  const r = rename(v, "r2/token", "r2/pages token");
  const was = v.entries.find((e) => e.name === "r2/token"), now = r.entries.find((e) => e.name === "r2/pages token");
  ok(now && now.sealed === was.sealed && !r.entries.some((e) => e.name === "r2/token"), "rename moves the label and keeps the seal");
  ok(await open(identity, now) === await open(identity, was), "a renamed entry still opens");
  ok(await throws(() => rename(v, "r2/token", "stripe/restricted")), "renaming onto a taken name is refused");
  ok(await throws(() => rename(v, "no/such", "x")), "renaming a missing entry is refused");
}

// shortcutLink: the revealed values, handed to a Shortcut on this phone
{
  const link = shortcutLink("Pages proof", { CLOUDFLARE_PAGES_TOKEN: "a&b=c d", CLOUDFLARE_ACCOUNT_ID: "acct" });
  const u = new URL(link);
  ok(u.protocol === "shortcuts:" && u.searchParams.get("name") === "Pages proof" && u.searchParams.get("input") === "text", "a shortcut link names the Shortcut and text input");
  ok(JSON.parse(u.searchParams.get("text")).CLOUDFLARE_PAGES_TOKEN === "a&b=c d", "values survive the link as JSON");
  ok(await throws(() => shortcutLink("", { X: "1" })), "a Shortcut needs a name");
  ok(await throws(() => shortcutLink("a\nb", { X: "1" })), "a name with a control character is refused");
  ok(await throws(() => shortcutLink("ok", {})), "nothing to hand is refused");
}

if (fails) { console.error(`${fails} failed`); process.exit(1); } console.log("vault tests passed");
