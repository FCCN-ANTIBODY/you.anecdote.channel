// sw.js — THE YOU SITE'S OFFLINE FLOOR. Network first; when the network is gone, what this phone HOLDS.
//
// Holding is the person's act, on /hold/: the page fetches the node's file list, checks every file's
// sha256, and only then writes the set into the "you-held" cache (hold/hold.mjs). This worker never
// writes; it only reads that cache when a fetch fails. So it can never hold a partial or unchecked
// site, and it never blanks a page the network would have shown. Modelled on anecdote.channel's sw.js
// (held floor, no skipWaiting: a new worker waits for every tab to close, as firmware should).
//
// A classic worker, not a module: Safari's support for module service workers is the newer thing.

const HELD = "you-held";

self.addEventListener("activate", (ev) => ev.waitUntil(self.clients.claim()));

// Pages serves /vault/ from /vault/index.html and /vault/release from release.html; the held cache is
// keyed by the files themselves, so a missed fetch tries the names Pages would have.
function candidates(path) {
  const out = [path];
  if (path.endsWith("/")) out.push(path + "index.html");
  else if (!/\.[a-z0-9]+$/i.test(path.split("/").pop())) out.push(path + ".html", path + "/index.html");
  return out;
}

async function fromHeld(req) {
  const cache = await caches.open(HELD);
  for (const p of candidates(new URL(req.url).pathname)) {
    const hit = await cache.match(p);
    if (hit) return hit;
  }
  return null;
}

self.addEventListener("fetch", (ev) => {
  const req = ev.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;
  ev.respondWith(fetch(req).catch(async (e) => (await fromHeld(req)) || Promise.reject(e)));
});

if (typeof module === "object") module.exports = { candidates };
