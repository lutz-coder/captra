// "So funktioniert captra" → "captra als App": shows the home-screen steps for the device you are on first
// (iPhone/iPad, Android, computer; the other tabs stay one tap away). Where the browser offers its own install
// dialog (Chrome, Edge, Android: "beforeinstallprompt") a button opens it directly.
// Opened as an app already (display-mode standalone) → only a short note, the steps stay for helping others.

import { el, on } from "./dom.js";

let installEvent = null;

// iPadOS reports itself as a Mac; touch points tell them apart
export function deviceOf(userAgent = navigator.userAgent, touchPoints = navigator.maxTouchPoints || 0) {
  if (/iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && touchPoints > 1)) return "ios";
  if (/Android/.test(userAgent)) return "android";
  return "desktop";
}

const standalone = () => window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;

function showTab(device) {
  for (const button of document.querySelectorAll("[data-install]")) {
    button.classList.toggle("active", button.dataset.install === device);
    button.setAttribute("aria-selected", String(button.dataset.install === device));
  }
  for (const box of document.querySelectorAll("[data-install-steps]")) box.hidden = box.dataset.installSteps !== device;
  const now = el("install-now");
  if (now) now.hidden = !installEvent || device === "ios" || standalone();
}

export function setup() {
  const done = el("install-done");
  if (done) done.hidden = !standalone();
  showTab(deviceOf());
  on("click", "[data-install]", (event, button) => showTab(button.dataset.install));
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();   // no banner of its own: the button in the guide opens it
    installEvent = event;
    showTab(deviceOf());
  });
  window.addEventListener("appinstalled", () => {
    installEvent = null;
    showTab(deviceOf());
  });
  on("click", "#install-now", async () => {
    if (!installEvent) return;
    installEvent.prompt();
    await installEvent.userChoice.catch(() => null);
    installEvent = null;
    showTab(deviceOf());
  });
}
