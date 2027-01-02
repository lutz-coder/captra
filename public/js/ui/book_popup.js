// Book page: when you tap a cover or a book row anywhere in the app, the book opens as a page of its own
// (from the right, "‹ Zurück" at the top; the back gesture and the browser's back button close it).
// Tapping another book on it (a friend's favourite, another volume) opens that one; back leads to the one before.
//
// Every tappable book has the attribute data-book-info="<Book Id>" in the HTML
// (covers.cover() and dom.bookHtml() set it automatically).
// The blurb comes from the server (/api/blurb, server/blurb.js), because the Goodreads export has none.
// For books known only from the Goodreads widget (just started, not in the export yet)
// the server also delivers publication year and pages, marked "ca.".
//
// From top to bottom:
//   cover, title, author, small facts (year, pages, language, book or audiobook, Goodreads rating)
//   what the page Vorschläge adds (setPopupExtra: match, reasons, save)
//   "Bei dir": shelf, stars (tap a star; tap it again for half a star), read date. Goes into settings.app_books
//     (stats/app_books.js) and wins over the Goodreads export.
//     For books you want to read: whether you own them (stats/owned.js). Who recommended it (ui/tips.js, private)
//   "Empfehlen" at the top: recommend it to people who follow you (ui/tips.js)
//   reading progress (books you are reading), blurb (folded after a few lines), your review (write it here)
//   Freund:innen: who of the other profiles knows the book (ui/friends.js)
//   Dein Lesen: when, how long, pages a day compared with your other books
//   series, more by the author, what the book is like (book DNA)
//   folded at the bottom: book or audiobook, language, author gender, countries for the world map (rarely changed)
// Also for books not in your export (suggestions, search, friends' books; addOtherBooks()):
// then there is short info, the blurb and "Bei dir" to add it.

import { DNF, READ, READING, TO_READ, isRead, titleKey } from "../data/books.js";
import { shownTitle, translated } from "./titles.js";
import { daysBetween, formatDate, today } from "../data/dates.js";
import { SHELVES, bookAppKey, entryOf, setAppBook } from "../stats/app_books.js";
import { TAG_NAMES } from "../stats/dna.js";
import { formatOf } from "../stats/formats.js";
import { byAuthorAll, ownCopy, whoReadIt } from "../stats/friends.js";
import { LANGUAGES, SOURCE_TEXT, languageInfo } from "../stats/languages.js";
import { readingPeriod } from "../stats/pace.js";
import { placeOf } from "../stats/places.js";
import { unhideByKey } from "../stats/own_books.js";
import { sameAuthor } from "../stats/recommend.js";
import { entriesFor, entryText } from "../stats/own_progress.js";
import { allProgress } from "./spotify.js";
import { bookSpotifyChoice, bookSpotifyHtml } from "./spotify_page.js";
import { consistentVolumes, sameSeries, seriesOf } from "../stats/series.js";
import { median } from "../stats/common.js";
import { rebuild } from "./book_data.js";
import { allCountries, countryName, loadWorld, worldLoaded } from "./charts/world_map.js";
import { cover } from "./covers.js";
import * as dnaData from "./dna.js";
import { el, esc, num, on, setHtml } from "./dom.js";
import * as friendData from "./friends.js";
import * as places from "./places.js";
import { authorFactsHtml, reloadAuthor, saveAuthorGender } from "./author_facts.js";
import { currentBooks } from "./forecasts.js";
import { deleteBook } from "./own_books_page.js";
import { openProgress } from "./progress_sheet.js";
import { avatarHtml } from "./profiles.js";
import { reviewHtml, setup as setupReviews } from "./review_text.js";
import { renderCurrentPage } from "./router.js";
import { saveSettings, settings, state } from "./state.js";
import * as tips from "./tips.js";
import { ownedOf, withOwned } from "../stats/owned.js";
import { LOCALE, DECIMAL, t } from "../i18n.js";

const details = new Map();   // book id → { text, year, pages } from the server
const others = new Map();    // books outside your export (id → { id, title, author, year, pages, isbn, origin, hc })
let openId = null;
const trail = [];            // books opened before on the page (for "‹ Zurück")
let pushed = false;          // history entry for the open page (back gesture/back button close it)
const MORE_BY_AUTHOR = 12;

export function addOtherBooks(books) {
  for (const b of books) others.set(b.id, b);
}

// Other pages can insert something at the top of the page (the suggestions: match, reasons, save).
// fn(book) returns HTML or "".
let extraFn = () => "";
export function setPopupExtra(fn) {
  extraFn = fn || (() => "");
}

