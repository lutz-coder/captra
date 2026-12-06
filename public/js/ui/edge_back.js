// Swipe from the left screen edge = back.
//
// As a web app on the home screen the iPhone has no back gesture of its own. So the app makes it itself:
// a finger that lands at the far left (in the first 24 pixels) and pulls to the right drags the page along.
// Swiped far enough (a third of the width) or fast enough: back, otherwise the page springs back.
//
// What "back" means, in this order:
//   1. book page open → back (the book before, otherwise close)
//   2. chart page open (ui/sheet.js, "‹ Zurück" at the top) → close
//   3. list open (pages/lists.js) → back
//   4. sub page with a "‹ …" button (e.g. Verlauf, Vorschläge) → press this button
// On the tab pages themselves nothing happens.
// Moved with the CSS property translate (not transform), so windows keep their own position.
// In normal Safari (not from the home screen) the iPhone has the gesture itself: then it stays off.

import { closeSheet } from "./sheet.js";

const EDGE = 24;          // the finger must land this close to the edge (pixels)
const SHARE = 0.33;       // you must swipe this far (share of the width) …
const FAST = 0.6;         // … or this fast (pixels per millisecond)

const visible = (node) => Boolean(node && !node.hidden && node.offsetParent !== null);

// What goes back: { node: what is dragged along, go: what happens afterwards } or null
function target() {
  const popup = document.getElementById("book-popup");
  if (popup && popup.open) return { node: popup, go: () => document.getElementById("book-popup-close").click() };
  const sheet = document.querySelector(".sheet-back.page-view");
  if (sheet) return { node: sheet, go: () => closeSheet() };
  const listBack = document.getElementById("list-back");
  if (visible(listBack)) return { node: document.querySelector("main"), go: () => listBack.click() };
  const back = document.querySelector(".page.active .view-back");
  if (visible(back)) return { node: document.querySelector("main"), go: () => back.click() };
  return null;
}

function browserHasGesture() {
  const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone = navigator.standalone === true || window.matchMedia("(display-mode: standalone)").matches;
  return ios && !standalone;
}

export function setup() {
  if (browserHasGesture()) return;
  let drag = null;   // { x0, y0, t0, node, go, moving }

  const reset = (node) => {
    node.style.transition = "translate .22s ease-out";
    node.style.translate = "";
    setTimeout(() => { node.style.transition = ""; }, 240);
  };

  document.addEventListener("touchstart", (event) => {
    if (event.touches.length !== 1 || event.touches[0].clientX > EDGE) { drag = null; return; }
    const found = target();
    if (!found) { drag = null; return; }
    const t = event.touches[0];
    drag = { x0: t.clientX, y0: t.clientY, t0: Date.now(), ...found, moving: false };
  }, { passive: true });

  document.addEventListener("touchmove", (event) => {
    if (!drag) return;
    const t = event.touches[0];
    const dx = t.clientX - drag.x0;
    const dy = t.clientY - drag.y0;
    if (!drag.moving) {
      if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) { drag = null; return; }   // senkrecht: normales Scrollen
      if (dx < 8) return;
      drag.moving = true;
      drag.node.style.transition = "";
    }
    event.preventDefault();
    drag.node.style.translate = `${Math.max(0, dx)}px 0`;
  }, { passive: false });

  const end = (event) => {
    if (!drag) return;
    const { node, go, moving, x0, t0 } = drag;
    drag = null;
    if (!moving) return;
    const t = event.changedTouches[0];
    const dx = t ? t.clientX - x0 : 0;
    const speed = dx / Math.max(1, Date.now() - t0);
    if (dx > window.innerWidth * SHARE || (dx > 40 && speed > FAST)) {
      node.style.transition = "translate .18s ease-in";
      node.style.translate = `${window.innerWidth}px 0`;
      setTimeout(() => {
        go();
        node.style.transition = "";
        node.style.translate = "";
      }, 170);
    } else {
      reset(node);
    }
  };
  document.addEventListener("touchend", end, { passive: true });
  document.addEventListener("touchcancel", end, { passive: true });
}
