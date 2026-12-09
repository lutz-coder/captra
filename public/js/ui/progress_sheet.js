// Small window only for the reading progress (not the whole book window).
//
// Opens when you tap a row under "Gerade lese ich" (data-progress="<Book Id>").
// The cover in the row still opens the big book window (data-book-info).
// Deliberately plain: a small switch % / page / fraction, one field (two for a fraction),
// save. The field already holds your last state (also from Spotify or Goodreads). After saving the window closes.
// Fraction: "123 / 412" is stored as percent; the app remembers the lower number per book.
// Stored in settings.own_progress (stats/own_progress.js), so on all devices.

import { titleKey } from "../data/books.js";
import { today } from "../data/dates.js";
import { MODES, addEntry, checkEntry, checkFraction, entriesFor, fractionToPercent, prefill } from "../stats/own_progress.js";
import { openBook } from "./book_popup.js";
import { esc, on } from "./dom.js";
import { currentBooks, readingNow } from "./forecasts.js";
import { renderCurrentPage } from "./router.js";
import { closeSheet, openSheet } from "./sheet.js";
import { allProgress } from "./spotify.js";
import { saveSettings, settings } from "./state.js";
import { canEdit } from "./access.js";
import { currentProfile } from "./storage.js";

let openId = null;
let box = null;

const findBook = (id) => currentBooks().find((b) => b.id === id) || null;
const findItem = (id) => (readingNow().items || []).find((i) => i.book.id === id) || null;
// Mode for this book: last used, otherwise the last used in general
function modeFor(book) {
  const own = (settings.progress_modes || {})[titleKey(book.title)];
  if (own in MODES) return own;
  return settings.progress_unit in MODES ? settings.progress_unit : "percent";
}
const bottomFor = (book) => Number((settings.progress_bottoms || {})[titleKey(book.title)]) || 0;
const pagesFor = (book) => {
  const item = findItem(book.id);
  return (item && !item.pagesEstimated && item.pages) || book.pages || null;
};

export function openProgress(id) {
  const book = findBook(id);
  if (!book || !canEdit(currentProfile())) return;   // someone else's profile: look only
  openId = id;
  const sheet = openSheet(book.title, () => { openId = null; box = null; });
  sheet.chart.remove();   // no chart in this window
  box = sheet.list;
  box.closest(".sheet").classList.add("progress-sheet");
  draw();
  focusInput();
}

function focusInput() {
  const input = box && box.querySelector("#ps-value");
  if (input && window.matchMedia("(pointer: fine)").matches) { input.focus(); input.select(); }   // no keyboard right away on the phone
}

function draw(error = "") {
  const book = findBook(openId);
  if (!book || !box) return;
  const pages = pagesFor(book);
  const mode = modeFor(book);
  const entries = entriesFor(allProgress(), book);   // the field starts at your last state, Spotify's included
  const last = entries[entries.length - 1];
  const bottom = bottomFor(book) || (mode === "fraction" && pages ? pages : 0);
  const value = prefill(last, mode, pages, bottom);
  const field = (id, val, placeholder, label) => `<input id="${id}" type="number" inputmode="numeric" min="0" step="1" value="${esc(val)}" placeholder="${placeholder}" aria-label="${label}">`;
  const inputs = mode === "fraction"
    ? `<div class="ps-fraction">${field("ps-value", value, "gelesen", "gelesen")}<span>/</span>${field("ps-bottom", bottom || "", "gesamt", "gesamt")}</div>`
    : field("ps-value", value, mode === "page" ? `Seite${pages ? ` von ${pages}` : ""}` : "Prozent", "Lesestand");
  box.innerHTML = `<div class="segmented ps-modes">${Object.entries(MODES).map(([key, label]) => `<button type="button" data-ps-mode="${key}"${key === mode ? ' class="active"' : ""}>${label}</button>`).join("")}</div>`
    + `<form class="bp-progress ps-form" id="ps-form">${inputs}<button type="submit" class="pill primary">Speichern</button></form>`
    + `<p class="bp-progress-error"${error ? "" : " hidden"}>${esc(error)}</p>`
    + `<p class="ps-more"><button type="button" class="link-button" data-ps-book="${esc(book.id)}">Mehr zum Buch</button></p>`;
}

function save(event) {
  event.preventDefault();
  const book = findBook(openId);
  if (!book) return;
  const pages = pagesFor(book);
  const mode = modeFor(book);
  const number = (id) => Number(String((box.querySelector(id) || {}).value || "").replace(",", "."));
  let value = number("#ps-value");
  let unit = mode;
  if (mode === "fraction") {
    const bottom = number("#ps-bottom");
    const problem = checkFraction(value, bottom);
    if (problem) return draw(problem);
    settings.progress_bottoms = { ...(settings.progress_bottoms || {}), [titleKey(book.title)]: bottom };
    value = fractionToPercent(value, bottom);
    unit = "percent";
  }
  const problem = checkEntry(value, unit, pages);
  if (problem) return draw(problem);
  settings.own_progress = addEntry(settings.own_progress, book.title, today(), Math.round(value), unit);
  saveSettings();
  closeSheet();
  renderCurrentPage();
}

export function setup() {
  document.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target || target.closest("[data-book-info], button, a")) return;
    const row = target.closest("[data-progress]");
    if (row) openProgress(row.getAttribute("data-progress"));
  });
  on("click", ".progress-sheet [data-ps-mode]", (event, button) => {
    const book = findBook(openId);
    if (!book) return;
    const mode = button.dataset.psMode;
    settings.progress_unit = mode;
    settings.progress_modes = { ...(settings.progress_modes || {}), [titleKey(book.title)]: mode };
    saveSettings();
    draw();
    focusInput();
  });
  on("click", ".progress-sheet [data-ps-book]", (event, button) => {
    const id = button.dataset.psBook;
    closeSheet();
    openBook(id);
  });
  on("submit", "#ps-form", save);
}