// ... and buttons under the shelves in "Bei dir" (a suggestion: "Später", "Nicht für mich"), so a suggestion has ONE
// choice: the shelves are "Will ich lesen", "Gelesen" & co., these are what only a suggestion needs.
// fn(book) returns HTML or "". onShelf(book, shelf) hears a tapped shelf (the suggestions learn "Will ich lesen" from it).
let shelfActionsFn = () => "";
let shelfHook = () => {};
export function setPopupShelfActions(fn, onShelf = null) {
  shelfActionsFn = fn || (() => "");
  shelfHook = onShelf || (() => {});
}

// Close the page completely (also the books opened before it)
export function closeBook() {
  trail.length = 0;
  const dialog = el("book-popup");
  if (dialog.open) dialog.close();
}

// Tapping should open nothing here: in the sorting game the card is swiped,
// and buttons/selects in a book row have their own job.
const IGNORE_INSIDE = "#game-stack, button, select, input, textarea, a, .review, .rv";

// The book for the id: what you are reading (with progress), otherwise from the export. A book of someone else
// (friend, suggestion) that you have too opens as YOUR book: "Bei dir" shows your shelf and stars, "Freund:innen"
// still lists them.
let ownIndex = { books: null, index: null };
function find(id) {
  const mine = currentBooks().find((b) => b.id === id) || state.books.find((b) => b.id === id);
  if (mine) return mine;
  const other = others.get(id);
  if (!other) return null;
  if (ownIndex.books !== state.books) ownIndex = { books: state.books, index: byAuthorAll(state.books) };
  const own = ownCopy(other, state.books, ownIndex.index);
  return (own && (currentBooks().find((b) => b.id === own.id) || own)) || other;
}

const isMine = (book) => !others.has(book.id) || state.books.some((b) => b.id === book.id);

const isCurrent = (book) => book.shelf === READING && currentBooks().some((b) => b.id === book.id);

export function openBook(id) {
  const book = find(id);
  if (!book) return;
  const dialog = el("book-popup");
  if (dialog.open && openId && openId !== book.id) trail.push(openId);
  openId = book.id;   // your own copy, if the id was someone else's (find)
  draw(book);
  if (!dialog.open) {
    dialog.showModal();
    if (!pushed) {
      history.pushState({ bookPage: true }, "");
      pushed = true;
    }
  }
  el("book-popup").scrollTop = 0;
  loadBlurb(book);
}

// "‹ Zurück": the book before, otherwise close
function back() {
  const previous = trail.pop();
  if (previous && find(previous)) {
    openId = previous;
    draw(find(previous));
    el("book-popup").scrollTop = 0;
    return;
  }
  closeBook();
}

// Fields you write in. A redraw (the blurb arrived) must not take the text or the cursor away: both save while you type
const WRITING = ["#bp-review-text", "[data-bp-source]"];
let drawnId = null;

function draw(book) {
  const body = el("book-popup-body");
  const field = WRITING.find((selector) => document.activeElement?.matches(`#book-popup ${selector}`));
  const { value, selectionStart } = field ? document.activeElement : {};
  const open = drawnId === book.id && Boolean(body.querySelector(".bp-details[open]"));
  setHtml("book-popup-body", content(book));
  if (open) body.querySelector(".bp-details")?.setAttribute("open", "");
  const again = field && drawnId === book.id ? body.querySelector(field) : null;
  drawnId = book.id;
  if (!again) return;
  again.value = value;
  again.focus();
  again.setSelectionRange(selectionStart, selectionStart);
}

function content(book) {
  const mine = isMine(book);
  const extra = extraFn(book) || "";
  return heroHtml(book)
    + extra
    + appEntryHtml(book)
    + (isCurrent(book) ? progressHtml(book) : "")
    + blurbSection(book)
    + (mine ? ownReviewHtml(book) : "")
    + friendsHtml(book)
    + (mine ? yourReadingHtml(book) : "")
    + seriesHtml(book)
    + moreByAuthorHtml(book)
    + dnaHtml(book)
    + (mine ? detailsHtml(book) : "");
}

// ------------------------------------------------------------ top: cover, title, facts

