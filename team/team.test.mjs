// node team/team.test.mjs — invite, join, admit, refuse: the team record without a camera.
import { mintAgeIdentity } from "../anecdote.channel/composer/age-mint.mjs";
import { empty, invite, joinURL, codeFromHash, joinPayload, parseJoin, admit, removeMember, dropStale, recipientLines, parseTeam, INVITE_TTL_MS } from "./team.mjs";
let fails = 0; const ok = (c, m) => { if (!c) { console.error("FAIL: " + m); fails++; } else console.log("  ok: " + m); };
const throws = (f, re) => { try { f(); return false; } catch (e) { return re ? re.test(e.message) : true; } };

let t = empty();
let r = invite(t); t = r.team; const code = r.code;
const url = joinURL("https://you.discoverywritten.com", code);
ok(codeFromHash(new URL(url).hash) === code, "the join link carries the code: " + url.replace(code, "<code>"));

const dana = await mintAgeIdentity();
const still = joinPayload({ code, recipient: dana.recipient, credId: "AbCd-_12", spki: "MFkw", alg: -7, moniker: "dana" });
ok(still.length < 320, `the return still is ${still.length} characters, one QR`);
const join = parseJoin(still);
t = admit(t, join);
ok(t.members.length === 1 && t.members[0].moniker === "dana" && t.invites[0].used === "dana", "a matching still admits one member and spends the invite");
ok(throws(() => admit(t, join), /already used/), "the same invite cannot admit twice");

const stray = parseJoin(joinPayload({ code: "AAAAAAAAAAAA", recipient: (await mintAgeIdentity()).recipient, credId: "x" }));
ok(throws(() => admit(t, stray), /did not issue/), "a still for someone else's invite is refused");

r = invite(t, Date.now() - INVITE_TTL_MS - 1000); t = r.team;
const late = parseJoin(joinPayload({ code: r.code, recipient: (await mintAgeIdentity()).recipient, credId: "y" }));
ok(throws(() => admit(t, late), /week old/), "a stale invite is refused");
ok(dropStale(t).invites.length === 1, "stale unused invites can be swept");

r = invite(t); t = r.team;
ok(throws(() => admit(t, parseJoin(joinPayload({ code: r.code, recipient: dana.recipient, credId: "z" }))), /already on the team/), "one recipient joins once");

ok(throws(() => parseJoin('{"t":"you.join/v1","i":"short","r":"age1x","c":"q"}')), "a malformed still is refused");
ok(recipientLines(t) === `dana  ${dana.recipient}\n`, "recipients.txt lines come out as the arrangement wants them");
ok(parseTeam(JSON.stringify(t)).members.length === 1, "the record round-trips");
ok(removeMember(t, dana.recipient).members.length === 0, "a member can be removed");

if (fails) { console.error(`${fails} failed`); process.exit(1); } console.log("team tests passed");
