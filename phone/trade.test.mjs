// phone/trade.test.mjs — trade.js loaded as the Scriptable loader loads it, against BLAKE3's reference
// vectors and an in-memory Cloudflare that checks every key the way Pages derives it.
import { readFileSync } from "node:fs";
let fails = 0;
const ok = (c, m) => { console.log((c ? "  ok: " : "  FAIL: ") + m); if (!c) fails++; };
const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
globalThis.__tradeTest = true;
const t = await new AsyncFunction(readFileSync(new URL("./trade.js", import.meta.url), "utf8"))();

const B3 = { 0: "af1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262", 1: "2d3adedff11b61f14c886e35afa036736dcd87a74d27b5c1510225d0f592e213",
  64: "4eed7141ea4a5cd4b788606bd23f46e212af9cacebacdc7d1f4c6dc7f2511b98", 65: "de1e5fa0be70df6d2be8fffd0e99ceaa8eb6e8c93a63f2d8d1c30ecb6b263dee",
  1024: "42214739f095a406f3fc83deb889744ac00df831c10daa55189b5d121c855af7", 1025: "d00278ae47eb27b34faecf67b4fe263f82d5412916c1ffd97c8cb7fb814b8444",
  3073: "7124b49501012f81cc7f11ca069ec9226cecb8a2c850cfe644e327d22d3e1cd3", 4097: "9b4052b38f1c5fc8b1f9ff7ac7b27cd242487b3d890d15c96a1c25b8aa0fb995",
  8193: "bab6c09cb8ce8cf459261398d2e7aef35700bf488116ceb94a36d0f5f1b7bc3b", 31744: "62b6960e1a44bcc1eb1a611a8d6235b6b4b78f32e7abc4fb4c6cdcce94895c47" };
for (const [n, want] of Object.entries(B3)) ok(t.hex(t.blake3(Uint8Array.from({ length: +n }, (_, i) => i % 251))) === want, "blake3 over " + n + " bytes");
for (const n of [0, 1, 2, 3, 100]) { const u = Uint8Array.from({ length: n }, (_, i) => (i * 37) & 255); ok(t.base64(u) === Buffer.from(u).toString("base64"), "base64 of " + n + " bytes"); }
ok(t.hex(t.utf8("é✓")) === Buffer.from("é✓").toString("hex"), "utf8");
const page = '<!doctype html><meta charset="utf-8"><title>phone proof</title><p>Deployed by a Shortcut. This file\'s key is BLAKE3, as wrangler makes it.</p>';
ok(t.assetKey("/index.html", t.utf8(page)) === "3680cef9872e8a5a547a074e1919d95b", "asset key matches wrangler's for a known page");

// An in-memory Cloudflare.
const store = new Map(), deployments = [], calls = [];
class FakeRequest {
  constructor(url) { this.url = url; this.method = "GET"; this.headers = {}; this.form = null; }
  addParameterToMultipart(k, v) { (this.form ||= {})[k] = v; }
  async loadJSON() {
    const u = new URL(this.url), p = u.pathname.replace("/client/v4", ""), auth = this.headers.Authorization;
    calls.push(this.method + " " + p);
    const res = (result, success = true) => { this.response = { statusCode: success ? 200 : 400 }; return { success, result, errors: success ? [] : [{ code: 1, message: result }] }; };
    if (u.host === "dep.example") { const h = deployments.at(-1).manifest[u.pathname]; if (!h) throw new Error("404"); return JSON.parse(new TextDecoder().decode(store.get(h).bytes)); }
    if (p.startsWith("/pages/assets/")) {
      if (auth !== "Bearer jwt-1") return res("bad jwt", false);
      const b = JSON.parse(this.body);
      if (p.endsWith("check-missing")) return res(b.hashes.filter((h) => !store.has(h)));
      if (p.endsWith("upload")) {
        for (const it of b) store.set(it.key, { bytes: Buffer.from(it.value, "base64"), type: it.metadata.contentType, b64: it.value });
        return res(null);
      }
      return res(null);
    }
    if (auth !== "Bearer tok" || !p.startsWith("/accounts/acct/pages/projects/you-discoverywritten")) return res("bad token", false);
    if (p.endsWith("/upload-token")) return res({ jwt: "jwt-1" });
    if (p.endsWith("/deployments")) {
      const manifest = JSON.parse(this.form.manifest);
      for (const [path, h] of Object.entries(manifest)) {
        const a = store.get(h); if (!a) return res("not uploaded " + path, false);
        const ext = path.split(".").pop();
        if (t.hex(t.blake3(t.utf8(a.b64 + ext))).slice(0, 32) !== h) return res("key is not Pages' key for " + path, false);
      }
      deployments.push({ manifest, branch: this.form.branch });
      return res({ id: "d" + deployments.length, url: "https://dep.example/" });
    }
    return res({ name: "you-discoverywritten", production_branch: "main" });
  }
}
const opened = [];
const env = (args) => ({ Request: FakeRequest, args, Safari: { open: (u) => opened.push(u) }, sleep: async () => {} });

ok(/opened the vault/i.test(await t.run(env({ queryParameters: {} }))) && opened[0].includes("release.html?shortcut=trade&want=CLOUDFLARE_API_TOKEN,CLOUDFLARE_ACCOUNT_ID"), "with no keys it opens the release page");
const said = await t.run(env({ shortcutParameter: JSON.stringify({ CLOUDFLARE_API_TOKEN: "tok", CLOUDFLARE_ACCOUNT_ID: "acct" }) }));
ok(/Live at https:\/\/dep\.example/.test(said), "keys from the Shortcut: uploaded, deployed, read back (" + said + ")");
ok(deployments[0].branch === "phone-proof", "the proof goes to phone-proof");
ok(Object.keys(deployments[0].manifest).sort().join() === "/.well-known/trade-node.json,/index.html", "two files in the manifest");
ok(calls.filter((c) => c.startsWith("POST /pages/")).length === 3, "check-missing, upload, upsert-hashes");
ok(t.valuesFrom({ shortcutParameter: { CLOUDFLARE_API_TOKEN: "a", CLOUDFLARE_ACCOUNT_ID: "b" } }) !== null, "a dictionary from Shortcuts is read too");
ok(t.valuesFrom({ queryParameters: { CLOUDFLARE_API_TOKEN: "a", CLOUDFLARE_ACCOUNT_ID: "b" } }) !== null, "query parameters are read too");
let threw = null; try { await t.deploy(env({}), { token: "tok", account: "acct", project: "you-discoverywritten", branch: "main", files: {}, message: "" }); } catch (e) { threw = e; }
ok(threw && /production branch/.test(threw.message), "the production branch is refused");

if (fails) { console.error(fails + " failed"); process.exit(1); } console.log("trade tests passed");
