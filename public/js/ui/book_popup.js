// Book window: when you tap a cover or a book row anywhere in the app, a
// window opens with the short info on the book and the blurb.
//
// Every tappable book has the attribute data-book-info="<Book Id>" in the HTML
// (covers.cover() and dom.bookHtml() set it automatically).
// The blurb comes from the server (/api/blurb, server/blurb.js), because the Goodreads export has none.
// For books known only from the Goodreads widget (just started, not in the export yet)
// the server also delivers publication year and pages, marked "ca.".
// Once loaded, the app remembers it until the next reload.
//
// You can also set things here:
//   - book or audiobook, German or English (switches, settings.formats / settings.languages)
//   - for books you are reading: a button for the progress (small sheet, progress_sheet.js)
// Also for books not in your export (suggestions from the pool, id "pool:…"):
// the page Vorschläge registers them with addOtherBooks(). Then there is only short info and the blurb.
// "In der App eintragen" (shelf, stars, date) for every book, also from the search and the lanes.
// That goes into settings.app_books (stats/app_books.js) and wins over what is in the Goodreads export.

import { READ, READING, isRead } from "../data/books.js";
import { formatDate, today } from "../data/dates.js";
import { SHELVES, appKey, setAppBook } from "../stats/app_books.js";
import { formatOf } from "../stats/formats.js";
import { LANGUAGES, SOURCE_TEXT, languageInfo } from "../stats/languages.js";
import { placeOf } from "../stats/places.js";
import { entriesFor, entryText } from "../stats/own_progress.js";
import { rebuild } from "./book_data.js";
import { allCountries, countryName, loadWorld, worldLoaded } from "./charts/world_map.js";
import { cover } from "./covers.js";
import { el, esc, num, on, setHtml, stars } from "./dom.js";
import * as places from "./places.js";
import { currentBooks } from "./forecasts.js";
import { openProgress } from "./progress_sheet.js";
import { renderCurrentPage } from "./router.js";
import { saveSettings, settings, state } from "./state.js";
import { LOCALE, DECIMAL } from "../i18n.js";

const details = new Map();   // book id → { text, year, pages } from the server
const others = new Map();    // books outside your export (id → { id, title, author, year, pages, isbn, origin, hc })
let openId = null;

export function addOtherBooks(books) {
  for (const b of books) others.set(b.id, b);
}

// Other pages can insert something at the top of the window (the suggestions: match, reasons, save).
// fn(book) returns HTML or "". If there is something, the blurb becomes expandable.
let extraFn = () => "";
export function setPopupExtra(fn) {
  extraFn = fn || (() => "");
}
export const closeBook = () => { if (el("book-popup").open) el("book-popup").close(); };

// Tapping should open nothing here: in the sorting game the card is swiped,
// and buttons/selects in a book row have their own job.
const IGNORE_INSIDE = "#game-stack, button, select, input, a, .review";

// The book for the id: what you are reading (with progress), otherwise from the export
function find(id) {
  return currentBooks().find((b) => b.id === id) || state.books.find((b) => b.id === id) || others.get(id) || null;
}

const isMine = (book) => !others.has(book.id) || state.books.some((b) => b.id === book.id);

const isCurrent = (book) => book.shelf === READING && currentBooks().some((b) => b.id === book.id);

export function openBook(id) {
  const book = find(id);
  if (!book) return;
  openId = id;
  setHtml("book-popup-body", content(book));
  const dialog = el("book-popup");
  if (!dialog.open) dialog.showModal();
  el("book-popup-body").scrollTop = 0;
  loadBlurb(book);
}

