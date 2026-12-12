// Pull to refresh. As a web app on the iPhone home screen this does not exist
// by itself, so it is built here: pull down at the very top of a page, let go beyond THRESHOLD
// → the same as the button "Aktualisieren" (main.js refreshNow). Only with a finger, not with a mouse.

const THRESHOLD = 70;   // pull this far (px)
const MAX = 110;        // the circle does not follow further than this

import { scroller } from "./dom.js";

export function setup(onRefresh) {
  const main = document.querySelector("main");
  if (!main || !("ontouchstart" in window)) return;
  const spinner = document.createElement("div");
  spinner.id = "pull-indicator";
  spinner.className = "pull-indicator";
  spinner.setAttribute("aria-hidden", "true");
  spinner.innerHTML = '<svg viewBox="0 0 24 24"><path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v5h-5"/></svg>';
  document.body.appendChild(spinner);

  let startY = null;
  let pull = 0;
  let busy = false;
  const place = (distance) => {
    spinner.style.transform = `translate(-50%, ${Math.min(distance, MAX) - 40}px) rotate(${distance * 3}deg)`;
    spinner.style.opacity = String(Math.min(1, distance / THRESHOLD));
    spinner.classList.toggle("ready", distance >= THRESHOLD);
  };

  main.addEventListener("touchstart", (event) => {
    if (busy || scroller().scrollTop > 0 || !document.body.classList.contains("has-data") || document.querySelector(".sheet")) { startY = null; return; }
    startY = event.touches[0].clientY;
    pull = 0;
  }, { passive: true });

  main.addEventListener("touchmove", (event) => {
    if (startY === null) return;
    pull = Math.max(0, (event.touches[0].clientY - startY) * 0.55);   // a little stiffer than the finger, as in iOS
    if (scroller().scrollTop > 0) pull = 0;
    place(pull);
  }, { passive: true });

  main.addEventListener("touchend", async () => {
    if (startY === null) return;
    startY = null;
    if (pull < THRESHOLD) { spinner.style.opacity = "0"; return; }
    // let go: the arrow disappears, the small circle next to the profile picture shows the loading
    // (body.refreshing, main.js). Before, a second circle turned here at the same time.
    busy = true;
    spinner.classList.remove("ready");
    spinner.style.opacity = "0";
    try {
      await onRefresh();
    } finally {
      busy = false;
    }
  });
}
