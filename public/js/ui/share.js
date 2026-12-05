// "Als Bild teilen" in Rückblick: draws a portrait image (1080 × 1350)
// with highlight cover and cover grid. The covers come from /api/cover, i.e.
// from the same server – that is why the canvas may export them as PNG.
//   await shareRecap(data)  → "shared", "downloaded" or "cancelled"  (data: see pages/recap.js)

import { t } from "../i18n.js";

const W = 1080, H = 1350, PAD = 80;
const C = { bg: "#ffffff", text: "#111318", muted: "#7a7d87", line: "#ebedf1",
            blue: "#213088", ph: "#eef1f6", badge: "rgba(17,19,24,.72)" };
const FONT = '"Inter", -apple-system, "Helvetica Neue", Arial, sans-serif';

function loadImage(url) {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => resolve(img.naturalWidth > 1 ? img : null);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// Wrap text to at most `lines` lines, otherwise shorten with …
function wrap(ctx, text, x, y, maxWidth, lineHeight, lines) {
  const words = String(text).split(/\s+/);
  let line = "", row = 0;
  for (let i = 0; i < words.length; i++) {
    const test = line ? line + " " + words[i] : words[i];
    if (ctx.measureText(test).width > maxWidth && line) {
      if (row === lines - 1) {
        while (ctx.measureText(line + " …").width > maxWidth && line.length) line = line.slice(0, -1);
        ctx.fillText(line + " …", x, y + row * lineHeight);
        return row + 1;
      }
      ctx.fillText(line, x, y + row * lineHeight);
      line = words[i]; row++;
    } else {
      line = test;
    }
  }
  if (line) ctx.fillText(line, x, y + row * lineHeight);
  return row + 1;
}

function drawCover(ctx, img, title, x, y, w, h) {
  ctx.save();
  roundRect(ctx, x, y, w, h, Math.max(4, w * 0.04));
  ctx.clip();
  if (img) {
    // like object-fit: cover
    const s = Math.max(w / img.naturalWidth, h / img.naturalHeight);
    const iw = img.naturalWidth * s, ih = img.naturalHeight * s;
    ctx.drawImage(img, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih);
  } else {
    ctx.fillStyle = C.ph;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = C.muted;
    const size = Math.max(11, Math.round(w / 8));
    ctx.font = `${size}px Georgia, serif`;
    wrap(ctx, title, x + w * 0.1, y + size * 1.6, w * 0.8, size * 1.25, 4);
  }
  ctx.restore();
}

function drawBadge(ctx, text, right, bottom, size) {
  if (!text) return;
  ctx.font = `600 ${size}px ${FONT}`;
  const w = ctx.measureText(text).width + size * 0.9, h = size * 1.55;
  ctx.fillStyle = C.badge;
  roundRect(ctx, right - w, bottom - h, w, h, h / 2.6);
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.fillText(text, right - w + size * 0.45, bottom - h * 0.3);
}

async function draw(data) {
  const canvas = document.createElement("canvas");
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, H);
  ctx.textBaseline = "alphabetic";

  // Kopf
  let y = PAD + 24;
  ctx.fillStyle = C.blue;
  ctx.font = `600 26px ${FONT}`;
  ctx.fillText(data.eyebrow.toUpperCase(), PAD, y);
  y += 78;
  ctx.fillStyle = C.text;
  ctx.font = `700 68px ${FONT}`;
  ctx.fillText(data.title, PAD, y);
  y += 50;
  ctx.fillStyle = C.muted;
  ctx.font = `32px ${FONT}`;
  ctx.fillText(data.subtitle, PAD, y);
  y += 50;

  // Highlight links, Kennzahlen rechts
  const hlW = 260, hlH = 390;
  if (data.highlight) {
    const img = await loadImage(data.highlight.url);
    drawCover(ctx, img, data.highlight.title, PAD, y, hlW, hlH);
    const tx = PAD + hlW + 48, tw = W - tx - PAD;
    ctx.fillStyle = C.muted;
    ctx.font = `28px ${FONT}`;
    ctx.fillText(data.highlight.label, tx, y + 40);
    ctx.fillStyle = C.text;
    ctx.font = `700 44px ${FONT}`;
    const rows = wrap(ctx, data.highlight.title, tx, y + 98, tw, 52, 2);
    ctx.fillStyle = C.muted;
    ctx.font = `30px ${FONT}`;
    wrap(ctx, data.highlight.author, tx, y + 98 + rows * 52, tw, 38, 1);
    ctx.fillStyle = C.blue;
    ctx.font = `600 32px ${FONT}`;
    ctx.fillText(data.highlight.rating, tx, y + 98 + rows * 52 + 50);

    // Kennzahlen darunter, nebeneinander
    const ny = y + hlH - 70, cw = tw / data.numbers.length;
    ctx.strokeStyle = C.line; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(tx, ny - 56); ctx.lineTo(W - PAD, ny - 56); ctx.stroke();
    data.numbers.forEach(([value, label], i) => {
      ctx.fillStyle = C.text;
      ctx.font = `700 46px ${FONT}`;
      ctx.fillText(value, tx + i * cw, ny + 8);
      ctx.fillStyle = C.muted;
      ctx.font = `24px ${FONT}`;
      ctx.fillText(label, tx + i * cw, ny + 46);
    });
    y += hlH + 50;
  }

  // Cover grid: as many columns as needed for everything to fit (at most 48 covers)
  const covers = data.covers.slice(0, 48);
  const bottom = H - PAD - 30;
  const avail = bottom - y, gap = 14;
  let cols = 6;
  while (cols < 12) {
    const cw = (W - 2 * PAD - gap * (cols - 1)) / cols;
    const rows = Math.ceil(covers.length / cols);
    if (rows * (cw * 1.5 + gap) - gap <= avail) break;
    cols++;
  }
  const cw = (W - 2 * PAD - gap * (cols - 1)) / cols, ch = cw * 1.5;
  const images = await Promise.all(covers.map(c => loadImage(c.url)));
  covers.forEach((c, i) => {
    const x = PAD + (i % cols) * (cw + gap), cy = y + Math.floor(i / cols) * (ch + gap);
    if (cy + ch > bottom) return;
    drawCover(ctx, images[i], c.title, x, cy, cw, ch);
    drawBadge(ctx, c.rating, x + cw - 6, cy + ch - 6, Math.max(12, Math.round(cw / 7)));
  });

  // footer
  ctx.fillStyle = C.blue;
  ctx.beginPath(); ctx.arc(PAD + 9, H - PAD + 8, 9, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = C.muted;
  ctx.font = `24px ${FONT}`;
  const more = data.covers.length > covers.length ? t(` · und ${data.covers.length - covers.length} weitere`) : "";
  ctx.fillText("Captra" + more, PAD + 30, H - PAD + 16);

  return new Promise(resolve => canvas.toBlob(resolve, "image/png"));
}

export async function shareRecap(data) {
  const blob = await draw(data);
  const file = new File([blob], data.file, { type: "image/png" });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: data.title });
      return "shared";
    } catch (e) {
      if (e && e.name === "AbortError") return "cancelled";
    }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = data.file;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  return "downloaded";
}
