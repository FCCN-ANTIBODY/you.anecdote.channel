// dark/dark.mjs — DARK MODE: take a site's pristine bottle onto this phone, and open it as it was.
//
// A site's deploy shelves its own source at /.well-known/bottle.json + bottle.pack[.N] (discoverywritten.com's
// tools/bottle): one git packfile of the real commit, the site's folder whole. This fetches ONLY those
// bytes. Each part comes down in ranges, and every range that lands is kept, so a cut download resumes
// where it stopped; a server that won't do ranges gets whole parts instead. A lost fetch is tried again
// at a steady pace for as long as it takes: no backoff, no giving up (an endurance game). The pack is
// checked once as a whole (size and sha256 from bottle.json), then read with git-enough, which computes
// every object's id from its bytes, and walked from the commit down: every tree and file the bottle
// says it carries must be there, under the id its parent names. Then it is held, by commit.
//
// The leash: a held bottle is the known-good source. A newer one is only taken forward when its commit
// descends from the held one (bottle.pack carries recent commit objects for exactly this check) and the
// held bottle's one owner stays, or hands over by its own signature (goblin.mjs).
// Every dependency is passed in, so the same code runs in the page and in a test.

import { judge } from "./goblin.mjs";
import { readPack } from "../anecdote.channel/git-enough/unpack.mjs";
import { parseCommit, parseTree } from "../anecdote.channel/git-enough/read.mjs";

export const DARK = "you-dark";             // held bottles: <origin>/bottle.json and <origin>/bottle.pack
export const LANDING = "you-dark-landing";  // ranges of a bottle still coming down
export const SHELF = "/.well-known/bottle.json";
export const CHUNK = 1024 * 1024;

const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
const stopped = () => Object.assign(new Error("stopped"), { name: "AbortError" });
const key = (from, name) => new URL(name, "https://dark.invalid/" + encodeURIComponent(from) + "/").href;

async function timed(fetch, url, init, ms, signal) {
  const ctl = new AbortController(), stop = () => ctl.abort();
  signal?.addEventListener("abort", stop);
  const t = setTimeout(stop, ms);
  try {
    const r = await fetch(url, { ...init, cache: "no-store", signal: ctl.signal });
    const bytes = new Uint8Array(await r.arrayBuffer());
    if (signal?.aborted) throw stopped();
    return { r, bytes };
  } finally { clearTimeout(t); signal?.removeEventListener("abort", stop); }
}

