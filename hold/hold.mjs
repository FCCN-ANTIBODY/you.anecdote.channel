// hold/hold.mjs — HOLD THE SITE ON THIS PHONE, and read back exactly what is held.
//
// The node writes /.well-known/trade-node-files.json at build: every served file with its sha256 and
// type, plus _headers and _redirects (read by Pages at deploy, never served, so they ride in the list).
// hold() fetches that list and every file in it and checks each hash. A phone on bad wifi, with Safari
// sent to the background mid-way, loses fetches all the time, so every file that checks is KEPT as it
// lands, in the "you-holding" cache, and the next pass fetches only what is still missing (a file the
// phone already holds with the same hash is never fetched again). Each fetch has a timeout and a few
// tries. Only when every file of the list checks is the set moved into "you-held", which sw.js reads:
// what is held is whole, and progress is never thrown away.
// held() reads it back and checks the hashes again, so what a deploy sends is what was verified.
// Every dependency is passed in, so the same code runs in the page and in a test.

export const HELD = "you-held";
export const HOLDING = "you-holding";
export const LIST = "/.well-known/trade-node-files.json";

const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
const sha256 = async (subtle, bytes) => hex(await subtle.digest("SHA-256", bytes));
const stopped = (signal) => { const e = new Error("stopped"); e.name = "AbortError"; e.reason = signal.reason; return e; };

// One fetch, body included, that gives up after `ms` or when `signal` is aborted. iOS freezes a
// backgrounded tab's network, and a frozen fetch never settles on its own.
async function fetchBytes(fetch, path, ms, signal) {
  const ctl = new AbortController();
  const stop = () => ctl.abort();
  signal?.addEventListener("abort", stop);
  const timer = setTimeout(stop, ms);
  try {
    const r = await fetch(path, { cache: "no-store", signal: ctl.signal });
    if (!r.ok) throw new Error(path + ": " + r.status);
    return new Uint8Array(await r.arrayBuffer());
  } finally { clearTimeout(timer); signal?.removeEventListener("abort", stop); }
}

async function checked(cache, subtle, path, sha) {
  const r = await cache.match(path);
  if (!r) return null;
  const bytes = new Uint8Array(await r.arrayBuffer());
  return (await sha256(subtle, bytes)) === sha ? bytes : null;
}

// A hold that stopped part way: { total, kept } from what "you-holding" has, or null.
export async function holding({ caches }) {
  const stage = await caches.open(HOLDING);
  const r = await stage.match(LIST);
  if (!r) return null;
  const files = JSON.parse(await r.text()).files || {};
  const keys = new Set((await stage.keys()).map((q) => new URL(q.url).pathname));
  return { total: Object.keys(files).length, kept: Object.keys(files).filter((p) => keys.has(p)).length };
}

// progress({ kept, total }) after each file kept. Returns { whole, count, kept, missing, bad, stamp }:
// missing are files the network did not deliver (run it again; it resumes), bad are files that
// arrived and do not match the list (the site changed under us, or something is wrong).
export async function hold({ fetch, caches, subtle, progress = () => {}, signal,
  timeout = 30000, tries = 3, parallel = 4, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const listText = new TextDecoder().decode(await fetchBytes(fetch, LIST, timeout, signal).catch((e) => {
    if (signal?.aborted) throw stopped(signal);
    throw new Error("could not fetch the site's file list (" + e.message + ")");
  }));
  const list = JSON.parse(listText);
  const paths = Object.keys(list.files || {});
  const total = paths.length;
  const stage = await caches.open(HOLDING), keep = await caches.open(HELD);
  await stage.put(LIST, new Response(listText, { headers: { "Content-Type": "application/json" } }));
  for (const q of await stage.keys()) {                        // a file the list no longer has is not kept
    const p = new URL(q.url).pathname;
    if (p !== LIST && !(p in list.files)) await stage.delete(q);
  }
  const put = (p, bytes) => stage.put(p, new Response(bytes, { headers: { "Content-Type": list.files[p].type } }));

  const done = new Set(), todo = [];
  for (const p of paths) {
    const sha = list.files[p].sha256;
    if (await checked(stage, subtle, p, sha)) done.add(p);
    else {
      const prior = await checked(keep, subtle, p, sha);        // unchanged since the last hold
      if (prior) { await put(p, prior); done.add(p); } else todo.push(p);
    }
  }
  progress({ kept: done.size, total });

  const missing = [], bad = [];
  const one = async (p) => {
    let mismatch = false;
    for (let i = 0; i < tries; i++) {
      if (signal?.aborted) return;
      try {
        const bytes = await fetchBytes(fetch, p, timeout, signal);
        if ((await sha256(subtle, bytes)) === list.files[p].sha256) {
          await put(p, bytes); done.add(p); progress({ kept: done.size, total }); return;
        }
        mismatch = true;
      } catch { mismatch = false; }
      if (signal?.aborted) return;
      if (i < tries - 1) await sleep(1000 * 2 ** i);
    }
    (mismatch ? bad : missing).push(p);
  };
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(parallel, todo.length) }, async () => {
    while (next < todo.length && !signal?.aborted) await one(todo[next++]);
  }));
  if (signal?.aborted) throw stopped(signal);
  if (missing.length || bad.length) return { whole: false, count: total, kept: done.size, missing, bad };

  // Every file checks: move the set into what is held, the list last, then drop what it no longer has.
  for (const p of paths) await keep.put(p, (await stage.match(p)));
  await keep.put(LIST, new Response(listText, { headers: { "Content-Type": "application/json" } }));
  for (const q of await keep.keys()) {
    const p = new URL(q.url).pathname;
    if (p !== LIST && !(p in list.files)) await keep.delete(q);
  }
  await caches.delete(HOLDING);
  return { whole: true, count: total, kept: total, missing: [], bad: [], stamp: await stampFrom(keep, list) };
}

async function stampFrom(cache, list) {
  const r = await cache.match(list.stamp || "/.well-known/trade-node.json");
  try { return r ? JSON.parse(await r.text()) : null; } catch { return null; }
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
