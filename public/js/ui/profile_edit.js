// "Bearbeiten" on your own profile page: your sentence and the book you recommend (settings.about, settings.tip).
// Name and picture stay in the settings, there is a link to them.

import { isRead } from "../data/books.js";
import { MAX_ABOUT, MAX_NOTE, cleanAbout, makeTip } from "../stats/profile_page.js";
import { cover } from "./covers.js";
import { esc, on, starIcons } from "./dom.js";
import { openSection } from "./pages/data.js";
import { renderCurrentPage, showPage } from "./router.js";
import { closeSheet, openSheet } from "./sheet.js";
import { saveSettings, settings, state } from "./state.js";
import { shownTitle } from "./titles.js";

const MAX_HITS = 6;
let chosen = null;   // the book while the window is open

const plain = (text) => String(text || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

// Your read books: the best rated first, newest first among them; typed words must be in title or author
function hits(query) {
  const words = plain(query).split(/\s+/).filter(Boolean);
  return state.books.filter((b) => isRead(b) && words.every((w) => plain(`${b.title} ${shownTitle(b)} ${b.author}`).includes(w)))
    .sort((a, b) => (b.rating || 0) - (a.rating || 0) || (b.dateRead || "").localeCompare(a.dateRead || "")).slice(0, MAX_HITS);
}

// The cover here only shows the book, a tap must not open its page
const small = (book) => cover(book, "small").replace(/ data-book-info="[^"]*"/, "");
const text = (book) => `<span class="pe-text"><b translate="no">${esc(shownTitle(book))}</b><small translate="no">${esc(book.author || "")}</small></span>`;

const hitsHtml = (query) => hits(query).map((b) => `<li><button type="button" class="pe-book" data-pe-pick="${esc(b.id)}">${small(b)}${text(b)}`
  + `<span class="stars">${starIcons(b.rating)}</span></button></li>`).join("") || '<li class="note">Kein gelesenes Buch gefunden.</li>';

function bookHtml() {
  if (chosen) return `<div class="pe-book">${small(chosen)}${text(chosen)}<button type="button" class="pill" data-pe-clear>Anderes Buch</button></div>`;
  return `<input type="search" data-pe-search placeholder="Buch suchen" aria-label="Buch suchen" autocomplete="off"><ul class="pe-hits">${hitsHtml("")}</ul>`;
}

export function openEdit() {
  chosen = settings.tip;
  const { chart, list } = openSheet("Profil bearbeiten");
  chart.remove();
  list.className = "profile-edit";
  list.innerHTML = `<label class="field"><span>Dein Satz (kann leer bleiben)</span><input id="pe-about" type="text" maxlength="${MAX_ABOUT}" value="${esc(settings.about)}" placeholder="z. B. was du gerne liest"></label>`
    + `<div class="field"><span>Deine Empfehlung (ohne Auswahl: dein zuletzt am besten bewertetes Buch)</span><div id="pe-tip">${bookHtml()}</div></div>`
    + `<label class="field"><span>Warum dieses Buch? (kann leer bleiben)</span><input id="pe-note" type="text" maxlength="${MAX_NOTE}" value="${esc((settings.tip || {}).note || "")}"></label>`
    + '<div class="pe-actions"><button type="button" class="link-button" id="pe-more">Name und Bild ändern</button><button type="button" class="pill primary" id="pe-save">Speichern</button></div>';
}

export function setup() {
  const redraw = () => { document.getElementById("pe-tip").innerHTML = bookHtml(); };
  on("click", "[data-profile-edit]", openEdit);
  on("input", "[data-pe-search]", (event, input) => { input.nextElementSibling.innerHTML = hitsHtml(input.value); });
  on("click", "[data-pe-pick]", (event, button) => {
    chosen = state.books.find((b) => b.id === button.dataset.pePick) || null;
    redraw();
  });
  on("click", "[data-pe-clear]", () => {
    chosen = null;
    redraw();
  });
  on("click", "#pe-save", () => {
    settings.about = cleanAbout(document.getElementById("pe-about").value);
    settings.tip = makeTip(chosen, document.getElementById("pe-note").value);
    saveSettings();
    closeSheet();
    renderCurrentPage();
  });
  on("click", "#pe-more", () => {
    closeSheet();
    showPage("data");
    openSection("profile", { direct: true });
  });
}
