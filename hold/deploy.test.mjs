// hold/deploy.test.mjs — the package a phone builds from what it holds: Pages' keys against BLAKE3's
// reference vectors and a key wrangler made, and the package's shape.
import { blake3, base64, hex, assetKey, projectOf, pack } from "./deploy.mjs";
let fails = 0;
const ok = (c, m) => { console.log((c ? "  ok: " : "  FAIL: ") + m); if (!c) fails++; };
const te = new TextEncoder();

const B3 = { 0: "af1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262", 1: "2d3adedff11b61f14c886e35afa036736dcd87a74d27b5c1510225d0f592e213",
  64: "4eed7141ea4a5cd4b788606bd23f46e212af9cacebacdc7d1f4c6dc7f2511b98", 65: "de1e5fa0be70df6d2be8fffd0e99ceaa8eb6e8c93a63f2d8d1c30ecb6b263dee",
  1024: "42214739f095a406f3fc83deb889744ac00df831c10daa55189b5d121c855af7", 1025: "d00278ae47eb27b34faecf67b4fe263f82d5412916c1ffd97c8cb7fb814b8444",
  3073: "7124b49501012f81cc7f11ca069ec9226cecb8a2c850cfe644e327d22d3e1cd3", 8193: "bab6c09cb8ce8cf459261398d2e7aef35700bf488116ceb94a36d0f5f1b7bc3b",
  31744: "62b6960e1a44bcc1eb1a611a8d6235b6b4b78f32e7abc4fb4c6cdcce94895c47" };
for (const [n, want] of Object.entries(B3)) ok(hex(blake3(Uint8Array.from({ length: +n }, (_, i) => i % 251))) === want, "blake3 over " + n + " bytes");
for (const n of [0, 1, 2, 3, 100]) { const u = Uint8Array.from({ length: n }, (_, i) => (i * 37) & 255); ok(base64(u) === Buffer.from(u).toString("base64"), "base64 of " + n + " bytes"); }
const page = '<!doctype html><meta charset="utf-8"><title>phone proof</title><p>Deployed by a Shortcut. This file\'s key is BLAKE3, as wrangler makes it.</p>';
ok(assetKey("/index.html", te.encode(page)) === "3680cef9872e8a5a547a074e1919d95b", "a key matches wrangler's for a known page");

const file = (s, type = "text/html") => ({ bytes: te.encode(s), type });
const held = { files: new Map([["/index.html", file("<p>a")], ["/copy.html", file("<p>a")], ["/you.yml", file('url: "x"\nproject: "you-discoverywritten"\n', "text/yaml")]]),
  extras: { _headers: "/*\n  X: y\n", _redirects: "/a /b 301\n" }, stamp: { commit: "c1" }, listText: '{"files":{}}' };
ok(projectOf(held.files) === "you-discoverywritten", "the project comes from the held you.yml");
const p = pack(held, { CLOUDFLARE_PAGES_TOKEN: "tok", CLOUDFLARE_ACCOUNT_ID: "acct" }, { branch: "phone-proof" });
const manifest = JSON.parse(p.manifest), upload = JSON.parse(p.upload);
ok(Object.keys(manifest).sort().join() === "/.well-known/trade-node-files.json,/copy.html,/index.html,/you.yml", "every held file, and the list, is in the manifest");
ok(upload.length === 3 && manifest["/index.html"] === manifest["/copy.html"], "the same bytes upload once");
ok(upload.every((u) => u.base64 && Buffer.from(u.value, "base64").length > 0 && u.metadata.contentType), "uploads are base64 with a type");
ok(p.token_url === "https://api.cloudflare.com/client/v4/accounts/acct/pages/projects/you-discoverywritten/upload-token" && p.auth === "Bearer tok", "the token call is spelled out");
ok(p.deploy_url.endsWith("/accounts/acct/pages/projects/you-discoverywritten/deployments") && p.branch === "phone-proof", "the deployment call is spelled out");
ok(p._headers.includes("X: y") && p._redirects.includes("301") && !("/_headers" in manifest), "_headers and _redirects ride beside the manifest");
let threw = null; try { pack(held, { CLOUDFLARE_PAGES_TOKEN: "tok" }, { branch: "main" }); } catch (e) { threw = e; } ok(threw, "no account id is refused");
threw = null; try { pack(held, { CLOUDFLARE_PAGES_TOKEN: "t", CLOUDFLARE_ACCOUNT_ID: "a" }, { branch: "" }); } catch (e) { threw = e; } ok(threw, "no branch is refused");

if (fails) { console.error(fails + " failed"); process.exit(1); } console.log("deploy tests passed");
