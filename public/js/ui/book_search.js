// Search books – search field at the top of the page Vorschläge.
//
// Typing searches after a short pause at /api/search (server/search.js: Hardcover, otherwise Open Library).
// The hits appear as a row of covers; tapping opens the book window, where you can put the book on a
// shelf and rate it under "In der App eintragen" (ui/book_popup.js, stats/app_books.js).
// Already yours (export or app)? Then your own book opens with all its info.
//
//   - Your own books are searched too (title or author), right while typing: row "Bei dir".
//   - The recent searches are remembered (settings.search_recent, the same on all devices). Tapping the empty
//     search field shows them: tap searches again, x removes. A search is remembered when you press Enter
//     or tap a hit.

import { shortTitle } from "../data/books.js";
import { appKey } from "../stats/app_books.js";
import { findMine, remember } from "../stats/search_mine.js";
import { addOtherBooks } from "./book_popup.js";
import { cover } from "./covers.js";
import { el, esc, on } from "./dom.js";
import { saveSettings, settings, state } from "./state.js";

const PAUSE_MS = 450;
let timer = null;
let asked = "";

const searchId = (b) => `search:${appKey(b.title, b.author)}`;

function rememberNow(q) {
  settings.search_recent = remember(settings.search_recent, q);
  saveSettings();
}

function showRecent(visible) {
  const box = el("book-search-recent");
  const list = settings.search_recent || [];
  box.hidden = !visible || !list.length;
  box.innerHTML = list.map((q, i) => `<li><button type="button" class="search-again" data-search-again="${i}">${esc(q)}</button>`
    + `<button type="button" class="search-forget" data-search-forget="${i}" aria-label="„${esc(q)}“ entfernen">×</button></li>`).join("");
}

function showMine(books) {
  const list = el("book-search-mine");
  el("book-search-mine-head").hidden = !books.length;
  list.hidden = !books.length;
  list.innerHTML = books.map((b) => `<li class="recs-tile" title="${esc(`${b.title} von ${b.author}`)}" data-book-info="${esc(b.id)}">${cover(b)}`
    + `<span class="search-caption" translate="no">${esc(shortTitle(b))}<small>${esc(b.author || "")}</small></span></li>`).join("");
}

function show(note, books) {
  const noteBox = el("book-search-note");
  const list = el("book-search-results");
  noteBox.hidden = !note;
  noteBox.textContent = note || "";
  el("book-search-online-head").hidden = !note && !books.length;
  list.hidden = !books.length;
  list.innerHTML = books.map((b) => {
    const mine = state.books.find((own) => appKey(own.title, own.author) === appKey(b.title, b.author));
    const book = mine || { ...b, id: searchId(b) };
    const badge = mine ? '<span class="recs-tile-badge">bei dir</span>' : "";
    return `<li class="recs-tile" title="${esc(`${b.title} von ${b.author}`)}" data-book-info="${esc(book.id)}">${cover(book)}${badge}`
      + `<span class="search-caption" translate="no">${esc(b.title)}<small>${esc([b.author, b.year].filter(Boolean).join(", "))}</small></span></li>`;
  }).join("");
}

async function search(q) {
  asked = q;
  show("Suche …", []);
  let result;
  try {
    const response = await fetch(`/api/search?${new URLSearchParams({ q })}`);
    result = response.ok ? await response.json() : { books: [], error: `Server antwortet mit ${response.status}` };
  } catch (error) {
    result = { books: [], error: error.message };
  }
  if (asked !== q) return;   // inzwischen weitergetippt
  const books = result.books || [];
  addOtherBooks(books.map((b) => ({ ...b, id: searchId(b), shelf: "", origin: `Suche (${b.source})`,
    hc: b.ratings ? { rating: b.rating, ratings: b.ratings } : null })));
  if (!books.length) show(result.error ? `Suche gerade nicht möglich: ${result.error}` : "Online nichts gefunden.", []);
  else show("", books);
}

function run(q, now = false) {
  clearTimeout(timer);
  if (q.length < 2) { asked = ""; showMine([]); show("", []); showRecent(document.activeElement === el("book-search-input")); return; }
  showRecent(false);
  showMine(findMine(state.books, q));
  if (now) search(q);
  else timer = setTimeout(() => search(q), PAUSE_MS);
}

export function setup() {
  const input = el("book-search-input");
  if (!input) return;
  input.addEventListener("input", () => run(input.value.trim()));
  input.addEventListener("focus", () => { if (input.value.trim().length < 2) showRecent(true); });
  input.addEventListener("blur", () => setTimeout(() => { if (input.value.trim().length < 2) showRecent(false); }, 200));
  input.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    const q = input.value.trim();
    if (q.length >= 2) { rememberNow(q); run(q, true); }
    input.blur();
  });
  // pointerdown instead of click: otherwise leaving the search field closes the list before the click arrives
  on("pointerdown", "[data-search-again]", (event, btn) => {
    event.preventDefault();
    const q = (settings.search_recent || [])[Number(btn.dataset.searchAgain)];
    if (!q) return;
    input.value = q;
    rememberNow(q);
    run(q, true);
  });
  on("pointerdown", "[data-search-forget]", (event, btn) => {
    event.preventDefault();
    const list = [...(settings.search_recent || [])];
    list.splice(Number(btn.dataset.searchForget), 1);
    settings.search_recent = list;
    saveSettings();
    showRecent(true);
  });
  // a hit was tapped: remember this search
  on("click", "#book-search [data-book-info]", () => rememberNow(input.value));
}
