// phone/trade.js — DEPLOY TO CLOUDFLARE PAGES FROM A PHONE, in Scriptable. Loaded fresh on every run by
// the four-line `trade` script in Scriptable (phone/README.md), so a change here needs no reinstall.
//
// Run `trade` in Scriptable: it opens the vault's release page. Pick the entries, make the passkey
// gesture, and the page hands the token and account id back to `trade` (through the one-action
// Shortcut "trade"), which uploads by Cloudflare's Direct Upload and opens what it deployed. Nothing
// is stored: the values live as long as this run. Scriptable's Request is native, so CORS is no wall.
//
// Today it deploys the proof: two files to the phone-proof preview branch, production untouched.

const RELEASE = "https://you.discoverywritten.com/vault/release.html";
const WANT = ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID"];
const API = "https://api.cloudflare.com/client/v4";
const PROJECT = "you-discoverywritten";
const BRANCH = "phone-proof";
const STAMP = ".well-known/trade-node.json";

// ---------------------------------------------------------------- bytes, base64, BLAKE3 --
// Written out: Scriptable's JavaScriptCore has no TextEncoder or btoa to count on.
const utf8 = (s) => Uint8Array.from(unescape(encodeURIComponent(s)), (c) => c.charCodeAt(0));
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function base64(u8) {
  let out = "";
  for (let i = 0; i < u8.length; i += 3) {
    const n = (u8[i] << 16) | ((u8[i + 1] || 0) << 8) | (u8[i + 2] || 0);
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < u8.length ? B64[(n >> 6) & 63] : "=") + (i + 2 < u8.length ? B64[n & 63] : "=");
  }
  return out;
}
const hex = (u8) => Array.from(u8, (b) => b.toString(16).padStart(2, "0")).join("");

const IV = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
const PERM = [2, 6, 3, 10, 7, 0, 4, 13, 1, 11, 12, 5, 9, 14, 15, 8];
const CHUNK_START = 1, CHUNK_END = 2, PARENT = 4, ROOT = 8;

function compress(cv, m, counter, len, flags) {
  const v = [...cv, IV[0], IV[1], IV[2], IV[3], counter >>> 0, Math.floor(counter / 0x100000000) >>> 0, len, flags];
  const g = (a, b, c, d, x, y) => {
    v[a] = (v[a] + v[b] + x) >>> 0; v[d] ^= v[a]; v[d] = ((v[d] >>> 16) | (v[d] << 16)) >>> 0;
    v[c] = (v[c] + v[d]) >>> 0; v[b] ^= v[c]; v[b] = ((v[b] >>> 12) | (v[b] << 20)) >>> 0;
    v[a] = (v[a] + v[b] + y) >>> 0; v[d] ^= v[a]; v[d] = ((v[d] >>> 8) | (v[d] << 24)) >>> 0;
    v[c] = (v[c] + v[d]) >>> 0; v[b] ^= v[c]; v[b] = ((v[b] >>> 7) | (v[b] << 25)) >>> 0;
  };
  for (let r = 0; r < 7; r++) {
    g(0, 4, 8, 12, m[0], m[1]); g(1, 5, 9, 13, m[2], m[3]); g(2, 6, 10, 14, m[4], m[5]); g(3, 7, 11, 15, m[6], m[7]);
    g(0, 5, 10, 15, m[8], m[9]); g(1, 6, 11, 12, m[10], m[11]); g(2, 7, 8, 13, m[12], m[13]); g(3, 4, 9, 14, m[14], m[15]);
    if (r < 6) m = PERM.map((i) => m[i]);
  }
  return v.slice(0, 8).map((x, i) => (x ^ v[i + 8]) >>> 0);
}

function words(bytes, at, len) {
  const m = new Array(16).fill(0);
  for (let i = 0; i < len; i++) m[i >> 2] |= bytes[at + i] << (8 * (i & 3));
  return m.map((x) => x >>> 0);
}

function chunkCV(bytes, start, end, index, root) {
  let cv = IV;
  const blocks = Math.max(1, Math.ceil((end - start) / 64));
  for (let j = 0; j < blocks; j++) {
    const at = start + j * 64, len = Math.min(64, end - at);
    let flags = (j === 0 ? CHUNK_START : 0) | (j === blocks - 1 ? CHUNK_END : 0);
    if (root && j === blocks - 1) flags |= ROOT;
    cv = compress(cv, words(bytes, at, len), index, len, flags);
  }
  return cv;
}

function tree(cvs, root) {
  if (cvs.length === 1) return cvs[0];
  let left = 1; while (left * 2 < cvs.length) left *= 2;
  return compress(IV, [...tree(cvs.slice(0, left), false), ...tree(cvs.slice(left), false)], 0, 64, PARENT | (root ? ROOT : 0));
}

// The first 32 bytes of BLAKE3(bytes).
function blake3(bytes) {
  const n = Math.max(1, Math.ceil(bytes.length / 1024));
  const out = n === 1 ? chunkCV(bytes, 0, bytes.length, 0, true)
    : tree(Array.from({ length: n }, (_, i) => chunkCV(bytes, i * 1024, Math.min(bytes.length, (i + 1) * 1024), i, false)), true);
  const u8 = new Uint8Array(32);
  out.forEach((w, i) => { u8[i * 4] = w & 255; u8[i * 4 + 1] = (w >>> 8) & 255; u8[i * 4 + 2] = (w >>> 16) & 255; u8[i * 4 + 3] = w >>> 24; });
  return u8;
}