// Fetch the bottle from `from` (an origin, e.g. https://discoverywritten.com). progress({ got, total,
// waiting }). Returns { shelf, pack } with the pack whole and its sha256 checked.
export async function fetchBottle({ fetch, caches, subtle, from, progress = () => {}, signal,
  timeout = 30000, pause = 2000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const wait = async () => { if (signal?.aborted) throw stopped(); progress({ ...seen, waiting: true }); await sleep(pause); };
  const seen = { got: 0, total: 0 };
  let shelf;
  for (;;) {
    try {
      const { r, bytes } = await timed(fetch, from + SHELF, {}, timeout, signal);
      if (r.status === 404) throw new Error(from + " has no bottle on its shelf (" + SHELF + ")");
      if (r.ok) { shelf = JSON.parse(new TextDecoder().decode(bytes)); break; }
    } catch (e) { if (signal?.aborted) throw stopped(); if (/no bottle/.test(e.message)) throw e; }
    await wait();
  }
  const land = await caches.open(LANDING);
  const mine = key(from, shelf.pack.sha256 + "/");
  for (const q of await land.keys()) if (!q.url.startsWith(mine)) await land.delete(q);   // an older bottle's ranges
  const parts = shelf.pack.parts;
  const chunks = parts.map((p) => Math.max(1, Math.ceil(p.bytes / CHUNK)));
  seen.total = shelf.pack.bytes;
  const have = async (i, c) => land.match(mine + i + "/" + c);
  for (let i = 0; i < parts.length; i++) for (let c = 0; c < chunks[i]; c++) if (await have(i, c)) seen.got += Math.min(CHUNK, parts[i].bytes - c * CHUNK);
  progress({ ...seen });

  let ranged = true;
  for (let i = 0; i < parts.length; i++) {
    const url = from + parts[i].path;
    for (let c = 0; c < chunks[i];) {
      if (await have(i, c)) { c++; continue; }
      const lo = c * CHUNK, hi = Math.min(parts[i].bytes, lo + CHUNK) - 1;
      try {
        const { r, bytes } = await timed(fetch, url, ranged ? { headers: { Range: "bytes=" + lo + "-" + hi } } : {}, ranged ? timeout : timeout * 10, signal);
        if (r.status === 206 && bytes.length === hi - lo + 1) {
          await land.put(mine + i + "/" + c, new Response(bytes)); seen.got += bytes.length; c++;
        } else if (r.status === 200 && bytes.length === parts[i].bytes) {   // no ranges here: the whole part came
          for (let k = 0; k < chunks[i]; k++) if (!(await have(i, k))) {
            const piece = bytes.subarray(k * CHUNK, Math.min(bytes.length, (k + 1) * CHUNK));
            await land.put(mine + i + "/" + k, new Response(piece)); seen.got += piece.length;
          }
          c = chunks[i];
        } else { await wait(); continue; }                               // cut short, or an error page
        progress({ ...seen });
      } catch (e) {
        if (signal?.aborted) throw stopped();
        if (ranged && e instanceof TypeError && c === 0 && seen.got === 0) ranged = false;   // perhaps CORS will not pass Range
        else await wait();
      }
    }
  }

  const pack = new Uint8Array(shelf.pack.bytes);
  let at = 0;
  for (let i = 0; i < parts.length; i++) for (let c = 0; c < chunks[i]; c++) {
    const b = new Uint8Array(await (await have(i, c)).arrayBuffer()); pack.set(b, at); at += b.length;
  }
  if (at !== pack.length || hex(await subtle.digest("SHA-256", pack)) !== shelf.pack.sha256) {
    for (const q of await land.keys()) if (q.url.startsWith(mine)) await land.delete(q);
    throw new Error("the bottle came down whole but does not match its shelf's sha256; its ranges were dropped and it will come down again");
  }
  return { shelf, pack };
}

// Open a pack against its shelf: every object id computed from its bytes, then walked from the commit:
// the commit, its tree, and each carried folder whole must be present. Returns { commit, files } with
// files: Map(path -> bytes) for the shelf's site folder (paths relative to it, leading "/").
export async function openBottle(shelf, pack, { inflate } = {}) {
  const { objects } = await readPack(pack, inflate ? { inflate } : {});
  const need = (oid, type, what) => {
    const o = objects.get(oid);
    if (!o || o.type !== type) throw new Error("the bottle is missing " + what + " (" + oid.slice(0, 12) + ")");
    return o.content;
  };
  const commit = parseCommit(need(shelf.commit, "commit", "its commit"));
  if (commit.tree !== shelf.tree) throw new Error("the bottle's commit names a different tree than its shelf says");
  const root = parseTree(need(commit.tree, "tree", "its root tree"));
  const files = new Map(), rules = new Map();
  const walk = (oid, at, keep) => {
    for (const e of parseTree(need(oid, "tree", at || "a folder"))) {
      const path = at + "/" + e.name;
      if (e.mode === "40000") walk(e.oid, path, keep);
      else if (e.mode === "160000") continue;                         // a submodule: not carried
      else { const b = need(e.oid, "blob", path); if (keep) files.set(path.slice(keep.length), b); else rules.set(path, b); }
    }
  };
  for (const name of shelf.carries || [shelf.site]) {
    const e = root.find((x) => x.name === name);
    if (e) walk(e.oid, "/" + name, name === shelf.site ? "/" + name : null);
  }
  return { commit: { id: shelf.commit, ...commit }, files, rules, objects };
}

// Does commit `newer` descend from `held`? Walks the parents the pack carries.
export function descends(objects, newer, held) {
  const seen = new Set(), todo = [newer];
  while (todo.length) {
    const id = todo.pop();
    if (id === held) return true;
    if (seen.has(id)) continue; seen.add(id);
    const o = objects.get(id);
    if (o?.type === "commit") todo.push(...parseCommit(o.content).parents);
  }
  return false;
}

// Hold an opened bottle (openBottle's result plus its shelf and pack) for `from`, and drop its landed
// ranges. The held bottle's rules judge it first (goblin.mjs): it must descend from the held commit and
// keep the held owner, or carry that owner's own handover. There is no inline way around that: breaking
// trust is not a tap.
export async function holdBottle({ caches, from, shelf, pack, opened }) {
  const dark = await caches.open(DARK);
  const prior = await dark.match(key(from, "bottle.json"));
  const ownedBy = await dark.match(key(from, "owner.json"));
  const held = prior ? { commit: JSON.parse(await prior.text()).commit, owner: ownedBy ? JSON.parse(await ownedBy.text()) : null } : null;
  const owner = await judge(held, opened);
  await dark.put(key(from, "bottle.pack"), new Response(pack));
  await dark.put(key(from, "bottle.json"), new Response(JSON.stringify(shelf)));
  if (owner) await dark.put(key(from, "owner.json"), new Response(JSON.stringify(owner)));
  const land = await caches.open(LANDING);
  for (const q of await land.keys()) if (q.url.startsWith(key(from, ""))) await land.delete(q);
  return { owner };
}

// Who owns what is held for `from`, or null.
export async function heldOwner({ caches, from }) {
  const r = await (await caches.open(DARK)).match(key(from, "owner.json"));
  return r ? JSON.parse(await r.text()) : null;
}

// What is held for `from`: { shelf, pack } or null.
export async function heldBottle({ caches, from }) {
  const dark = await caches.open(DARK);
  const s = await dark.match(key(from, "bottle.json")), p = await dark.match(key(from, "bottle.pack"));
  return s && p ? { shelf: JSON.parse(await s.text()), pack: new Uint8Array(await p.arrayBuffer()) } : null;
}
