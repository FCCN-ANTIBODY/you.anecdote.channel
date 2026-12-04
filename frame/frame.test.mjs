// node frame/frame.test.mjs — who may embed, what purpose each parent gets, which requests are well formed.
import { parseEmbedders, isAllowed, purposeFor, checkRequest, PROTOCOL } from "./frame.mjs";
let fails = 0; const ok = (c, m) => { if (!c) { console.error("FAIL: " + m); fails++; } else console.log("  ok: " + m); };

const yml = `version: 1
url: "https://you.discoverywritten.com"
embedders:                       # parent origins that may iframe /frame/
  - https://discoverywritten.com
  - "https://stagecraft.discoverywritten.com"
  - http://evil.example          # not https: ignored
  - https://discoverywritten.com/order   # a path collapses to its origin (duplicate, dropped)

branch: you
`;
const list = parseEmbedders(yml);
ok(list.length === 2 && list[0] === "https://discoverywritten.com" && list[1] === "https://stagecraft.discoverywritten.com", "embedders read: https only, origins only, no duplicates");
ok(parseEmbedders("url: x\nbranch: you\n").length === 0, "no embedders block means nobody");
ok(isAllowed("https://discoverywritten.com", list) && !isAllowed("https://discoverywritten.com.evil.example", list), "allowlist is exact");
ok(purposeFor("https://discoverywritten.com") === "frame:discoverywritten.com", "each parent gets its own purpose");
ok(purposeFor("https://discoverywritten.com") !== purposeFor("https://stagecraft.discoverywritten.com"), "two parents never share an identity");

const base = { protocol: PROTOCOL, id: "r1" };
ok(checkRequest({ ...base, op: "hello" }) === null, "hello is well formed");
ok(checkRequest({ ...base, op: "gesture", challenge: "A".repeat(43) }) === null, "gesture with a 32-byte challenge is well formed");
ok(checkRequest({ ...base, op: "gesture" }) !== null, "gesture without a challenge is refused");
ok(checkRequest({ ...base, op: "derive" }) !== null, "an op that is not offered is refused");
ok(checkRequest({ ...base, protocol: "other", op: "hello" }) !== null, "another protocol is refused");
ok(checkRequest({ ...base, op: "open", sealed: "" }) !== null, "open without a file is refused");

if (fails) { console.error(`${fails} failed`); process.exit(1); } console.log("frame tests passed");
