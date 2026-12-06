// hold/hold.test.mjs — hold() and held() against an in-memory site and Cache API, with real sha256.
import { hold as holdNow, held, holding, HELD, HOLDING, LIST } from "./hold.mjs";
const hold = (o) => holdNow({ sleep: async () => {}, ...o });
import { createRequire } from "node:module";
let fails = 0;
const ok = (c, m) => { console.log((c ? "  ok: " : "  FAIL: ") + m); if (!c) fails++; };
const te = new TextEncoder();
const hex = async (b) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", b)), (x) => x.toString(16).padStart(2, "0")).join("");

async function site(files, extras = { _headers: "/*\n  X: y\n" }) {
  const list = { version: 1, stamp: "/.well-known/trade-node.json", files: {}, extras };
  for (const [p, s] of Object.entries(files)) list.files[p] = { sha256: await hex(te.encode(s)), bytes: s.length, type: "text/html" };
  return { list, served: { ...files, [LIST]: JSON.stringify(list) } };
}
const fetcher = (served) => async (p) => p in served ? new Response(served[p]) : new Response("", { status: 404 });
function fakeCaches() {
  const stores = new Map();
  return { stores, delete: async (name) => stores.delete(name), open: async (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const m = stores.get(name), key = (r) => new URL(typeof r === "string" ? r : r.url, "https://you.example").pathname;
    return { put: async (r, res) => m.set(key(r), new Uint8Array(await res.arrayBuffer())),
      match: async (r) => m.has(key(r)) ? new Response(m.get(key(r))) : undefined,
      keys: async () => [...m.keys()].map((p) => ({ url: "https://you.example" + p })),
      delete: async (r) => m.delete(key(r)) };
  } };
}

const stamp = JSON.stringify({ commit: "c1", node: "n1" });
const a = await site({ "/index.html": "<p>a", "/vault/index.html": "<p>v", "/.well-known/trade-node.json": stamp });
const caches = fakeCaches();
const r = await hold({ fetch: fetcher(a.served), caches, subtle: crypto.subtle });
ok(r.whole && r.count === 3 && r.stamp.commit === "c1", "a whole site is held");
const h = await held({ caches, subtle: crypto.subtle });
ok(h.files.size === 3 && new TextDecoder().decode(h.files.get("/vault/index.html").bytes) === "<p>v" && h.extras._headers.includes("X: y"), "held reads back files and extras");

const b = await site({ "/index.html": "<p>b", "/.well-known/trade-node.json": stamp });
const bent = { ...b.served, "/index.html": "<p>tampered" };
const r2 = await hold({ fetch: fetcher(bent), caches, subtle: crypto.subtle });
ok(!r2.whole && r2.bad[0].path === "/index.html" && r2.bad[0].bytes === 11 && r2.bad[0].wantBytes === 4, "a file that keeps arriving wrong is named, with what came instead");
ok((await held({ caches, subtle: crypto.subtle })).files.get("/index.html") && new TextDecoder().decode((await held({ caches, subtle: crypto.subtle })).files.get("/index.html").bytes) === "<p>a", "and the earlier held copy is untouched");

const r3 = await hold({ fetch: fetcher(b.served), caches, subtle: crypto.subtle });
ok(r3.whole && !caches.stores.get(HELD).has("/vault/index.html"), "holding a newer site drops files it no longer has");

caches.stores.get(HELD).set("/index.html", te.encode("<p>rot"));
let threw = null; try { await held({ caches, subtle: crypto.subtle }); } catch (e) { threw = e; }
ok(threw && /not whole/.test(threw.message), "a held file that no longer matches is refused on read");
threw = null; try { await held({ caches: fakeCaches(), subtle: crypto.subtle }); } catch (e) { threw = e; }
ok(threw && /nothing is held/.test(threw.message), "nothing held says so");

// ENDURE: a network that keeps dropping files is tried again at a steady pace until they land.
const many = {}; for (let i = 0; i < 12; i++) many["/p" + i + ".html"] = "<p>" + i; many["/.well-known/trade-node.json"] = JSON.stringify({ commit: "c2", node: "n2" });
const m = await site(many);
const asked = [], pauses = [], seen = [];
let drops = 0;
const flaky = async (p, o) => { asked.push(p); if (/p[5-9]|p1[01]/.test(p) && drops++ < 30) throw new TypeError("network lost"); return fetcher(m.served)(p, o); };
const c2 = fakeCaches();
const r4 = await holdNow({ fetch: flaky, caches: c2, subtle: crypto.subtle, sleep: async (ms) => pauses.push(ms), progress: (x) => seen.push(x) });
ok(r4.whole && r4.stamp.commit === "c2", "a dropping network still ends whole");
ok(pauses.length >= 4 && pauses.every((ms) => ms === 2000), "every wait is the same 2 s: no backoff (" + pauses.length + " waits)");
ok(seen.some((x) => x.waiting) && seen.at(-1).kept === 13, "progress says when it is waiting, and ends at 13 of 13");
ok(!c2.stores.has(HOLDING) && (await holding({ caches: c2 })) === null, "a finished hold clears what it was keeping");