function content(book) {
  const form = formatOf(book, settings.formats);
  const how = { book: "als Buch gelesen", audio: "als Hörbuch gehört" }[form] || "Buch oder Hörbuch: noch offen";
  const found = details.get(book.id) || {};
  const year = book.year ? String(book.year) : found.year ? `ca. ${found.year}` : "";
  const pages = book.pages ? num(book.pages) : found.pages ? `ca. ${num(found.pages)}` : "";
  const waiting = details.has(book.id) ? "unbekannt" : "…";
  const facts = [
    ["Erschienen", esc(year || waiting)],
    ["Seiten", esc(pages || waiting)],
  ];
  if (book.dateStarted) facts.push(["Angefangen", formatDate(book.dateStarted)]);
  if (book.dateRead) facts.push(["Gelesen am", formatDate(book.dateRead)]);
  else if (book.shelf === READING) facts.push(["Gelesen", "gerade dabei"]);
  if (book.rating) facts.push(["Deine Sterne", stars(book.rating)]);
  if (!isMine(book)) {   // suggestion from the pool
    if (book.hc && book.hc.rating && book.hc.ratings >= 5) facts.push(["Hardcover", esc(`★ ${String(book.hc.rating.toFixed(1)).replace(".", DECIMAL)} (${book.hc.ratings.toLocaleString(LOCALE)} Bewertungen)`)]);
    if (book.origin) facts.push(["Gefunden über", esc(book.origin.replace(/^KI: /, "KI-Suche: "))]);
  }
  const rows = facts.map(([label, value]) => `<dt>${esc(label)}</dt><dd>${value}</dd>`).join("");
  const current = isCurrent(book);
  const blurb = details.has(book.id) ? found.text : null;
  const extra = extraFn(book) || "";
  const blurbBox = `<div id="book-popup-blurb" class="bp-blurb">${blurbHtml(blurb)}</div>`;
  return `<div class="bp-head">${cover(book)}<div><h2 id="book-popup-title" translate="no">${esc(book.title)}</h2>`
    + `<p class="bp-author">${esc(book.author)}</p></div></div>`
    + extra
    + `<dl class="bp-facts">${rows}</dl>`
    + (current ? progressHtml(book) : "")
    + appEntryHtml(book)
    + (isMine(book) ? choicesHtml(book, how) : "")
    + (isMine(book) && isRead(book) ? placesHtml(book) : "")
    + (book.review ? `<h3>Deine Rezension</h3><div class="bp-review">${book.review.split(/\n\s*\n/).map((part) => `<p>${esc(part)}</p>`).join("")}</div>` : "")
    + (extra ? `<details class="bp-blurb-fold"><summary>Klappentext</summary>${blurbBox}</details>` : `<h3>Klappentext</h3>${blurbBox}`);
}

// Switches book/audiobook and German/English
function choicesHtml(book, how) {
  const form = formatOf(book, settings.formats);
  const lang = languageInfo(book, settings.languages, state.books);
  const button = (kind, value, label, active) => `<button type="button" data-bp-${kind}="${value}"${active ? ' class="active"' : ""}>${label}</button>`;
  const langNote = lang.source === "own" ? SOURCE_TEXT.own : `automatisch: ${SOURCE_TEXT[lang.source]}`;
  return '<div class="bp-choices">'
    + `<div class="bp-choice"><span>${esc(how)}</span><div class="segmented">${button("format", "book", "Buch", form === "book")}${button("format", "audio", "Hörbuch", form === "audio")}</div></div>`
    + `<div class="bp-choice"><span>Sprache <small>${esc(langNote)}</small></span><div class="segmented">${Object.entries(LANGUAGES).map(([key, label]) => button("lang", key, label, lang.lang === key)).join("")}</div></div>`
    + "</div>";
}

