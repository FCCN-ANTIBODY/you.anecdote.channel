// team/still.mjs — draw one QR still on a canvas, and read stills off the camera. Both use the apex's own
// QR code (composer), the same as bottles/catch.html, so nothing here depends on a third party.
import { encodeQR } from "../anecdote.channel/composer/qr-encode.mjs";
import { decodeImage } from "../anecdote.channel/composer/qr-decode.mjs";

export function drawStill(canvas, text, { ecLevel = "M", module = 6, quiet = 4 } = {}) {
  const q = encodeQR(text, { ecLevel }), px = (q.size + 2 * quiet) * module;
  canvas.width = canvas.height = px;
  const g = canvas.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, px, px); g.fillStyle = "#000";
  for (let y = 0; y < q.size; y++) for (let x = 0; x < q.size; x++) if (q.modules[y][x]) g.fillRect((x + quiet) * module, (y + quiet) * module, module, module);
  canvas.hidden = false;
}

// Start the rear camera into `video`, decode every ~220 ms, call onText(text) for each read. Returns stop().
export async function scan(video, onText) {
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 } }, audio: false });
  video.srcObject = stream; video.hidden = false; await video.play();
  const c = document.createElement("canvas"); let live = true, last = 0;
  const tick = (t) => {
    if (!live) return;
    if (t - last > 220 && video.videoWidth) {
      last = t;
      const w = Math.min(640, video.videoWidth), h = Math.round(video.videoHeight * (w / video.videoWidth));
      c.width = w; c.height = h; const g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(video, 0, 0, w, h);
      try { const r = decodeImage(g.getImageData(0, 0, w, h)); if (r && r.text) onText(r.text.trim()); } catch {}
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  return () => { live = false; stream.getTracks().forEach((t) => t.stop()); video.hidden = true; };
}
