// Settings → Deine Bücher: every book of yours in one table, sortable by each column, everything can be changed right
// there or deleted. Below it the deleted books, to bring back.
//
// Where a change goes: shelf, stars and read date into settings.app_books (like on the book page, wins over Goodreads),
// the start date into settings.start_dates, book/audiobook and language into settings.formats / languages, title,
// author, pages and year into settings.book_edits (stats/own_books.js). An emptied field goes back to the original.
// deleteBook() is also used by the book page (ui/book_popup.js).

import { READ, titleKey } from "../data/books.js";
import { formatDate, today } from "../data/dates.js";
import { SHELVES, bookAppKey, setAppBook } from "../stats/app_books.js";
import { FORMATS, formatOf } from "../stats/formats.js";
import { LANGUAGES, detectLanguages } from "../stats/languages.js";
import { DESCENDING_FIRST, editBook, hideBook, restoreBook, tableRows } from "../stats/own_books.js";
import { t } from "../i18n.js";
import { rebuild } from "./book_data.js";
import { el, esc, num, on, setHtml, setText, show } from "./dom.js";
import { currentBooks } from "./forecasts.js";
import { saveSettings, settings, state } from "./state.js";
import { shownTitle } from "./titles.js";

const PAGE_SIZE = 50;
const COLUMNS = [["title", "Titel"], ["author", "Autor:in"], ["shelf", "Regal"], ["rating", "Sterne"], ["dateRead", "Gelesen am"],
  ["dateStarted", "Angefangen"], ["pages", "Seiten"], ["year", "Jahr"], ["format", "Format"], ["language", "Sprache"]];
const view = { query: "", shelf: "", sort: "dateRead", descending: true, limit: PAGE_SIZE };

// Your books as the app shows them, the ones you are reading with their live data
function books() {
  const current = new Map(currentBooks().map((b) => [b.id, b]));
  const list = state.books.map((b) => current.get(b.id) || b);
  const ids = new Set(list.map((b) => b.id));
  return [...list, ...[...current.values()].filter((b) => !ids.has(b.id))];
}

const known = (value) => (value in FORMATS || value in LANGUAGES ? value : "");   // "open" = not known

function rows() {
  const all = books();
  const languages = detectLanguages(all, settings.languages);
  return all.map((book) => ({
    book, title: shownTitle(book), author: book.author || "", shelfOrder: SHELVES.findIndex(([key]) => key === book.shelf),
    format: known(formatOf(book, settings.formats)), language: known((languages[book.id] || {}).lang),
  }));
}

const options = (list, chosen) => list.map(([value, label]) => `<option value="${esc(value)}"${String(value) === String(chosen ?? "") ? " selected" : ""}>${esc(label)}</option>`).join("");
const STARS = [["", "–"], ...Array.from({ length: 9 }, (_, i) => 5 - i / 2).map((n) => [n, `${num(n, n % 1 ? 1 : 0)} ★`])];

function rowHtml({ book, title, author, format, language }) {
  const field = (name, input) => `<td data-label="${name}">${input}</td>`;
  const input = (name, type, value, label, extra = "") => field(name, `<input type="${type}" data-own="${name}" value="${esc(value ?? "")}" aria-label="${label}"${extra}>`);
  const select = (name, list, value, label) => field(name, `<select data-own="${name}" aria-label="${label}">${options(list, value)}</select>`);
  const stars = STARS.some(([n]) => n === (book.rating ?? "")) ? STARS : [...STARS, [book.rating, `${num(book.rating, 2)} ★`]];
  return `<tr data-own-id="${esc(book.id)}">`
    + input("title", "text", title, "Titel", ' translate="no"')
    + input("author", "text", author, "Autor:in", ' translate="no"')
    + select("shelf", SHELVES, book.shelf, "Regal")
    + select("rating", stars, book.rating ?? "", "Sterne")
    + (book.shelf === READ ? input("dateRead", "date", book.dateRead, "Gelesen am", ` max="${today()}"`) : field("dateRead", ""))
    + input("dateStarted", "date", book.dateStarted, "Angefangen", ` max="${today()}"`)
    + input("pages", "number", book.pages, "Seiten", ' min="1" inputmode="numeric"')
    + input("year", "number", book.year, "Jahr")
    + select("format", [["", "–"], ...Object.entries(FORMATS)], format, "Format")
    + select("language", [["", "–"], ...Object.entries(LANGUAGES)], language, "Sprache")
    + '<td><button type="button" class="link-button danger" data-own-delete>Löschen</button></td></tr>';
}