// RESUME: a hold stopped part way keeps what landed, and the next one fetches only the rest.
const ctlR = new AbortController(), cR = fakeCaches();
let n = 0;
try { await hold({ fetch: async (p, o) => { if (p !== LIST && ++n === 7) ctlR.abort(); return fetcher(m.served)(p, o); }, caches: cR, subtle: crypto.subtle, signal: ctlR.signal, parallel: 1 }); } catch {}
const hp = await holding({ caches: cR });
ok(hp && hp.kept === 6 && hp.total === 13, "a stopped hold reports what it kept for the next visit");
asked.length = 0;
const r5 = await hold({ fetch: async (p, o) => { asked.push(p); return fetcher(m.served)(p, o); }, caches: cR, subtle: crypto.subtle });
ok(r5.whole && asked.filter((p) => p !== LIST).length === 7, "the next hold fetches only the 7 it did not have");

// TRUNCATED: a body cut short once (bad wifi) is just fetched again.
let cut = 0;
const r8 = await hold({ fetch: async (p, o) => p === "/p1.html" && cut++ === 0 ? new Response("<p") : fetcher(m.served)(p, o), caches: fakeCaches(), subtle: crypto.subtle });
ok(r8.whole && cut === 2, "a body cut short is fetched again and lands");

// REDEPLOYED: a file that arrives wrong because the site changed mid-hold: re-read the list, hold the new site.
const m3 = await site({ ...many, "/p0.html": "<p>redeployed" });
let listReads = 0;
const r9 = await hold({ fetch: async (p, o) => { if (p === LIST && listReads++ === 0) return new Response(m.served[LIST]); return fetcher(m3.served)(p, o); }, caches: fakeCaches(), subtle: crypto.subtle });
ok(r9.whole && listReads === 3, "a site redeployed mid-hold is noticed and the new one is held");

// UPDATE: holding a newer site fetches only the files that changed.
const m2 = await site({ ...many, "/p3.html": "<p>new" });
asked.length = 0;
const r6 = await hold({ fetch: async (p, o) => { asked.push(p); return fetcher(m2.served)(p, o); }, caches: c2, subtle: crypto.subtle });
ok(r6.whole && asked.length === 2 && asked.includes("/p3.html"), "a newer site fetches only what changed");

// HANG: a fetch that never settles (iOS freezes a backgrounded tab) times out and is tried again.
let hung = 0;
const hangs = async (p, o) => { if (p === "/p2.html" && hung++ === 0) return new Promise((_, no) => o.signal.addEventListener("abort", () => no(new Error("aborted")))); return fetcher(m.served)(p, o); };
const r7 = await hold({ fetch: hangs, caches: fakeCaches(), subtle: crypto.subtle, timeout: 50 });
ok(r7.whole && hung === 2, "a hung fetch times out and is tried again");

// STOP: aborting a pass throws AbortError and keeps what landed.
const ctl = new AbortController(), c3 = fakeCaches();
let threwStop = null;
try { await hold({ fetch: async (p, o) => { if (p === "/p4.html") ctl.abort(); return fetcher(m.served)(p, o); }, caches: c3, subtle: crypto.subtle, signal: ctl.signal, parallel: 1 }); } catch (e) { threwStop = e; }
ok(threwStop?.name === "AbortError" && (await holding({ caches: c3 })).kept >= 4, "a stopped pass keeps what it had");

globalThis.self = { addEventListener() {}, location: { origin: "https://you.example" } };
const { candidates } = createRequire(import.meta.url)("../sw.js");
ok(JSON.stringify(candidates("/vault/")) === '["/vault/","/vault/index.html"]', "a folder falls back to its index.html");
ok(JSON.stringify(candidates("/vault/release")) === '["/vault/release","/vault/release.html","/vault/release/index.html"]', "an extensionless path tries .html");
ok(JSON.stringify(candidates("/a.mjs")) === '["/a.mjs"]', "a file is itself");
const { NOTE } = createRequire(import.meta.url)("../sw.js");
ok(/the held copy \(8d69067\)/.test(NOTE("8d69067")), "a page served from the held copy says so, with its version");

if (fails) { console.error(fails + " failed"); process.exit(1); } console.log("hold tests passed");
