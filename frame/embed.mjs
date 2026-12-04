// frame/embed.mjs — THE PARENT'S HALF. Copy this file into the page that wants the gesture; it is not
// served cross-origin for import (the node sends no CORS headers), and a parent should pin what it runs.
//
//   import { embedYou } from "./embed.mjs";
//   const you = await embedYou(document.querySelector("#you-slot"), "https://you.discoverywritten.com");
//   const { recipient, assertion } = await you.gesture({ reason: "approve this order" });
//   const { plaintext } = await you.open(sealedAgeFileBase64);      // sealed earlier to `recipient`
//
// The frame shows its own button; the person taps it there. Every call resolves with the frame's answer
// or rejects with its error ("cancelled", "superseded…", "gesture failed…"). The parent's origin must be
// listed under `embedders:` in the node's you.yml or the frame never answers.
const PROTOCOL = "you.frame/v1";

export function embedYou(slot, youOrigin, { height = 120 } = {}) {
  const origin = new URL(youOrigin).origin;
  const iframe = document.createElement("iframe");
  iframe.src = origin + "/frame/";
  iframe.allow = "publickey-credentials-get " + origin;
  iframe.title = "passkey";
  iframe.style.cssText = `border:0;width:100%;height:${height}px;color-scheme:normal`;
  const waiting = new Map(); let n = 0;
  let ready;
  const isReady = new Promise((r) => (ready = r));
  window.addEventListener("message", (ev) => {
    if (ev.origin !== origin || ev.source !== iframe.contentWindow || !ev.data || ev.data.protocol !== PROTOCOL) return;
    const m = ev.data;
    if (m.op === "ready") return ready();
    if (m.op === "size") { iframe.style.height = Math.max(48, Math.min(400, m.height | 0)) + "px"; return; }
    const w = waiting.get(m.id); if (!w) return; waiting.delete(m.id);
    m.ok ? w.resolve(m) : w.reject(new Error(m.error || "refused"));
  });
  const ask = (op, args = {}) => isReady.then(() => new Promise((resolve, reject) => {
    const id = "r" + ++n + "-" + Date.now().toString(36);
    waiting.set(id, { resolve, reject });
    iframe.contentWindow.postMessage({ protocol: PROTOCOL, id, op, ...args }, origin);
  }));
  const b64u = (u8) => btoa(String.fromCharCode(...u8)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  slot.appendChild(iframe);
  return isReady.then(() => ({
    iframe,
    hello: () => ask("hello"),
    // A fresh random challenge unless the caller brings one (a server that will verify should).
    gesture: ({ challenge, reason } = {}) => ask("gesture", { challenge: challenge || b64u(crypto.getRandomValues(new Uint8Array(32))), reason }),
    open: (sealed, { reason } = {}) => ask("open", { sealed, reason }),
  }));
}
