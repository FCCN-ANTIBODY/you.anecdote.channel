// vault/vault.mjs — the backstage vault: named values sealed to one age recipient, opened one at a time.
//
// The vault keeps NO plaintext and NO identity. An entry is { name, note, recipient, sealed, at }, where
// `sealed` is a real age v1 file (base64) addressed to `recipient` — the public half of the identity the
// passkey derives at purpose "vault" (bottle/you-key.mjs). Adding a value needs only that public half, so
// it needs no gesture; opening one needs the identity, so it always does.
//
// Because every entry is ciphertext, the whole vault can be exported as one JSON file and kept anywhere —
// this phone's storage, the node's repository, a backup drive. Without the passkey it opens nothing.
// What it DOES leak, and says so: the names, the notes, the sizes, and when each was sealed.

import { encrypt, decrypt } from "../anecdote.channel/composer/age-seal.mjs";

export const SCHEMA = "you.vault/v1";
const te = new TextEncoder(), td = new TextDecoder();
const b64 = (u8) => { let s = ""; for (const b of u8) s += String.fromCharCode(b); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const NAME = /^[A-Za-z0-9][A-Za-z0-9 ._\-\/]{0,63}$/;
const RECIPIENT = /^age1[02-9ac-hj-np-z]{58}$/;

export function empty(recipient) {
  if (!RECIPIENT.test(recipient)) throw new Error("vault: not an age recipient");
  return { schema: SCHEMA, recipient, entries: [] };
}

// Seal a value and put it under `name`, replacing any entry of that name. Returns a NEW vault.
export async function put(vault, name, value, note = "") {
  if (!NAME.test(name)) throw new Error("vault: a name is 1–64 of letters, digits, space . _ - /, starting with a letter or digit");
  if (typeof value !== "string" || !value.length) throw new Error("vault: nothing to seal");
  const sealed = await encrypt([vault.recipient], te.encode(value));
  const entry = { name, note: String(note || ""), recipient: vault.recipient, sealed: b64(sealed), bytes: te.encode(value).length, at: new Date().toISOString() };
  return { ...vault, entries: [...vault.entries.filter((e) => e.name !== name), entry].sort((a, b) => a.name.localeCompare(b.name)) };
}

// RENAME: a name is a label beside the seal, never inside it (the age file holds only the value), so
// renaming needs no gesture and changes no ciphertext. Refuses a name already taken.
export function rename(vault, from, to) {
  if (!NAME.test(to)) throw new Error("vault: a name is 1–64 of letters, digits, space . _ - /, starting with a letter or digit");
  if (from === to) return vault;
  if (!vault.entries.some((e) => e.name === from)) throw new Error("vault: no entry called " + from);
  if (vault.entries.some((e) => e.name === to)) throw new Error("vault: " + to + " is already an entry");
  return { ...vault, entries: vault.entries.map((e) => (e.name === from ? { ...e, name: to } : e)).sort((a, b) => a.name.localeCompare(b.name)) };
}

export function remove(vault, name) {
  return { ...vault, entries: vault.entries.filter((e) => e.name !== name) };
}

// Open ONE entry with the identity. The caller holds the result as briefly as it can.
export async function open(identity, entry) {
  return td.decode(await decrypt(identity, unb64(entry.sealed)));
}

// Read an exported vault back, refusing anything that is not one, or that is sealed to someone else.
export function parse(text, expectRecipient) {
  const v = JSON.parse(text);
  if (!v || v.schema !== SCHEMA || !Array.isArray(v.entries)) throw new Error("vault: not a " + SCHEMA + " file");
  if (!RECIPIENT.test(v.recipient)) throw new Error("vault: the file names no age recipient");
  if (expectRecipient && v.recipient !== expectRecipient) throw new Error("vault: this file is sealed to a different passkey (" + v.recipient.slice(0, 14) + "…)");
  for (const e of v.entries) {
    if (!NAME.test(e.name) || typeof e.sealed !== "string") throw new Error("vault: a malformed entry");
    if (e.recipient !== v.recipient) throw new Error("vault: entry " + e.name + " is sealed to a different recipient than the file says");
  }
  return v;
}

// Merge an imported vault into this one. Same name → the newer seal wins; nothing is silently dropped.
export function merge(vault, other) {
  if (other.recipient !== vault.recipient) throw new Error("vault: cannot merge vaults sealed to different recipients");
  const by = new Map(vault.entries.map((e) => [e.name, e]));
  for (const e of other.entries) { const mine = by.get(e.name); if (!mine || e.at > mine.at) by.set(e.name, e); }
  return { ...vault, entries: [...by.values()].sort((a, b) => a.name.localeCompare(b.name)) };
}

export const serialize = (vault) => JSON.stringify(vault, null, 2) + "\n";

// REVEAL: open a few picked entries as NAME -> value, for a page the person is standing on (the frame's
// "release" op hands this to an embedding page on this domain, right after the gesture). `picks` is
// [[NAME, entryName], ...]. NAME is an environment-variable name; a value may not hold a newline, so it
// can always be written out as one NAME=value line without forging extra variables.
const VAR = /^[A-Z][A-Z0-9_]{0,63}$/;
export const isVarName = (s) => typeof s === "string" && VAR.test(s);
export async function reveal(identity, vault, picks) {
  if (!picks.length) throw new Error("vault: nothing picked to release");
  const out = {};
  for (const [name, entryName] of picks) {
    if (!VAR.test(name)) throw new Error("vault: " + name + " is not a variable name (A–Z, 0–9, _)");
    const entry = vault.entries.find((e) => e.name === entryName);
    if (!entry) throw new Error("vault: no entry called " + entryName);
    const value = await open(identity, entry);
    if (/[\r\n]/.test(value)) throw new Error("vault: " + entryName + " holds a newline and cannot be released as a line");
    out[name] = value;
  }
  return out;
}

// RELEASE: hand a few values to a one-time key that is not yours, without them ever resting in the
// clear anywhere. The other side mints an age keypair that lives only as long as it does and shows its
// recipient; this reveals each pick and seals all of them, as `NAME=value` lines, to that recipient
// alone. Returns the age file as base64.
export async function release(identity, vault, picks, to) {
  if (!RECIPIENT.test(to)) throw new Error("vault: release needs an age recipient (age1…)");
  if (to === vault.recipient) throw new Error("vault: that is this vault's own recipient, not a one-time key");
  const values = await reveal(identity, vault, picks);
  const lines = Object.entries(values).map(([k, v]) => k + "=" + v);
  return b64(await encrypt([to], te.encode(lines.join("\n") + "\n")));
}

// Which entry most likely answers NAME: CLOUDFLARE_PAGES_TOKEN finds "discoverywritten.com pages token".
export function guess(vault, name) {
  const flat = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const want = flat(name).replace("cloudflare", "");
  return (vault.entries.find((e) => flat(e.name).includes(want)) || vault.entries[0] || {}).name || null;
}

// TO A SHORTCUT: revealed values as a shortcuts:// link that runs the person's named Shortcut on this
// phone with them as its text input, one JSON object. iOS hands it to the Shortcuts app; nothing goes
// over the network and nothing touches the clipboard. Only a Shortcut the person made can answer it.
export function shortcutLink(name, values) {
  if (typeof name !== "string" || !name.trim() || name.length > 64 || /[\u0000-\u001f]/.test(name))
    throw new Error("vault: a Shortcut name is 1–64 printable characters");
  const names = Object.keys(values || {});
  if (!names.length || !names.every(isVarName)) throw new Error("vault: nothing to hand to the Shortcut");
  return "shortcuts://run-shortcut?name=" + encodeURIComponent(name) + "&input=text&text=" + encodeURIComponent(JSON.stringify(values));
}
