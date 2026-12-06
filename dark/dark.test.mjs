// dark/dark.test.mjs — fetchBottle / openBottle / holdBottle against a real git pack made here by git, a
// server that does (or refuses) ranges and drops fetches, and an in-memory Cache API.
import { fetchBottle, openBottle, holdBottle, heldBottle, descends, CHUNK, LANDING } from "./dark.mjs";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
let fails = 0;
const ok = (c, m) => { console.log((c ? "  ok: " : "  FAIL: ") + m); if (!c) fails++; };
const hex = async (b) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", b)), (x) => x.toString(16).padStart(2, "0")).join("");

// A repo with docs/ (the site), .bottle/, and a big root file the bottle must NOT carry.
const dir = mkdtempSync(join(tmpdir(), "dark-"));
const git = (...a) => execFileSync("git", ["-C", dir, ...a], { env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
git("init", "-q");
mkdirSync(join(dir, "docs/img"), { recursive: true }); mkdirSync(join(dir, ".bottle"));
writeFileSync(join(dir, "docs/index.html"), "<h1>home</h1>");
writeFileSync(join(dir, "docs/img/a.bin"), randomBytes(CHUNK * 2 + 777));
writeFileSync(join(dir, ".bottle/accept.mjs"), "export default () => true;\n");
writeFileSync(join(dir, "huge.psd"), "not carried");
git("add", "-A"); git("commit", "-q", "-m", "one");
const first = git("rev-parse", "HEAD").toString().trim();
writeFileSync(join(dir, "docs/index.html"), "<h1>home, again</h1>");
git("commit", "-q", "-am", "two");

function bottle(partSize) {
  const commit = git("rev-parse", "HEAD").toString().trim(), tree = git("rev-parse", "HEAD^{tree}").toString().trim();
  const oids = [commit, tree];
  for (const l of git("ls-tree", "-r", "-t", commit, "--", "docs", ".bottle").toString().trim().split("\n")) oids.push(l.split(/\s+/)[2]);
  oids.push(...git("rev-list", commit + "^@").toString().trim().split("\n").filter(Boolean));
  const pack = new Uint8Array(execFileSync("git", ["-C", dir, "pack-objects", "--stdout", "-q"], { input: oids.join("\n") + "\n", maxBuffer: 1 << 28 }));
  const parts = [], served = {};
  for (let i = 0, n = 1; i < pack.length; i += partSize, n++) { const p = "/.well-known/bottle.pack." + n; parts.push({ path: p, bytes: Math.min(partSize, pack.length - i) }); served[p] = pack.subarray(i, i + partSize); }
  return { commit, tree, pack, parts, served };
}
const b = bottle(CHUNK * 2);
const shelf = { what: "test bottle/v1", commit: b.commit, tree: b.tree, site: "docs", carries: ["docs", ".bottle"], pack: { bytes: b.pack.length, sha256: await hex(b.pack), parts: b.parts } };
const FROM = "https://site.example";
function server({ ranges = true, drop = () => false, served = b.served, shelfOf = shelf } = {}) {
  const log = [];
  const fetch = async (url, init = {}) => {
    const p = url.slice(FROM.length), range = init.headers?.Range;
    log.push(p + (range ? " " + range : ""));
    if (drop(p, range)) throw new TypeError("network lost");
    if (p === "/.well-known/bottle.json") return new Response(JSON.stringify(shelfOf));
    const body = served[p];
    if (!body) return new Response("", { status: 404 });
    if (range && ranges) { const [lo, hi] = range.slice(6).split("-").map(Number); return new Response(body.slice(lo, hi + 1), { status: 206 }); }
    return new Response(body.slice());
  };
  return { fetch, log };
}
function fakeCaches() {
  const stores = new Map();
  return { stores, delete: async (n) => stores.delete(n), open: async (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const m = stores.get(name), k = (r) => typeof r === "string" ? r : r.url;
    return { put: async (r, res) => m.set(k(r), new Uint8Array(await res.arrayBuffer())),
      match: async (r) => m.has(k(r)) ? new Response(m.get(k(r))) : undefined,
      keys: async () => [...m.keys()].map((url) => ({ url })), delete: async (r) => m.delete(k(r)) };
  } };
}
const base = { subtle: crypto.subtle, from: FROM, sleep: async () => {} };

// Whole, in ranges.
const s1 = server(), c1 = fakeCaches();
const got = await fetchBottle({ ...base, fetch: s1.fetch, caches: c1 });
ok(got.pack.length === b.pack.length && s1.log.every((l) => l.endsWith(".json") || l.includes("bytes=")), "the bottle comes down in ranges, and whole");
const opened = await openBottle(got.shelf, got.pack);
ok(new TextDecoder().decode(opened.files.get("/index.html")) === "<h1>home, again</h1>" && opened.files.get("/img/a.bin").length === CHUNK * 2 + 777, "it opens to the site's files, as they were");
ok(![...opened.files.keys()].some((p) => p.includes("psd") || p.includes("accept")), "only the site folder is the site; the rest of the root is not carried");
ok(descends(opened.objects, b.commit, first), "the carried history shows the commit descends from the one before");

// Endurance: drops at a steady pace, and a cut resumes where it stopped.
let n = 0; const pauses = [];
const s2 = server({ drop: (p, r) => r && ++n % 3 === 0 }), c2 = fakeCaches();
const got2 = await fetchBottle({ ...base, fetch: s2.fetch, caches: c2, sleep: async (ms) => pauses.push(ms) });
ok(got2.pack.length === b.pack.length && pauses.length > 0 && pauses.every((ms) => ms === 2000), "a dropping network: steady 2 s waits, no backoff (" + pauses.length + "), and it lands whole");
const ctl = new AbortController(), c3 = fakeCaches(); let k = 0;
const s3 = server({ drop: () => { if (++k === 4) ctl.abort(); return false; } });
try { await fetchBottle({ ...base, fetch: s3.fetch, caches: c3, signal: ctl.signal }); } catch {}
const landed = (await (await c3.open(LANDING)).keys()).length;
const s4 = server();
await fetchBottle({ ...base, fetch: s4.fetch, caches: c3 });
const ranged = s4.log.filter((l) => l.includes("bytes=")).length;
ok(landed >= 2 && ranged === b.parts.reduce((t, p) => t + Math.ceil(p.bytes / CHUNK), 0) - landed, "a stopped download resumes: only the " + ranged + " ranges it did not have are fetched");

// No ranges (or CORS will not pass them): whole parts.
const s5 = server({ ranges: false }), got5 = await fetchBottle({ ...base, fetch: s5.fetch, caches: fakeCaches() });
ok(got5.pack.length === b.pack.length, "a server without ranges gives whole parts, and that works too");
const s6 = server({ drop: (p, r) => !!r }), got6 = await fetchBottle({ ...base, fetch: s6.fetch, caches: fakeCaches() });
ok(got6.pack.length === b.pack.length && s6.log.some((l) => l.includes("pack") && !l.includes("bytes=")), "a Range the browser will not send falls back to whole parts");

// Tampered bytes are refused, whole, and the ranges dropped.
const bent = { ...b.served, [b.parts[0].path]: b.served[b.parts[0].path].slice().fill(1, 100, 101) };
let threw = null; try { await fetchBottle({ ...base, fetch: server({ served: bent }).fetch, caches: fakeCaches() }); } catch (e) { threw = e; }
ok(threw && /sha256/.test(threw.message), "a bottle that does not match its shelf is refused");

// Held, and the leash: a bottle that does not descend from the held one is refused.
const c7 = fakeCaches();
await holdBottle({ caches: c7, from: FROM, ...got, objects: opened.objects });
ok((await heldBottle({ caches: c7, from: FROM })).shelf.commit === b.commit, "the bottle is held by commit");
git("checkout", "-q", "--orphan", "other"); git("commit", "-q", "-m", "a takeover with no past");
const evil = bottle(CHUNK * 4), evilShelf = { ...shelf, commit: evil.commit, tree: evil.tree, pack: { bytes: evil.pack.length, sha256: await hex(evil.pack), parts: evil.parts } };
const e = await fetchBottle({ ...base, fetch: server({ served: evil.served, shelfOf: evilShelf }).fetch, caches: c7 });
const eo = await openBottle(e.shelf, e.pack);
threw = null; try { await holdBottle({ caches: c7, from: FROM, ...e, objects: eo.objects }); } catch (x) { threw = x; }
ok(threw && /does not descend/.test(threw.message) && (await heldBottle({ caches: c7, from: FROM })).shelf.commit === b.commit, "a bottle with no line to the held one is refused, and the held one stays");

if (fails) { console.error(fails + " failed"); process.exit(1); } console.log("dark tests passed");
