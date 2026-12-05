// hold/hold.mjs — HOLD THE SITE ON THIS PHONE, and read back exactly what is held.
//
// The node writes /.well-known/trade-node-files.json at build: every served file with its sha256 and
// type, plus _headers and _redirects (read by Pages at deploy, never served, so they ride in the list).
// hold() fetches that list and every file in it, checks each hash, and writes the set into the
// "you-held" cache only if all of it checks: a held site is whole or it is the one held before.
// held() reads it back and checks the hashes again, so what a deploy sends is what was verified.
// Every dependency is passed in, so the same code runs in the page and in a test.

export const HELD = "you-held";
export const LIST = "/.well-known/trade-node-files.json";

const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
const sha256 = async (subtle, bytes) => hex(await subtle.digest("SHA-256", bytes));

export async function hold({ fetch, caches, subtle, progress = () => {} }) {
  const listRes = await fetch(LIST, { cache: "no-store" });
  if (!listRes.ok) throw new Error("the site has no file list (" + listRes.status + "); it was not built by a node that writes one");
  const listText = await listRes.text();
  const list = JSON.parse(listText);
  const paths = Object.keys(list.files || {});
  const got = new Map(), bad = [];
  let n = 0;
  for (const p of paths) {
    const want = list.files[p];
    let bytes = null;
    try { const r = await fetch(p, { cache: "no-store" }); if (r.ok) bytes = new Uint8Array(await r.arrayBuffer()); } catch {}
    if (!bytes || (await sha256(subtle, bytes)) !== want.sha256) bad.push(p);
    else got.set(p, bytes);
    progress(++n, paths.length);
  }
  if (bad.length) return { whole: false, bad, count: paths.length };
  const cache = await caches.open(HELD);
  for (const [p, bytes] of got) await cache.put(p, new Response(bytes, { headers: { "Content-Type": list.files[p].type } }));
  await cache.put(LIST, new Response(listText, { headers: { "Content-Type": "application/json" } }));
  for (const req of await cache.keys()) {
    const p = new URL(req.url).pathname;
    if (p !== LIST && !got.has(p)) await cache.delete(req);
  }
  return { whole: true, bad: [], count: paths.length, stamp: await stampOf(got, list) };
}

// What is held: { list, files: Map(path -> { bytes, type }), extras, stamp }. Throws unless every file
// in the held list is present and still hashes to what the list says.
export async function held({ caches, subtle }) {
  const cache = await caches.open(HELD);
  const listRes = await cache.match(LIST);
  if (!listRes) throw new Error("nothing is held on this phone yet");
  const listText = await listRes.text();
  const list = JSON.parse(listText);
  const files = new Map(), bad = [];
  for (const [p, want] of Object.entries(list.files || {})) {
    const r = await cache.match(p);
    const bytes = r ? new Uint8Array(await r.arrayBuffer()) : null;
    if (!bytes || (await sha256(subtle, bytes)) !== want.sha256) bad.push(p);
    else files.set(p, { bytes, type: want.type });
  }
  if (bad.length) throw new Error("the held copy is not whole: " + bad.slice(0, 3).join(", ") + (bad.length > 3 ? " and " + (bad.length - 3) + " more" : ""));
  return { list, listText, files, extras: list.extras || {}, stamp: await stampOf(files, list) };
}

async function stampOf(files, list) {
  const s = files.get(list.stamp || "/.well-known/trade-node.json");
  if (!s) return null;
  try { return JSON.parse(new TextDecoder().decode(s.bytes || s)); } catch { return null; }
}