function heroHtml(book) {
  const found = details.get(book.id) || {};
  const year = book.year ? String(book.year < 0 ? `${-book.year} v. Chr.` : book.year) : found.year ? `ca. ${found.year}` : "";
  const pages = book.pages ? `${num(book.pages)} Seiten` : found.pages ? `ca. ${num(found.pages)} Seiten` : "";
  const chips = [year, pages];
  if (isMine(book) && (isRead(book) || book.shelf === READING)) {
    const lang = languageInfo(book, settings.languages, state.books);
    if (LANGUAGES[lang.lang]) chips.push(LANGUAGES[lang.lang]);
    const form = formatOf(book, settings.formats);
    if (form === "audio") chips.push("Hörbuch");
    else if (form === "book") chips.push("Buch");
  }
  if (book.avgRating) chips.push(`Goodreads ★ ${String(Number(book.avgRating).toFixed(1)).replace(".", DECIMAL)}`);
  if (!isMine(book)) {
    if (book.hc && book.hc.rating && book.hc.ratings >= 5) chips.push(`Hardcover ★ ${String(book.hc.rating.toFixed(1)).replace(".", DECIMAL)} (${book.hc.ratings.toLocaleString(LOCALE)})`);
    if (book.origin) chips.push(`gefunden über ${book.origin.replace(/^KI: /, "KI-Suche: ")}`);
  }
  const waiting = !details.has(book.id) && (!book.year || !book.pages) ? '<span class="bp-chip muted">…</span>' : "";
  return `<header class="bp-hero"><div class="bp-hero-bg" aria-hidden="true">${cover(book)}</div>`
    + `<div class="bp-hero-main">${cover(book)}<div class="bp-hero-text">`
    + `<h1 id="book-popup-title" translate="no">${esc(book.shownAs || translated(book) ? shownTitle(book) : book.title)}</h1>`
    + (book.author ? `<p class="bp-author" translate="no">${esc(book.author)}</p>` : "")
    + `<div class="bp-chips">${chips.filter(Boolean).map((c) => `<span class="bp-chip">${esc(c)}</span>`).join("")}${waiting}</div>${tips.buttonHtml()}`
    + "</div></div></header>";
}

// ------------------------------------------------------------ "Bei dir": shelf, stars, date

// Stars to tap: the star you tap is the rating; tapping the same star again gives half a star less.
function starButtons(rating) {
  let html = "";
  for (let k = 1; k <= 5; k += 1) {
    const fill = Math.max(0, Math.min(1, rating - (k - 1)));
    html += `<button type="button" class="bp-star" data-bp-star="${k}" aria-label="${k} Sterne" style="--fill:${Math.round(fill * 100)}%">★</button>`;
  }
  return html;
}

const starText = (rating) => (rating ? `${String(rating).replace(".", DECIMAL)} ★` : "noch keine Sterne");

function appEntryHtml(book) {
  const entry = entryOf(settings.app_books, book);
  const shelf = entry ? entry.shelf : isMine(book) ? book.shelf : "";
  const rating = entry ? entry.rating || 0 : (isMine(book) && book.rating) || 0;
  const dateRead = (entry ? entry.dateRead : isMine(book) ? book.dateRead : "") || "";
  const undated = entry ? !!entry.undated : !!book.undated;
  const started = (settings.start_dates || {})[titleKey(book.title)] || (isMine(book) ? book.dateStarted : "") || "";
  // a book only in the app has nothing on Goodreads to go back to ("Buch löschen" is under "Details bearbeiten")
  const onlyApp = String(book.id).startsWith("app:");
  const shelfButtons = SHELVES.map(([value, label]) => `<button type="button" data-bp-shelf="${value}"${shelf === value ? ' class="active"' : ""}>${label}</button>`).join("");
  const reset = onlyApp ? "" : ' <button type="button" class="link-button" data-bp-app-reset>Wieder wie Goodreads</button>';
  const note = entry ? `In der App eingetragen am ${formatDate(entry.changed)}.${reset}`
    : isMine(book) ? "Aus Goodreads. Was du hier änderst, gilt in der App vor Goodreads." : "Noch nicht bei dir. Tipp ein Regal an, dann ist es in der App eingetragen.";
  const starsRow = shelf === READ || shelf === DNF
    ? `<div class="bp-row"><span>Deine Sterne</span><div class="bp-stars">${starButtons(rating)}<output id="bp-stars-out">${esc(starText(rating))}</output>`
      + `${rating ? '<button type="button" class="link-button bp-stars-clear" data-bp-star="0" aria-label="Sterne entfernen">×</button>' : ""}</div></div>`
    : "";
  const dateRow = shelf === READ
    ? `<div class="bp-row"><span>Gelesen am</span><div class="bp-date-row">${dateField(undated ? "" : dateRead, today(), "data-bp-date", "Gelesen am", "ohne Datum")}`
      + `${undated ? "" : '<button type="button" class="link-button" data-bp-undated>Datum unbekannt</button>'}</div></div>`
      + (undated ? '<p class="note">Ohne Datum: zählt als gelesen, aber in keinem Jahr der Statistik.</p>' : "")
    : "";
  // the start date: for the pace and the forecast (Goodreads' export has none, only the data copy or the live shelf)
  const startRow = shelf === READ || shelf === READING || shelf === DNF
    ? '<div class="bp-row"><span>Angefangen am</span><div class="bp-date-row">'
      + `${dateField(started, shelf === READ && !undated && dateRead ? dateRead : today(), "data-bp-start", "Angefangen am", "unbekannt")}</div></div>`
    : "";
  // at home: only while you want to read it (a read book may have been borrowed)
  const owned = ownedOf(book, settings.owned);
  const ownedButton = (value, label) => `<button type="button" data-bp-owned="${value}"${owned === value ? ' class="active"' : ""}>${label}</button>`;
  const ownedRow = shelf === TO_READ ? `<div class="bp-row"><span>Besitze ich</span><div class="segmented bp-owned">${ownedButton("yes", "Ja")}${ownedButton("no", "Nein")}</div></div>` : "";
  return '<section class="bp-section bp-app"><h3>Bei dir</h3>'
    + `<div class="segmented bp-shelves">${shelfButtons}</div>${shelfActionsFn(book) || ""}${starsRow}${startRow}${dateRow}${ownedRow}${isMine(book) ? tips.sourceRow(book) : ""}`
    + `<p class="note bp-source">${note}</p></section>`;
}