// Add in the app. Shelf as a switch, stars in quarters (slider), date for "Gelesen".
// Changes only settings.app_books; the Goodreads export stays as it is.
function appEntryHtml(book) {
  const key = appKey(book.title, book.author);
  const entry = (settings.app_books || {})[key];
  const shelf = entry ? entry.shelf : isMine(book) ? book.shelf : "";
  const rating = entry ? entry.rating || 0 : book.rating || 0;
  const dateRead = (entry ? entry.dateRead : book.dateRead) || "";
  const undated = entry ? !!entry.undated : !!book.undated;
  // Books that exist only in the app (not in the Goodreads export) can be deleted completely
  const onlyApp = !(state.exportBooks || []).some((b) => appKey(b.title, b.author) === key);
  const shelfButtons = SHELVES.map(([value, label]) => `<button type="button" data-bp-shelf="${value}"${shelf === value ? ' class="active"' : ""}>${label}</button>`).join("");
  const starText = rating ? `${String(rating).replace(".", DECIMAL)} ★` : "keine";
  const reset = onlyApp ? "Eintrag löschen" : "Wieder wie Goodreads";
  const note = entry ? `In der App eingetragen am ${formatDate(entry.changed)}. <button type="button" class="link-button" data-bp-app-reset>${reset}</button>`
    : isMine(book) ? "Aus Goodreads. Was du hier änderst, gilt in der App vor Goodreads." : "Noch nicht bei dir. Tipp ein Regal an, dann ist es in der App eingetragen.";
  return '<h3>In der App eintragen</h3><div class="bp-choices bp-app">'
    + `<div class="bp-choice bp-shelves"><div class="segmented">${shelfButtons}</div></div>`
    + (shelf ? `<label class="bp-choice"><span>Deine Sterne <output id="bp-stars-out">${esc(starText)}</output></span>`
      + `<input id="bp-stars" type="range" min="0" max="5" step="0.25" value="${rating}" data-bp-stars aria-label="Sterne"></label>` : "")
    + (shelf === READ ? '<div class="bp-choice"><span>Gelesen am</span><div class="bp-date-row">'
      + `<input type="date" value="${esc(undated ? "" : dateRead)}" max="${today()}" data-bp-date aria-label="Gelesen am">`
      + `<button type="button" data-bp-undated${undated ? ' class="active"' : ""}>Schon früher</button></div></div>` : "")
    + (shelf === READ && undated ? '<p class="note">Ohne Datum: zählt als gelesen, aber in keinem Jahr der Statistik.</p>' : "")
    + `<p class="note">${note}</p></div>`;
}

// Save the entry and switch the window to the (now own) book
function saveAppEntry(fields) {
  const book = find(openId);
  if (!book) return;
  const key = appKey(book.title, book.author);
  settings.app_books = setAppBook(settings.app_books, book, fields, today());
  saveSettings();
  rebuild();
  const mine = state.books.find((b) => appKey(b.title, b.author) === key);
  if (!fields && !mine && !others.has(openId)) {   // entry deleted, the book no longer exists
    renderCurrentPage();
    closeBook();
    return;
  }
  if (mine && mine.id !== openId) {
    if (details.has(openId) && !details.has(mine.id)) details.set(mine.id, details.get(openId));
    openId = mine.id;
  }
  changed();
}

// Countries for the map (only for read books): found automatically or set yourself.
// Choice "automatisch" = what the server found, "kein Land" = deliberately empty (does not count as missing).
function placesHtml(book) {
  if (!worldLoaded()) {   // country names come with the map; load once, then redraw
    loadWorld().then(() => { if (openId === book.id) setHtml("book-popup-body", content(book)); }).catch(() => {});
    return "";
  }
  const found = places.known()[book.id];
  const place = placeOf(book.id, places.known(), settings.places) || { author: "", setting: [], authorOwn: false, settingOwn: false };
  const names = (codes) => codes.map(countryName).join(", ");
  const autoAuthor = found ? (found.author ? countryName(found.author) : "nicht gefunden") : "noch nicht nachgeschlagen";
  const autoSetting = found ? (found.setting && found.setting.length ? names(found.setting) : "kein Land gefunden") : "noch nicht nachgeschlagen";
  const countries = allCountries().map(([code, name]) => `<option value="${code}">${esc(name)}</option>`).join("");
  const select = (id, chosen, first, label) => `<select id="${id}" data-bp-place aria-label="${esc(label)}">${first}${countries}</select>`
    .replace(`value="${chosen}"`, `value="${chosen}" selected`);
  const author = select("bp-place-author", place.authorOwn ? place.author || "none" : "auto",
    `<option value="auto">automatisch: ${esc(autoAuthor)}</option><option value="none">kein Land</option>`, "Herkunft");
  const first = select("bp-place-setting", place.settingOwn ? place.setting[0] || "none" : "auto",
    `<option value="auto">automatisch: ${esc(autoSetting)}</option><option value="none">kein echter Ort</option>`, "Handlungsort");
  const second = place.settingOwn && place.setting.length
    ? select("bp-place-setting2", place.setting[1] || "", '<option value="">kein zweites Land</option>', "Zweites Land")
    : "";
  const source = (own) => `<small>${own ? "von dir festgelegt" : "automatisch"}</small>`;
  return '<h3>Auf der Weltkarte</h3><div class="bp-places">'
    + `<label class="bp-place"><span>Herkunft ${source(place.authorOwn)}</span>${author}</label>`
    + `<label class="bp-place"><span>Handlungsort ${source(place.settingOwn)}</span>${first}${second}</label>`
    + "</div>";
}

