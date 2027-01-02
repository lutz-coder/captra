// Card "Willkommen bei captra" on Übersicht and Vorschläge while a profile has no books (.start-card, drawn here for
// both pages): each button leads to one way of getting the first books in, or to a wish when they are in an app
// captra cannot read yet. Whoever came by an invite is offered to follow the person who invited them.

import { allProfiles } from "./profiles.js";
import { esc, on } from "./dom.js";
import { buttonHtml } from "./follow.js";
import { openSection } from "./pages/data.js";
import { showPage } from "./router.js";
import { request } from "./sync.js";
import { openWish } from "./wishes.js";

// [way, icon class and paths as in Einstellungen, title, one line about it]
const WAYS = [
  ["search", "si-import", '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>', "Buch suchen", "Eintragen, was du liest, gelesen hast oder lesen willst"],
  ["import", "si-goodreads", '<path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z"/><path d="M5 17a3 3 0 0 1 3-3h11"/>', "Aus Goodreads holen", "Alle deine Bücher mit einer CSV-Datei"],
  ["reado", "si-reado", '<path d="M4 5c3-1 5.5-.6 8 1.2C14.5 4.4 17 4 20 5v13c-3-1-5.5-.6-8 1.2C9.5 17.4 7 17 4 18z"/><path d="M12 6.2v13"/>', "Aus Reado holen", "Mit der Datei aus der Lese-App"],
  ["wish", "si-wishes", '<path d="M20 11.5a7.5 7.5 0 0 1-11 6.6L4 20l1.9-5A7.5 7.5 0 1 1 20 11.5z"/>', "Deine Bücher sind woanders?", "Schreib, in welcher App oder Liste"],
];

const wayHtml = ([way, css, paths, title, text]) => `<li${way === "wish" ? ' class="no-demo"' : ""}><button type="button" data-start="${way}">`
  + `<span class="si-icon ${css}"><svg viewBox="0 0 24 24" aria-hidden="true">${paths}</svg></span>`
  + `<span class="si-text"><b>${title}</b><small>${text}</small></span><span class="chev" aria-hidden="true"></span></button></li>`;

const CARD = `<div class="start-head"><img src="icons/favicon.svg?v=4.13.1" alt=""><div><h2>Willkommen bei captra</h2><p class="card-sub">Hol zuerst deine Bücher in die App.</p></div></div>`
  + `<div class="start-inviter" hidden></div><ul class="start-ways">${WAYS.map(wayHtml).join("")}</ul>`
  + `<p class="note">Bis dahin zeigt dir captra, was gerade beliebt ist und was andere hier mögen.</p>`;

let inviter = null;   // profile id of the person who invited you, null = not asked yet

export async function renderInviter() {
  if (document.body.classList.contains("has-data") || document.body.dataset.role === "demo") return;
  if (inviter === null) {
    inviter = "";
    inviter = (await request("GET", "api/invites").catch(() => ({}))).invitedBy || "";
  }
  const person = allProfiles().find((p) => p.id === inviter);
  const button = person ? buttonHtml(person.id) : "";
  for (const box of document.querySelectorAll(".start-inviter")) {
    box.hidden = !button;
    box.innerHTML = button ? `<span>Eingeladen von <b translate="no">${esc(person.name)}</b></span>${button}` : "";
  }
}

export function setup() {
  for (const card of document.querySelectorAll(".start-card")) card.innerHTML = CARD;
  on("click", "[data-start]", (event, button) => {
    const way = button.dataset.start;
    if (way === "search") {
      showPage("recs");
      const input = document.getElementById("book-search-input");
      input.scrollIntoView({ block: "center" });
      input.focus();
      return;
    }
    if (way === "wish") {
      openWish("In welcher App oder Liste sind deine Bücher?");
      return;
    }
    showPage("data");
    openSection(way, { direct: true });   // "import" (Goodreads CSV) or "reado"
  });
}
