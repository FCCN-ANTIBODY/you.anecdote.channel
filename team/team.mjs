// the team record: the passkeys this phone helped spawn on other devices, by QR.
export const SCHEMA = "you.team/v1", JOIN = "you.join/v1";
export const INVITE_TTL_MS = 7 * 24 * 3600 * 1000;
const RECIPIENT = /^age1[02-9ac-hj-np-z]{58}$/;
const B64U = /^[A-Za-z0-9_-]+$/;
const MONIKER = /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/;
const b64u = (u8) => btoa(String.fromCharCode(...u8)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export const empty = () => ({ schema: SCHEMA, invites: [], members: [] });

export function invite(team, now = Date.now()) {
  const code = b64u(crypto.getRandomValues(new Uint8Array(9)));
  return { team: { ...team, invites: [...team.invites, { code, at: new Date(now).toISOString() }] }, code };
}

export const joinURL = (origin, code) => `${origin}/team/join.html#i=${code}`;
export const codeFromHash = (hash) => (/[#&]i=([A-Za-z0-9_-]{12})\b/.exec(hash) || [])[1] || null;

// What the new device shows back. Short keys: it has to fit one still a camera reads at arm's length.
export function joinPayload({ code, recipient, credId, spki, alg, moniker }) {
  return JSON.stringify({ t: JOIN, i: code, r: recipient, c: credId, k: spki, a: alg, n: moniker || "" });
}

export function parseJoin(text) {
  let p; try { p = JSON.parse(text); } catch { throw new Error("not a join still"); }
  if (!p || p.t !== JOIN) throw new Error("not a join still");
  if (typeof p.i !== "string" || p.i.length !== 12 || !B64U.test(p.i)) throw new Error("the still carries no invite code");
  if (!RECIPIENT.test(p.r)) throw new Error("the still carries no age recipient");
  if (typeof p.c !== "string" || !B64U.test(p.c)) throw new Error("the still carries no credential id");
  if (p.k != null && (typeof p.k !== "string" || !B64U.test(p.k))) throw new Error("the public key is malformed");
  if (p.n && !MONIKER.test(p.n)) throw new Error("the moniker is malformed");
  return { code: p.i, recipient: p.r, credId: p.c, spki: p.k || null, alg: p.a ?? null, moniker: p.n || "" };
}

// Admit a parsed join into the record. Throws, with the reason, rather than admitting anything doubtful.
export function admit(team, join, now = Date.now()) {
  const inv = team.invites.find((x) => x.code === join.code);
  if (!inv) throw new Error("that still answers an invite this phone did not issue");
  if (inv.used) throw new Error("that invite was already used, by " + (inv.used || "someone"));
  if (now - Date.parse(inv.at) > INVITE_TTL_MS) throw new Error("that invite is more than a week old");
  if (team.members.some((m) => m.recipient === join.recipient)) throw new Error("that recipient is already on the team");
  const moniker = join.moniker || "member-" + (team.members.length + 1);
  const member = { moniker, recipient: join.recipient, credId: join.credId, spki: join.spki, alg: join.alg, invite: join.code, invitedAt: inv.at, joinedAt: new Date(now).toISOString() };
  return {
    ...team,
    invites: team.invites.map((x) => (x.code === join.code ? { ...x, used: moniker } : x)),
    members: [...team.members, member],
  };
}

export const removeMember = (team, recipient) => ({ ...team, members: team.members.filter((m) => m.recipient !== recipient) });
export const dropStale = (team, now = Date.now()) => ({ ...team, invites: team.invites.filter((x) => x.used || now - Date.parse(x.at) <= INVITE_TTL_MS) });
export const recipientLines = (team) => team.members.map((m) => `${m.moniker}  ${m.recipient}`).join("\n") + (team.members.length ? "\n" : "");

export function parseTeam(text) {
  const t = JSON.parse(text);
  if (!t || t.schema !== SCHEMA || !Array.isArray(t.members) || !Array.isArray(t.invites)) throw new Error("not a " + SCHEMA + " file");
  for (const m of t.members) if (!RECIPIENT.test(m.recipient)) throw new Error("a member has no age recipient");
  return t;
}
