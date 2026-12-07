// Crop the profile picture: choose a photo, move and zoom it in the round frame, apply.
//
//   const photo = await cropPhoto(file)   // "data:image/jpeg;base64,…" or null (cancelled)
//
// Move: drag with mouse or finger. Zoom: slider, mouse wheel or two fingers.
// The result is a 160 × 160 pixel square as JPEG, a few kilobytes, so it fits into the
// sync between devices. It only becomes round in the display (CSS).

import { el } from "./dom.js";

const OUTPUT = 160;     // pixels of the finished image
const VIEW = 260;       // pixels of the frame in the window
const MAX_ZOOM = 4;

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Das Bild konnte nicht gelesen werden.")); };
    img.src = url;
  });
}

export async function cropPhoto(file) {
  const img = await loadImage(file);
  const dialog = el("crop-dialog");
  const canvas = el("crop-canvas");
  const zoomInput = el("crop-zoom");
  const ratio = window.devicePixelRatio || 1;
  canvas.width = canvas.height = VIEW * ratio;
  canvas.style.width = canvas.style.height = `${VIEW}px`;
  const ctx = canvas.getContext("2d");

  // Zoom 1 = the image just fills the frame (shorter side = frame)
  const base = VIEW / Math.min(img.naturalWidth, img.naturalHeight);
  const view = { zoom: 1, x: 0, y: 0 };   // x/y: shift of the image centre in frame pixels

  const scale = () => base * view.zoom;
  function clamp() {
    const maxX = Math.max(0, (img.naturalWidth * scale() - VIEW) / 2);
    const maxY = Math.max(0, (img.naturalHeight * scale() - VIEW) / 2);
    view.x = Math.min(maxX, Math.max(-maxX, view.x));
    view.y = Math.min(maxY, Math.max(-maxY, view.y));
  }

  function paint(target, size) {
    const c = target.getContext("2d");
    const f = size / VIEW;
    const w = img.naturalWidth * scale() * f;
    const h = img.naturalHeight * scale() * f;
    c.fillStyle = "#fff";
    c.fillRect(0, 0, size, size);
    c.drawImage(img, (size - w) / 2 + view.x * f, (size - h) / 2 + view.y * f, w, h);
  }

  function draw() {
    clamp();
    paint(canvas, VIEW * ratio);
    // darkened edge outside the circle
    ctx.save();
    ctx.fillStyle = "rgba(0,0,0,.45)";
    ctx.beginPath();
    ctx.rect(0, 0, canvas.width, canvas.height);
    ctx.arc(canvas.width / 2, canvas.height / 2, canvas.width / 2 - 2 * ratio, 0, Math.PI * 2, true);
    ctx.fill("evenodd");
    ctx.restore();
  }

  function setZoom(zoom) {
    view.zoom = Math.min(MAX_ZOOM, Math.max(1, zoom));
    zoomInput.value = String(view.zoom);
    draw();
  }

  // Drag (one finger or mouse) and zoom with two fingers
  const pointers = new Map();
  let pinch = null;
  const onDown = (e) => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { distance: Math.hypot(a.x - b.x, a.y - b.y), zoom: view.zoom };
    }
  };
  const onMove = (e) => {
    const last = pointers.get(e.pointerId);
    if (!last) return;
    const now = { x: e.clientX, y: e.clientY };
    pointers.set(e.pointerId, now);
    if (pointers.size === 2 && pinch) {
      const [a, b] = [...pointers.values()];
      setZoom(pinch.zoom * (Math.hypot(a.x - b.x, a.y - b.y) / pinch.distance));
      return;
    }
    view.x += now.x - last.x;
    view.y += now.y - last.y;
    draw();
  };
  const onUp = (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
  };
  const onWheel = (e) => {
    e.preventDefault();
    setZoom(view.zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08));
  };
  const onZoom = () => setZoom(Number(zoomInput.value));

  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerup", onUp);
  canvas.addEventListener("pointercancel", onUp);
  canvas.addEventListener("wheel", onWheel, { passive: false });
  zoomInput.addEventListener("input", onZoom);
  zoomInput.min = "1";
  zoomInput.max = String(MAX_ZOOM);
  zoomInput.step = "0.01";
  setZoom(1);
  dialog.showModal();

  const answer = await new Promise((resolve) => {
    const finish = (value) => {
      el("crop-ok").onclick = el("crop-cancel").onclick = dialog.oncancel = dialog.onclick = null;
      resolve(value);
    };
    el("crop-ok").onclick = () => finish(true);
    el("crop-cancel").onclick = () => finish(false);
    dialog.oncancel = () => finish(false);   // Esc-Taste
    // a tap outside the window (on the dark backdrop) cancels too
    dialog.onclick = (event) => {
      const r = dialog.getBoundingClientRect();
      const outside = event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom;
      if (event.target === dialog && outside) finish(false);
    };
  });

  canvas.removeEventListener("pointerdown", onDown);
  canvas.removeEventListener("pointermove", onMove);
  canvas.removeEventListener("pointerup", onUp);
  canvas.removeEventListener("pointercancel", onUp);
  canvas.removeEventListener("wheel", onWheel);
  zoomInput.removeEventListener("input", onZoom);
  dialog.close();
  if (!answer) return null;
  const out = document.createElement("canvas");
  out.width = out.height = OUTPUT;
  paint(out, OUTPUT);
  return out.toDataURL("image/jpeg", 0.85);
}
