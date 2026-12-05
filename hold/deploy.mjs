// hold/deploy.mjs — THE DEPLOY, BUILT ON THIS PHONE FROM WHAT IT HOLDS. No network: everything Cloudflare's
// Direct Upload needs is computed here, and one Shortcut only transmits it when there is a connection.
//
// Pages addresses an asset by BLAKE3 over its base64 and its extension, first 32 hex characters (what
// wrangler computes). That hash is Cloudflare's, not ours: it is here because the API keys by it, and it
// is used for nothing else. The calls the package is for, in order:
//   1. GET  token_url, Authorization: auth                      → result.jwt
//   2. POST upload_url, Authorization: Bearer <jwt>, JSON body: upload
//   3. POST deploy_url, Authorization: auth, form: manifest, branch, _headers, _redirects (as files)
// check-missing and upsert-hashes only save bandwidth, so a package uploads everything and skips them.

const API = "https://api.cloudflare.com/client/v4";
const enc = new TextEncoder();
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
export function base64(u8) {
  let out = "";
  for (let i = 0; i < u8.length; i += 3) {
    const n = (u8[i] << 16) | ((u8[i + 1] || 0) << 8) | (u8[i + 2] || 0);
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < u8.length ? B64[(n >> 6) & 63] : "=") + (i + 2 < u8.length ? B64[n & 63] : "=");
  }
  return out;
}
export const hex = (u8) => Array.from(u8, (b) => b.toString(16).padStart(2, "0")).join("");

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
export function blake3(bytes) {
  const n = Math.max(1, Math.ceil(bytes.length / 1024));
  const out = n === 1 ? chunkCV(bytes, 0, bytes.length, 0, true)
    : tree(Array.from({ length: n }, (_, i) => chunkCV(bytes, i * 1024, Math.min(bytes.length, (i + 1) * 1024), i, false)), true);
  const u8 = new Uint8Array(32);
  out.forEach((w, i) => { u8[i * 4] = w & 255; u8[i * 4 + 1] = (w >>> 8) & 255; u8[i * 4 + 2] = (w >>> 16) & 255; u8[i * 4 + 3] = w >>> 24; });
  return u8;
}

// Pages' key for one asset.
export function assetKey(path, bytes) {
  const name = path.split("/").pop(), dot = name.lastIndexOf(".");
  return hex(blake3(enc.encode(base64(bytes) + (dot > 0 ? name.slice(dot + 1) : "")))).slice(0, 32);
}

// The project this site deploys as: the node's answers ride in the held copy as /you.yml.
export function projectOf(files) {
  const y = files.get("/you.yml");
  const m = y && new TextDecoder().decode(y.bytes).match(/^project:\s*["']?([A-Za-z0-9-]+)/m);
  return m ? m[1] : null;
}

// held: what hold.mjs's held() returns. values: { CLOUDFLARE_PAGES_TOKEN, CLOUDFLARE_ACCOUNT_ID }.
export function pack(held, values, { project = projectOf(held.files), branch }) {
  const token = values.CLOUDFLARE_PAGES_TOKEN, account = values.CLOUDFLARE_ACCOUNT_ID;
  if (!token || !account) throw new Error("the vault released no CLOUDFLARE_PAGES_TOKEN or CLOUDFLARE_ACCOUNT_ID");
  if (!project || !/^[a-z0-9-]+$/.test(project)) throw new Error("no Pages project to deploy to");
  if (!branch || !/^[A-Za-z0-9._\/-]+$/.test(branch)) throw new Error("no branch to deploy to");
  const manifest = {}, upload = new Map();
  // The list itself goes too, or the deployed site could not be held again.
  const all = new Map(held.files);
  if (held.listText) all.set("/.well-known/trade-node-files.json", { bytes: enc.encode(held.listText), type: "application/json" });
  for (const [path, f] of all) {
    const key = assetKey(path, f.bytes);
    manifest[path] = key;
    if (!upload.has(key)) upload.set(key, { key, value: base64(f.bytes), metadata: { contentType: f.type }, base64: true });
  }
  const base = API + "/accounts/" + account + "/pages/projects/" + project;
  return {
    what: "trade-node deploy/v1", project, branch, stamp: held.stamp || null,
    auth: "Bearer " + token,
    token_url: base + "/upload-token",
    upload_url: API + "/pages/assets/upload",
    upload: JSON.stringify([...upload.values()]),
    deploy_url: base + "/deployments",
    manifest: JSON.stringify(manifest),
    _headers: held.extras._headers || "",
    _redirects: held.extras._redirects || "",
  };
}