function draw() {
  setHtml("own-books-head", COLUMNS.map(([key, label]) => `<th aria-sort="${view.sort === key ? (view.descending ? "descending" : "ascending") : "none"}">`
    + `<button type="button" data-own-sort="${key}">${label}<i aria-hidden="true">${view.sort === key ? (view.descending ? "↓" : "↑") : ""}</i></button></th>`).join("") + "<th></th>");
  const found = tableRows(rows(), view);
  setText("own-books-count", `${num(found.length)} ${found.length === 1 ? "Buch" : "Bücher"}`);
  setHtml("own-books-rows", found.slice(0, view.limit).map(rowHtml).join(""));
  show("own-books-more", found.length > view.limit);
  drawDeleted();
}

function drawDeleted() {
  const list = Object.entries(settings.hidden_books || {}).sort((a, b) => (b[1].day || "").localeCompare(a[1].day || ""));
  show("own-books-deleted", list.length > 0);
  setHtml("own-books-deleted-list", list.map(([id, b]) => `<li><span><strong translate="no">${esc(b.title)}</strong>`
    + `<small><span translate="no">${esc(b.author)}</span>${b.day ? ` · <span>gelöscht am ${formatDate(b.day)}</span>` : ""}</small></span>`
    + `<button type="button" class="pill" data-own-restore="${esc(id)}">Zurückholen</button></li>`).join(""));
}

export function open() {
  view.limit = PAGE_SIZE;
  setHtml("own-books-shelf", options([["", "Alle Regale"], ...SHELVES], view.shelf));
  draw();
}

// ------------------------------------------------------------ changes

function change(book, field, value) {
  const day = today();
  if (field === "shelf") settings.app_books = setAppBook(settings.app_books, book, { shelf: value }, day);
  else if (field === "rating") settings.app_books = setAppBook(settings.app_books, book, { rating: Number(value) || null }, day);
  else if (field === "dateRead") {
    settings.app_books = setAppBook(settings.app_books, book, value ? { shelf: READ, dateRead: value } : { shelf: READ, undated: true, dateRead: null }, day);
  } else if (field === "dateStarted") {
    const starts = { ...(settings.start_dates || {}) };
    if (value) starts[titleKey(book.title)] = value;
    else delete starts[titleKey(book.title)];
    settings.start_dates = starts;
  } else if (field === "format" || field === "language") {
    const map = settings[field === "format" ? "formats" : "languages"];
    if (value) map[book.id] = value;
    else delete map[book.id];
  } else settings.book_edits = editBook(settings.book_edits, book, field, value);
  saveSettings();
  rebuild();
}

// The row stays where it is after a change (sorting again would make it jump away), and so does the cursor: with the
// tab key you are already in the next field when this runs
function redrawRow(tr, before) {
  const list = rows();
  const row = list.find((r) => r.book.id === before.id) || list.find((r) => bookAppKey(r.book) === bookAppKey(before));
  if (!row) { draw(); return; }
  const field = tr.contains(document.activeElement) ? document.activeElement.dataset.own : "";
  const fresh = document.createElement("tbody");
  fresh.innerHTML = rowHtml(row);
  const next = fresh.firstElementChild;
  tr.replaceWith(next);
  const input = field && next.querySelector(`[data-own="${field}"]`);
  if (input) input.focus();
}

// Asks first. → true when deleted
export function deleteBook(book) {
  if (!confirm(t(`„${shownTitle(book)}“ löschen? Das Buch verschwindet überall in captra, auch nach einem neuen Import. Unter Einstellungen → Deine Bücher holst du es zurück.`))) return false;
  settings.hidden_books = hideBook(settings.hidden_books, book, shownTitle(book), today());
  saveSettings();
  rebuild();
  return true;
}

export function setup() {
  const find = (tr) => books().find((b) => b.id === tr.dataset.ownId);
  on("input", "#own-books-search", (event, input) => { view.query = input.value; view.limit = PAGE_SIZE; draw(); });
  on("change", "#own-books-shelf", (event, select) => { view.shelf = select.value; view.limit = PAGE_SIZE; draw(); });
  on("click", "#own-books-more", () => { view.limit += PAGE_SIZE; draw(); });
  on("click", "[data-own-sort]", (event, button) => {
    const key = button.dataset.ownSort;
    if (view.sort === key) view.descending = !view.descending;
    else Object.assign(view, { sort: key, descending: DESCENDING_FIRST.has(key) });
    draw();
  });
  on("change", "#own-books-rows [data-own]", (event, input) => {
    const tr = input.closest("tr");
    const book = find(tr);
    if (!book) return;
    if (input.type === "date" && input.value && input.value > today()) input.value = today();
    change(book, input.dataset.own, input.value);
    setTimeout(() => redrawRow(tr, book), 0);   // after the cursor has moved on
  });
  on("click", "[data-own-delete]", (event, button) => {
    const book = find(button.closest("tr"));
    if (book && deleteBook(book)) draw();
  });
  on("click", "[data-own-restore]", (event, button) => {
    settings.hidden_books = restoreBook(settings.hidden_books, button.dataset.ownRestore);
    saveSettings();
    rebuild();
    draw();
  });
}
