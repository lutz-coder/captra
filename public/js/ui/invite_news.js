// The window "Ab jetzt kannst du Leute einladen" (4.33): once per profile (settings.invite_news), when the app opens, with a
// button to the page "Einladen". Whoever is new since then never sees it (ui/profiles.js createProfile).

import { canEdit, whoAmI } from "./access.js";
import { on } from "./dom.js";
import { showPage } from "./router.js";
import { closeSheet, openSheet } from "./sheet.js";
import { saveSettings, settings } from "./state.js";
import { currentProfile } from "./storage.js";

export function showInviteNews() {
  const { role, profile } = whoAmI();
  const mine = profile ? profile === currentProfile() : canEdit(currentProfile());
  if (settings.invite_news || role === "demo" || !mine || document.querySelector(".sheet")) return;
  settings.invite_news = true;
  saveSettings();
  const sheet = openSheet("Ab jetzt kannst du Leute einladen");
  sheet.chart.remove();
  sheet.list.closest(".sheet").classList.add("wish-sheet");
  sheet.list.innerHTML = `<p class="wish-intro">Mach einen Link und schick ihn, wem du magst. Du findest alles im Menü unter deinem Profilbild.</p>`
    + `<div class="news-row"><button type="button" class="pill" data-invite-news="later">Später</button><button type="button" class="pill primary" data-invite-news="open">Zu „Einladen“</button></div>`;
}

export function setup() {
  on("click", "[data-invite-news]", (event, button) => {
    closeSheet();
    if (button.dataset.inviteNews === "open") showPage("invite");
  });
}