// Take the choice in the book window into settings.places
function savePlace() {
  const own = { ...(settings.places[openId] || {}) };
  const author = el("bp-place-author").value;
  if (author === "auto") delete own.author;
  else own.author = author === "none" ? "" : author;
  const first = el("bp-place-setting").value;
  const second = el("bp-place-setting2") ? el("bp-place-setting2").value : "";
  if (first === "auto") delete own.setting;
  else own.setting = first === "none" ? [] : [...new Set([first, second].filter(Boolean))];
  const next = { ...settings.places };
  if (Object.keys(own).length) next[openId] = own;
  else delete next[openId];
  settings.places = next;
  changed();
}

// Reading progress: only a button, the entry is made in the small sheet (progress_sheet.js)
function progressHtml(book) {
  const entries = entriesFor(settings.own_progress, book);
  const last = entries[entries.length - 1];
  const lastText = last ? `Zuletzt: ${esc(entryText(last, book.pages))}, ${formatDate(last[0])}` : "Noch nichts eingetragen.";
  return `<h3>Lesestand</h3><p class="bp-progress-last">${lastText} <button type="button" class="link-button" data-bp-progress="${esc(book.id)}">Eintragen</button></p>`;
}

// After a change: recompute the books, redraw page and window
function changed() {
  saveSettings();
  rebuild();
  renderCurrentPage();
  const book = openId ? find(openId) : null;
  if (book) setHtml("book-popup-body", content(book));
}

function blurbHtml(text) {
  if (text === null || text === undefined) return '<p class="muted">Wird geladen …</p>';
  if (!text) return '<p class="muted">Kein Klappentext gefunden.</p>';
  return text.split("\n\n").map((part) => `<p>${esc(part)}</p>`).join("");
}

async function loadBlurb(book) {
  if (details.has(book.id)) return;
  let found = null;
  try {
    const response = await fetch(`/api/blurb?${new URLSearchParams({ isbn: book.isbn || "", title: book.title, author: book.author || "" })}`);
    found = response.ok ? await response.json() : null;
  } catch {
    found = null;
  }
  if (!found) {   // server not reachable: do not remember, try again next time
    if (openId === book.id) setHtml("book-popup-blurb", '<p class="muted">Gerade nicht erreichbar, versuch es später nochmal.</p>');
    return;
  }
  details.set(book.id, found);
  if (openId === book.id) setHtml("book-popup-body", content(book));   // no other book opened in the meantime
}

export function setup() {
  // choices in the book window
  on("click", "#book-popup [data-bp-format]", (event, button) => {
    settings.formats[openId] = button.dataset.bpFormat;
    changed();
  });
  on("click", "#book-popup [data-bp-lang]", (event, button) => {
    settings.languages[openId] = button.dataset.bpLang;
    changed();
  });
  on("click", "#book-popup [data-bp-progress]", (event, button) => {
    el("book-popup").close();
    openProgress(button.dataset.bpProgress);
  });
  on("change", "#book-popup [data-bp-place]", savePlace);
  // add in the app
  on("click", "#book-popup [data-bp-shelf]", (event, button) => saveAppEntry({ shelf: button.dataset.bpShelf }));
  on("input", "#book-popup [data-bp-stars]", (event, input) => {
    const v = Number(input.value);
    el("bp-stars-out").textContent = v ? `${String(v).replace(".", DECIMAL)} ★` : "keine";
  });
  on("change", "#book-popup [data-bp-stars]", (event, input) => saveAppEntry({ rating: Number(input.value) || null }));
  on("change", "#book-popup [data-bp-date]", (event, input) => { if (input.value) saveAppEntry({ dateRead: input.value }); });
  on("click", "#book-popup [data-bp-undated]", () => saveAppEntry({ shelf: READ, undated: true, dateRead: null }));
  on("click", "#book-popup [data-bp-app-reset]", () => saveAppEntry(null));
  document.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target || target.closest(IGNORE_INSIDE)) return;
    const item = target.closest("[data-book-info]");
    if (item) openBook(item.getAttribute("data-book-info"));
  });
  // Close: via the X or by tapping next to the window (on the darkened edge)
  el("book-popup").addEventListener("click", (event) => {
    if (event.target.id === "book-popup" || event.target.closest("#book-popup-close")) el("book-popup").close();
  });
}