// Pages keys an asset as wrangler does: BLAKE3 over its base64 and its extension, 32 hex characters.
function assetKey(path, bytes) {
  const name = path.split("/").pop(), dot = name.lastIndexOf(".");
  return hex(blake3(utf8(base64(bytes) + (dot > 0 ? name.slice(dot + 1) : "")))).slice(0, 32);
}

// ------------------------------------------------------------------------- Direct Upload --
// files: { "/path": { bytes: Uint8Array, type } }. The calls wrangler makes, in its order.
async function deploy(env, { token, account, project, branch, files, message }) {
  const call = async (method, path, auth, body, form) => {
    const r = new env.Request(API + path);
    r.method = method;
    r.headers = { Authorization: "Bearer " + auth };
    if (form) for (const [k, v] of Object.entries(form)) r.addParameterToMultipart(k, v);
    else if (body !== undefined) { r.headers["Content-Type"] = "application/json"; r.body = JSON.stringify(body); }
    let j;
    try { j = await r.loadJSON(); } catch (e) { throw new Error(method + " " + path.replace(account, "…") + " did not answer as JSON (" + ((r.response || {}).statusCode || e.message) + ")"); }
    if (!j || !j.success) throw new Error(method + " " + path.replace(account, "…") + " refused: " + ((j && j.errors) || []).map((e) => e.code + " " + e.message).join("; "));
    return j.result;
  };
  const base = "/accounts/" + account + "/pages/projects/" + project;
  const info = await call("GET", base, token);
  if (branch === (info.production_branch || "main")) throw new Error(branch + " is " + project + "'s production branch; the proof does not go there.");
  const jwt = (await call("GET", base + "/upload-token", token)).jwt;
  const manifest = {}, items = {};
  for (const [path, f] of Object.entries(files)) {
    const key = assetKey(path, f.bytes);
    manifest[path] = key;
    items[key] = { key, value: base64(f.bytes), metadata: { contentType: f.type }, base64: true };
  }
  const missing = new Set(await call("POST", "/pages/assets/check-missing", jwt, { hashes: Object.keys(items) }) || []);
  const todo = Object.values(items).filter((i) => missing.has(i.key));
  for (let i = 0; i < todo.length; i += 500) await call("POST", "/pages/assets/upload", jwt, todo.slice(i, i + 500));
  await call("POST", "/pages/assets/upsert-hashes", jwt, { hashes: Object.keys(items) });
  const dep = await call("POST", base + "/deployments", token, undefined, { manifest: JSON.stringify(manifest), branch, commit_message: message, commit_dirty: "true" });
  return { dep, uploaded: todo.length, total: Object.keys(files).length };
}

async function readBack(env, url, nonce, tries = 12) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = new env.Request(url.replace(/\/$/, "") + "/" + STAMP);
      const got = await r.loadJSON();
      if (got && got.nonce === nonce) return true;
    } catch (e) { /* not there yet */ }
    await env.sleep(5000);
  }
  return false;
}

// ---------------------------------------------------------------------------------- run --
function valuesFrom(args) {
  let v = args.shortcutParameter;
  if (typeof v === "string") { try { v = JSON.parse(v); } catch (e) { v = null; } }
  if (!v || typeof v !== "object") v = args.queryParameters || {};
  return WANT.every((k) => typeof v[k] === "string" && v[k]) ? v : null;
}

function proofFiles(nonce) {
  const page = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">' +
    "<title>phone proof</title><p>Deployed from a phone by Scriptable. Nonce <code>" + nonce + "</code>.</p>";
  return {
    "/index.html": { bytes: utf8(page), type: "text/html" },
    ["/" + STAMP]: { bytes: utf8(JSON.stringify({ name: "phone-proof", role: "proof", from: "phone/trade.js", nonce }, null, 2) + "\n"), type: "application/json" },
  };
}

async function run(env) {
  const v = valuesFrom(env.args);
  if (!v) {
    const q = "?shortcut=trade&want=" + WANT.join(",") + "&for=" + encodeURIComponent("deploy " + PROJECT + " from this phone");
    env.Safari.open(RELEASE + q);
    return "Opened the vault's release page. It hands the keys back to trade.";
  }
  const nonce = Math.random().toString(16).slice(2, 10) + Date.now().toString(16);
  const { dep, uploaded, total } = await deploy(env, {
    token: v.CLOUDFLARE_API_TOKEN, account: v.CLOUDFLARE_ACCOUNT_ID, project: PROJECT, branch: BRANCH,
    files: proofFiles(nonce), message: "phone proof " + nonce,
  });
  const url = dep.url || (dep.aliases || [])[0];
  const live = url && await readBack(env, url, nonce);
  const say = "Uploaded " + uploaded + " of " + total + " file(s). " + (live ? "Live at " : "Deployed, not read back yet: ") + url;
  if (url) env.Safari.open(url);
  return say;
}

const test = globalThis.__tradeTest;
if (test) return { blake3, base64, assetKey, deploy, run, valuesFrom, utf8, hex };
const env = { Request, args, Safari, sleep: (ms) => new Promise((r) => Timer.schedule(ms, false, r)) };
try {
  const said = await run(env);
  if (config.runsInApp) { const a = new Alert(); a.title = "trade"; a.message = said; a.addAction("OK"); await a.present(); }
  Script.setShortcutOutput(said);
} catch (e) {
  const a = new Alert(); a.title = "trade stopped"; a.message = String(e.message || e); a.addAction("OK"); await a.present();
  Script.setShortcutOutput("trade stopped: " + (e.message || e));
}
Script.complete();
