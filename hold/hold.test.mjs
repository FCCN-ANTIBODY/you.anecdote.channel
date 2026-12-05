// hold/hold.test.mjs — hold() and held() against an in-memory site and Cache API, with real sha256.
import { hold, held, HELD, LIST } from "./hold.mjs";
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
  return { stores, open: async (name) => {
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
ok(!r2.whole && r2.bad[0] === "/index.html", "a file that doesn't match its hash is named");
ok((await held({ caches, subtle: crypto.subtle })).files.get("/index.html") && new TextDecoder().decode((await held({ caches, subtle: crypto.subtle })).files.get("/index.html").bytes) === "<p>a", "and the earlier held copy is untouched");

const r3 = await hold({ fetch: fetcher(b.served), caches, subtle: crypto.subtle });
ok(r3.whole && !caches.stores.get(HELD).has("/vault/index.html"), "holding a newer site drops files it no longer has");

caches.stores.get(HELD).set("/index.html", te.encode("<p>rot"));
let threw = null; try { await held({ caches, subtle: crypto.subtle }); } catch (e) { threw = e; }
ok(threw && /not whole/.test(threw.message), "a held file that no longer matches is refused on read");
threw = null; try { await held({ caches: fakeCaches(), subtle: crypto.subtle }); } catch (e) { threw = e; }
ok(threw && /nothing is held/.test(threw.message), "nothing held says so");

globalThis.self = { addEventListener() {}, location: { origin: "https://you.example" } };
const { candidates } = createRequire(import.meta.url)("../sw.js");
ok(JSON.stringify(candidates("/vault/")) === '["/vault/","/vault/index.html"]', "a folder falls back to its index.html");
ok(JSON.stringify(candidates("/vault/release")) === '["/vault/release","/vault/release.html","/vault/release/index.html"]', "an extensionless path tries .html");
ok(JSON.stringify(candidates("/a.mjs")) === '["/a.mjs"]', "a file is itself");

if (fails) { console.error(fails + " failed"); process.exit(1); } console.log("hold tests passed");