// Save the entry and switch the page to the (now own) book
function saveAppEntry(fields) {
  const book = find(openId);
  if (!book) return;
  const key = bookAppKey(book);
  settings.app_books = setAppBook(settings.app_books, book, fields, today());
  if (!isMine(book)) settings.hidden_books = unhideByKey(settings.hidden_books, book);   // deleted before: back again
  saveSettings();
  rebuild();
  const mine = state.books.find((b) => bookAppKey(b) === key);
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

// Your review: from Goodreads or written here (app entry, it wins). draft: the text while you write, so a redraw keeps it
const MAX_REVIEW = 5000;
let draft = null;   // { key: the book (bookAppKey), text }

function ownReviewHtml(book) {
  const key = bookAppKey(book);
  if (draft && draft.key === key) {
    return `<section class="bp-section"><h3>Deine Rezension</h3><textarea id="bp-review-text" rows="6" maxlength="${MAX_REVIEW}" aria-label="Deine Rezension" `
      + `placeholder="Wie war’s?" translate="no">${esc(draft.text)}</textarea><p class="note">Alle mit Zugang zu captra können sie lesen.</p>`
      + '<p class="bp-review-actions"><button type="button" class="pill" data-bp-review-save>Speichern</button><button type="button" class="link-button" data-bp-review-cancel>Abbrechen</button></p></section>';
  }
  if (!book.review && !(isRead(book) || book.shelf === DNF)) return "";
  const text = book.review ? `<div class="bp-review" translate="no">${book.review.split(/\n\s*\n/).map((part) => `<p>${esc(part)}</p>`).join("")}</div>` : "";
  return `<section class="bp-section"><h3>Deine Rezension</h3>${text}<button type="button" class="link-button bp-review-edit" data-bp-review>${book.review ? "Bearbeiten" : "Rezension schreiben"}</button></section>`;
}

function editReview(start) {
  const book = find(openId);
  draft = start && book ? { key: bookAppKey(book), text: book.review || "" } : null;
  if (book) draw(book);
  if (start) el("bp-review-text")?.focus();
}

function saveReview() {
  const review = draft.text.replace(/\r\n?/g, "\n").trim();
  const book = find(openId);
  draft = null;
  if (book && review !== (book.review || "")) saveAppEntry({ review });
  else if (book) draw(book);
}

// "Wieder wie Goodreads" deletes the entry. A review written here exists nowhere else, so it asks first
function resetEntry() {
  const entry = entryOf(settings.app_books, find(openId));
  if (entry && entry.review && !confirm(t("Dabei wird auch deine Rezension aus der App gelöscht. Trotzdem?"))) return;
  saveAppEntry(null);
}

// Your start date (settings.start_dates, by title: it fits the export book and the widget book alike)
// A date field. Empty, Safari shows today's date in it (looks like a real date), so a word lies over it instead;
// tapping still opens the date picker.
function dateField(value, max, attr, label, emptyText) {
  return `<span class="bp-date-field${value ? "" : " empty"}"><input type="date" value="${esc(value)}" max="${esc(max)}" ${attr} aria-label="${esc(label)}">`
    + `${value ? "" : `<span class="bp-date-empty">${esc(emptyText)}</span>`}</span>`;
}

function saveStart(day) {
  const book = find(openId);
  if (!book) return;
  settings.start_dates = { ...(settings.start_dates || {}), [titleKey(book.title)]: day };
  saveSettings();
  rebuild();
  changed();
}

// Tap on star k: k stars; the same again: half a star less; "×" (k = 0): none
function tapStar(k) {
  const book = find(openId);
  if (!book) return;
  const entry = entryOf(settings.app_books, book);
  const now = entry ? entry.rating || 0 : (isMine(book) && book.rating) || 0;
  const next = k === 0 ? null : now === k ? k - 0.5 : k;
  saveAppEntry({ rating: next || null });
}

// ------------------------------------------------------------ reading progress, blurb

// Reading progress: only a button, the entry is made in the small sheet (progress_sheet.js)
function progressHtml(book) {
  const entries = entriesFor(allProgress(), book);
  const last = entries[entries.length - 1];
  const lastText = last ? `Zuletzt: ${esc(entryText(last, book.pages))}, ${formatDate(last[0])}${last[3] === "spotify" ? " (Spotify)" : ""}` : "Noch nichts eingetragen.";
  return `<section class="bp-section"><h3>Lesestand</h3><p class="bp-progress-last">${lastText} <button type="button" class="link-button" data-bp-progress="${esc(book.id)}">Eintragen</button></p>${bookSpotifyHtml(book)}</section>`;
}

function blurbSection(book) {
  const blurb = details.has(book.id) ? (details.get(book.id) || {}).text : null;
  return `<section class="bp-section"><h3>Klappentext</h3><div id="book-popup-blurb" class="bp-blurb">${blurbHtml(blurb)}</div></section>`;
}

function blurbHtml(text) {
  if (text === null || text === undefined) return '<p class="muted">Wird geladen …</p>';
  if (!text) return '<p class="muted">Kein Klappentext gefunden.</p>';
  const long = text.length > 420;
  return `<div class="bp-blurb-text${long ? " folded" : ""}">${text.split("\n\n").map((part) => `<p>${esc(part)}</p>`).join("")}</div>`
    + (long ? '<button type="button" class="link-button bp-more" data-bp-more>mehr</button>' : "");
}

// ------------------------------------------------------------ friends, your reading, series, author, DNA

const SHELF_TEXT = { [READ]: "gelesen", [READING]: "liest gerade", [TO_READ]: "will es lesen", [DNF]: "abgebrochen" };

function friendsHtml(book) {
  const list = whoReadIt(book, friendData.friends());
  if (!list.length) return "";
  const rows = list.map(({ profile, book: theirs }) => {
    const when = isRead(theirs) && theirs.dateRead ? ` · ${formatDate(theirs.dateRead)}` : "";
    const stars = isRead(theirs) && theirs.rating ? ` <span class="star-icons">${"★".repeat(Math.round(theirs.rating))}</span>` : "";
    const tip = tips.recommendedTo(profile.id, book) ? ' · <span class="bp-your-tip">dein Tipp</span>' : "";
    return `<li><span class="avatar">${avatarHtml(profile)}</span><span><strong>${esc(profile.name)}</strong>`
      + `<small>${esc(SHELF_TEXT[theirs.shelf] || "")}${stars}${esc(when)}${tip}</small>${reviewHtml(theirs.review)}</span></li>`;
  }).join("");
  return `<section class="bp-section"><h3>Freund:innen</h3><ul class="bp-friends">${rows}</ul></section>`;
}

// How many days and pages a day for one book (only with a reading period of its own: start date or date added)
function bookPace(b) {
  if (!isRead(b) || !b.dateRead || !b.pages) return null;
  const period = readingPeriod(b);
  if (!period || !(b.dateStarted || (b.dateAdded && b.dateAdded <= b.dateRead))) return null;
  const days = daysBetween(period[0], period[1]) + 1;
  return { days, perDay: b.pages / days };
}

function yourReadingHtml(book) {
  const facts = [];
  if (book.dateStarted) facts.push(["Angefangen", formatDate(book.dateStarted)]);
  if (book.shelf === READING && book.dateStarted) facts.push(["Gerade dran", `seit ${num(daysBetween(book.dateStarted, today()) + 1)} Tagen`]);
  if (book.dateAdded && !book.dateStarted && book.shelf !== READ) facts.push(["Auf dem Regal seit", formatDate(book.dateAdded)]);
  if (book.readCount > 1) facts.push(["Gelesen", `${num(book.readCount)}-mal`]);
  const own = bookPace(book);
  if (own && book.dateStarted) {
    facts.push(["Gebraucht", own.days === 1 ? "1 Tag" : `${num(own.days)} Tage`]);
    const others = state.books.filter((b) => b.id !== book.id && b.dateStarted).map(bookPace).filter(Boolean).map((p) => p.perDay);
    const usual = others.length >= 5 ? median(others) : null;
    const compare = usual ? (own.perDay > usual * 1.15 ? "schneller als sonst" : own.perDay < usual / 1.15 ? "langsamer als sonst" : "so schnell wie sonst") : "";
    facts.push(["Seiten am Tag", `${num(Math.round(own.perDay))}${compare ? ` · ${compare} (${num(Math.round(usual))})` : ""}`]);
  }
  if (!facts.length) return "";
  return `<section class="bp-section"><h3>Dein Lesen</h3><dl class="bp-facts">${facts.map(([label, value]) => `<dt>${esc(label)}</dt><dd>${esc(value)}</dd>`).join("")}</dl></section>`;
}

// The other volumes of the series that you have (any shelf), in order
function seriesHtml(book) {
  const dna = dnaData.known();
  const series = seriesOf(book, dna[book.id]);
  if (!series || !series.n) return "";
  const lastName = (a) => String(a || "").trim().split(/\s+/).pop().toLowerCase();
  const volumes = state.books.filter((b) => lastName(b.author) === lastName(book.author))
    .map((b) => ({ b, s: seriesOf(b, dna[b.id]) }))
    .filter(({ s }) => s && s.n && sameSeries(s, series));
  // one order for the whole series (Narnia: by story or by publication, not both)
  consistentVolumes(volumes.map(({ b }) => ({ book: b, dna: dna[b.id] })))
    .forEach((n, i) => { if (n) volumes[i].s = { ...volumes[i].s, n }; });
  volumes.sort((x, y) => x.s.n - y.s.n);
  if (!volumes.some(({ b }) => b.id !== book.id)) return "";
  const mark = { [READ]: "✓", [READING]: "…", [DNF]: "×", [TO_READ]: "" };
  return `<section class="bp-section"><h3>Reihe${series.name ? ` · <span translate="no">${esc(series.name)}</span>` : ""}</h3><ul class="bp-volumes">`
    + volumes.map(({ b, s }) => `<li${b.id === book.id ? ' class="this"' : ` data-book-info="${esc(b.id)}"`}><span class="bp-vol-n">${esc(String(s.n))}</span>`
      + `<span translate="no">${esc(shownTitle(b))}</span><span class="bp-vol-mark">${mark[b.shelf] || ""}${b.rating ? ` <span class="star-icons">${"★".repeat(Math.round(b.rating))}</span>` : ""}</span></li>`).join("")
    + "</ul></section>";
}

function moreByAuthorHtml(book) {
  if (!book.author) return "";
  const rank = { [READ]: 0, [READING]: 1, [TO_READ]: 2, [DNF]: 3 };
  const more = state.books.filter((b) => b.id !== book.id && b.title !== book.title && sameAuthor(b.author, book.author))
    .sort((a, b) => (rank[a.shelf] ?? 4) - (rank[b.shelf] ?? 4) || (b.dateRead || "").localeCompare(a.dateRead || ""));
  if (!more.length) return "";
  return `<section class="bp-section"><h3>Mehr von <span translate="no">${esc(book.author)}</span> bei dir</h3><div class="shelf bp-shelf">`
    + more.slice(0, MORE_BY_AUTHOR).map((b) => `<figure class="shelf-item">${cover(b)}<figcaption><strong translate="no">${esc(shownTitle(b))}</strong>`
      + `<span>${esc(SHELF_TEXT[b.shelf] || "")}${b.rating ? ` · ${"★".repeat(Math.round(b.rating))}` : ""}</span></figcaption></figure>`).join("")
    + "</div></section>";
}

// What the book is like: the tags of the book DNA (genre, mood, form)
function dnaHtml(book) {
  const d = dnaData.known()[book.id];
  const tags = d && d.known !== false ? (d.tags || []).filter((t) => TAG_NAMES[t]) : [];
  if (!tags.length) return "";
  return `<section class="bp-section"><h3>So ist das Buch</h3><div class="bp-chips bp-tags">${tags.map((t) => `<span class="bp-chip">${esc(TAG_NAMES[t])}</span>`).join("")}</div></section>`;
}

// ------------------------------------------------------------ folded: book/audiobook, language, author, map

function detailsHtml(book) {
  const map = isRead(book) ? countriesFor(book) : null;
  return '<details class="bp-section bp-details"><summary>Details bearbeiten</summary>'
    + `<p class="note">Buch oder Hörbuch, Sprache, Autor:in${map ? " und Länder für die Weltkarte" : ""}. Meist erkennt die App das selbst.</p>`
    + choicesHtml(book) + authorFactsHtml(book, map) + (map ? settingHtml(book, map) : "")
    + '<p class="bp-delete"><button type="button" class="link-button danger" data-bp-delete>Buch löschen</button></p></details>';
}

// Switches book/audiobook, German/English
function choicesHtml(book) {
  const form = formatOf(book, settings.formats);
  const lang = languageInfo(book, settings.languages, state.books);
  const button = (kind, value, label, active) => `<button type="button" data-bp-${kind}="${value}"${active ? ' class="active"' : ""}>${label}</button>`;
  const langNote = lang.source === "own" ? SOURCE_TEXT.own : `automatisch: ${SOURCE_TEXT[lang.source]}`;
  return '<div class="bp-choices">'
    + `<div class="bp-choice"><span>Buch oder Hörbuch</span><div class="segmented">${button("format", "book", "Buch", form === "book")}${button("format", "audio", "Hörbuch", form === "audio")}</div></div>`
    + `<div class="bp-choice"><span>Sprache <small>${esc(langNote)}</small></span><div class="segmented">${Object.entries(LANGUAGES).map(([key, label]) => button("lang", key, label, lang.lang === key)).join("")}</div></div>`
    + bookSpotifyChoice(book)
    + "</div>";
}

// All countries to choose from. The names come with the map: null = being loaded, then the page is drawn again
function countriesFor(book) {
  if (worldLoaded()) return allCountries();
  loadWorld().then(() => { if (openId === book.id) draw(book); }).catch(() => {});
  return null;
}

// Setting for the map (only for read books): found automatically or set yourself. The origin: author_facts.js
// Choice "automatisch" = what the server found, "kein echter Ort" = deliberately empty (does not count as missing).
function settingHtml(book, all) {
  const found = places.known()[book.id];
  const place = placeOf(book.id, places.known(), settings.places) || { setting: [], settingOwn: false };
  const names = (codes) => codes.map(countryName).join(", ");
  const autoSetting = found ? (found.setting && found.setting.length ? names(found.setting) : "kein Land gefunden") : "noch nicht nachgeschlagen";
  const countries = all.map(([code, name]) => `<option value="${code}">${esc(name)}</option>`).join("");
  const select = (id, chosen, first, label) => `<select id="${id}" data-bp-place aria-label="${esc(label)}">${first}${countries}</select>`
    .replace(`value="${chosen}"`, `value="${chosen}" selected`);
  const first = select("bp-place-setting", place.settingOwn ? place.setting[0] || "none" : "auto",
    `<option value="auto">automatisch: ${esc(autoSetting)}</option><option value="none">kein echter Ort</option>`, "Handlungsort");
  const second = place.settingOwn && place.setting.length
    ? select("bp-place-setting2", place.setting[1] || "", '<option value="">kein zweites Land</option>', "Zweites Land")
    : "";
  return '<div class="bp-places">'
    + `<label class="bp-place"><span>Handlungsort <small>${place.settingOwn ? "von dir festgelegt" : "automatisch"}</small></span><span class="bp-place-selects">${first}${second}</span></label>`
    + "</div>";
}

function saveOrigin(value) {
  const own = { ...(settings.places[openId] || {}) };
  if (value === "auto") delete own.author;
  else own.author = value === "none" ? "" : value;
  savePlaces(own);
}

function saveSetting() {
  const own = { ...(settings.places[openId] || {}) };
  const first = el("bp-place-setting").value;
  const second = el("bp-place-setting2") ? el("bp-place-setting2").value : "";
  if (first === "auto") delete own.setting;
  else own.setting = first === "none" ? [] : [...new Set([first, second].filter(Boolean))];
  savePlaces(own);
}

// Your choices for the open book into settings.places
function savePlaces(own) {
  const next = { ...settings.places };
  if (Object.keys(own).length) next[openId] = own;
  else delete next[openId];
  settings.places = next;
  changed();
}

// After a change: recompute the books, redraw page and book page (the details stay open)
function changed() {
  saveSettings();
  rebuild();
  renderCurrentPage();
  const book = openId ? find(openId) : null;
  if (book) draw(book);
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
  if (openId === book.id) {   // no other book opened in the meantime
    const scroll = el("book-popup").scrollTop;
    draw(book);
    el("book-popup").scrollTop = scroll;
  }
}

export function setup() {
  // choices on the book page
  on("click", "#book-popup [data-bp-format]", (event, button) => {
    settings.formats[openId] = button.dataset.bpFormat;
    changed();
  });
  on("click", "#book-popup [data-bp-lang]", (event, button) => {
    settings.languages[openId] = button.dataset.bpLang;
    changed();
  });
  on("click", "#book-popup [data-bp-progress]", (event, button) => {
    closeBook();
    openProgress(button.dataset.bpProgress);
  });
  on("change", "#book-popup [data-bp-place]", saveSetting);
  on("change", "#book-popup [data-bp-origin]", (event, select) => saveOrigin(select.value));
  on("change", "#book-popup [data-bp-gender]", (event, select) => { if (saveAuthorGender(find(openId), select.value)) changed(); });
  on("click", "#book-popup [data-bp-author-reload]", async (event, button) => {
    button.disabled = true;
    button.textContent = "lädt …";
    try {
      await reloadAuthor(find(openId).author);
      changed();
    } catch {
      button.disabled = false;
      button.textContent = "nicht erreichbar, nochmal";
    }
  });
  on("click", "#book-popup [data-bp-more]", (event, button) => {
    button.previousElementSibling?.classList.remove("folded");
    button.remove();
  });
  // add in the app
  on("click", "#book-popup [data-bp-shelf]", (event, button) => {
    const book = find(openId);
    if (book) shelfHook(book, button.dataset.bpShelf);
    if (book) tips.onShelf(book);
    saveAppEntry({ shelf: button.dataset.bpShelf });
  });
  on("click", "#book-popup [data-bp-star]", (event, button) => tapStar(Number(button.dataset.bpStar)));
  on("change", "#book-popup [data-bp-date]", (event, input) => { if (input.value) saveAppEntry({ dateRead: input.value }); });
  on("change", "#book-popup [data-bp-start]", (event, input) => { if (input.value) saveStart(input.value); });
  on("click", "#book-popup [data-bp-owned]", (event, button) => {
    settings.owned = withOwned(settings.owned, find(openId), button.dataset.bpOwned);
    changed();
  });
  on("input", "#book-popup [data-bp-source]", (event, input) => tips.saveSource(find(openId), input.value));
  on("change", "#book-popup [data-bp-source]", (event, input) => {
    if (!input.isConnected) return;   // thrown out by a redraw while you type
    input.blur();
    renderCurrentPage();
    draw(find(openId));   // the full name of a profile, the book below
  });
  on("click", "#book-popup [data-bp-recommend]", () => tips.openRecommend(find(openId)));
  on("click", "#book-popup [data-bp-undated]", () => saveAppEntry({ shelf: READ, undated: true, dateRead: null }));
  on("click", "#book-popup [data-bp-delete]", () => {
    const book = find(openId);
    if (!book || !deleteBook(book)) return;
    renderCurrentPage();
    closeBook();
  });
  on("click", "#book-popup [data-bp-app-reset]", resetEntry);
  on("click", "#book-popup [data-bp-review]", () => editReview(true));
  on("click", "#book-popup [data-bp-review-cancel]", () => editReview(false));
  on("click", "#book-popup [data-bp-review-save]", saveReview);
  on("input", "#bp-review-text", (event, field) => { if (draft) draft.text = field.value; });
  setupReviews();
  document.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target || target.closest(IGNORE_INSIDE)) return;
    const item = target.closest("[data-book-info]");
    if (!item) return;
    const id = item.getAttribute("data-book-info");
    if (target.closest("#book-popup .bp-hero") || id === openId) return;   // the book itself: already open
    openBook(id);
  });
  el("book-popup-close").addEventListener("click", back);
  // Escape (or the system closing it): the page is gone, so is its history entry
  el("book-popup").addEventListener("close", () => {
    trail.length = 0;
    openId = null;
    if (pushed) {
      pushed = false;
      if (history.state && history.state.bookPage) history.back();
    }
  });
  // back gesture / back button of the browser
  window.addEventListener("popstate", () => {
    if (!pushed) return;
    pushed = false;
    if (el("book-popup").open) el("book-popup").close();
  });
}
