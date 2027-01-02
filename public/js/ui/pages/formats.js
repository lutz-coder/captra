// Page "Buch oder Hörbuch?" (via Einstellungen): go through all read books and set
// whether you read them as a book or an audiobook (stored in settings.formats).
// Two views: sorting game and list. The summary is in Verlauf ("Gelesen / gehört").
// The forecast for "Gerade lese ich" uses it too: audiobooks have their own pace.
//
// The same page also sorts the language (view "language", opened via Entdecken → Sprachen).
// Then: left German, right English, stored in settings.languages. The game shows only books whose language
// the app does not detect itself (stats/languages.js); in the list you can change any language.
// And what you own of the books you want to read (view "owned", from the page behind "Will ich lesen"): left no, right yes,
// stored in settings.owned (stats/owned.js). Only books not answered yet come up.

import { bookAppKey } from "../../stats/app_books.js";
import { OWNED, ownedOf, wantedBooks } from "../../stats/owned.js";
import { READING, TO_READ, isRead } from "../../data/books.js";
import { shownTitle } from "../titles.js";
import { formatDate, yearOf } from "../../data/dates.js";
import { FORMATS, OPEN, formatOf, relevantBooks } from "../../stats/formats.js";
import { ID_PREFIX as READO_PREFIX } from "../../data/reado.js";
import { LANGUAGES, languageInfo } from "../../stats/languages.js";
import { cover } from "../covers.js";
import { el, esc, num, on, setHtml, setText, show, stars } from "../dom.js";
import { merged } from "../live.js";
import { backName, register } from "../router.js";
import { saveSettings, settings, state } from "../state.js";
import { setupSwipe } from "../swipe.js";
import { t } from "../../i18n.js";

const PAGE_SIZE = 60;
// small symbols: open book and headphones
const ICONS = {
  book: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5.5c3-1.3 6-1.3 9 .8 3-2.1 6-2.1 9-.8V19c-3-1.3-6-1.3-9 .8-3-2.1-6-2.1-9-.8z"/><path d="M12 6.3v13.5"/></svg>',
  audio: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3" y="14" width="4.5" height="6.5" rx="1.8"/><rect x="16.5" y="14" width="4.5" height="6.5" rx="1.8"/></svg>',
};
const CHEERS = { 5: "Fünf geschafft, läuft!", 10: "Zehn Bücher sortiert. Weiter so!", 25: "25! Du bist im Flow.",
  50: "50 Bücher. Respekt.", 100: "100! Dein Regal dankt dir.", 200: "200 Bücher. Unaufhaltsam." };

// what is being sorted. The page's view decides (state.view "language" = language, otherwise book/audiobook).
const LANG_ICON = (code) => `<svg viewBox="0 0 24 24" aria-hidden="true"><text x="12" y="16" text-anchor="middle" font-size="11" font-weight="700" fill="currentColor" stroke="none">${code}</text></svg>`;
const HOME = '<path d="M4 11.5 12 5l8 6.5"/><path d="M6.5 10v9h11v-9"/>';
const KINDS = {
  format: {
    values: FORMATS, store: () => settings.formats, icons: ICONS,
    valueOf: (b) => formatOf(b, settings.formats),
    title: "Buch oder Hörbuch?",
    lead: "Gelesen oder gehört? Goodreads kennt nur die gewählte Ausgabe.",
    kpi: ["als Buch", "als Hörbuch"], back: "Buch & Hörbuch",
    hintDesk: "← Buch · → Hörbuch · ↓ später · Z rückgängig", hintTouch: "Nach links wischen für Buch, nach rechts für Hörbuch",
    done: (c) => `${num(c.book)} gelesen · ${num(c.audio)} gehört`,
  },
  language: {
    values: LANGUAGES, store: () => settings.languages, icons: { de: LANG_ICON("DE"), en: LANG_ICON("EN") },
    valueOf: (b) => languageInfo(b, settings.languages, state.books).lang,
    title: "Deutsch oder Englisch?",
    lead: "Nur Bücher, deren Sprache die App nicht selbst erkennt (ISBN, Titel, Autor:in).",
    kpi: ["auf Deutsch", "auf Englisch"], back: "Sprachen",
    hintDesk: "← Deutsch · → Englisch · ↓ später · Z rückgängig", hintTouch: "Nach links wischen für Deutsch, nach rechts für Englisch",
    done: (c) => `${num(c.de)} auf Deutsch · ${num(c.en)} auf Englisch`,
  },
  owned: {
    values: OWNED, store: () => settings.owned, keyOf: bookAppKey, books: () => wantedBooks(state.books),
    icons: { no: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12"/><path d="M18 6 6 18"/></svg>', yes: `<svg viewBox="0 0 24 24" aria-hidden="true">${HOME}</svg>` },
    valueOf: (b) => ownedOf(b, settings.owned) || OPEN,
    title: "Hast du es schon zu Hause?",
    lead: "Die Bücher, die du lesen willst.",
    kpi: ["hab ich nicht", "hab ich"], back: "Will ich lesen",
    hintDesk: "← Hab ich nicht · → Hab ich · ↓ später · Z rückgängig", hintTouch: "Nach rechts wischen, wenn du es hast, sonst nach links",
    done: (c) => `${num(c.yes)} zu Hause · ${num(c.no)} nicht`,
  },
};
const kind = () => KINDS[state.view] || KINDS.format;
// under which key the answer of a book is stored
const keyOf = (b) => (kind().keyOf || ((x) => x.id))(b);
const keysOf = () => Object.keys(kind().values);

function counts(books) {
  const c = { open: 0 };
  for (const key of keysOf()) c[key] = 0;
  for (const b of books) c[kind().valueOf(b)] = (c[kind().valueOf(b)] || 0) + 1;
  return c;
}

// like filterBooks in stats/formats.js, only for the thing being sorted
function filtered(books, which = "all", year = "", query = "") {
  const q = query.trim().toLowerCase();
  return books.filter((b) => {
    if (which === "review") { if (!b.review) return false; }
    else if (which !== "all" && kind().valueOf(b) !== which) return false;
    if (year === "reading" && b.shelf !== READING) return false;
    if (/^\d+$/.test(year) && !(b.dateRead && yearOf(b.dateRead) === Number(year))) return false;
    if (q && ![b.title, b.author, b.review].some((t) => (t || "").toLowerCase().includes(q))) return false;
    return true;
  });
}

const view = { limit: PAGE_SIZE, query: "" };
// Sorting game: skipped books, history for undo, how many in this round
const game = { skipped: [], history: [], done: 0 };

// Read and currently read books, plus newly started ones from the live shelf
function allBooks() {
  if (kind().books) return kind().books();
  const live = merged();
  return relevantBooks([...state.books, ...(live ? live.new : [])]);
}

// books you want to read have no year
const yearNow = () => (kind().books ? "" : settings.books_year);
const visible = () => filtered(allBooks(), settings.books_filter, yearNow(), view.query);
// like gameQueue in stats/formats.js: all open books (in the order of allBooks), skipped ones at the end
function queue() {
  const open = allBooks().filter((b) => kind().valueOf(b) === OPEN);
  const later = new Map(game.skipped.map((id, i) => [id, i]));
  return open.map((b, i) => [later.has(b.id) ? later.get(b.id) : -1, i, b])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(([, , b]) => b);
}

function choose(choice) {
  if (choice === "undo") {
    const last = game.history.pop();
    if (!last) return;
    const [id, what] = last;
    if (what === "skip") game.skipped = game.skipped.filter((x) => x !== id);
    else {
      delete kind().store()[what];
      game.done = Math.max(0, game.done - 1);
      saveSettings();
    }
    renderGame("Zurückgeholt.");
    return;
  }
  const next = queue()[0];
  if (!next) return;
  if (choice === "skip") {
    game.skipped = [...game.skipped.filter((x) => x !== next.id), next.id];
    game.history.push([next.id, "skip"]);
    renderGame();
    return;
  }
  kind().store()[keyOf(next)] = choice === "left" ? keysOf()[0] : keysOf()[1];
  saveSettings();
  game.history.push([next.id, keyOf(next)]);
  game.done += 1;
  renderGame(CHEERS[game.done] || "");
}

export function setup() {
  setupSwipe(choose);
  on("click", "#books-mode [data-mode]", (event, button) => {
    settings.books_mode = button.dataset.mode;
    saveSettings();
    render();
  });
  on("change", "#books-filter", (event) => {
    settings.books_filter = event.target.value;
    saveSettings();
    view.limit = PAGE_SIZE;
    render();
  });
  on("change", "#books-year", (event) => {
    settings.books_year = event.target.value;
    saveSettings();
    view.limit = PAGE_SIZE;
    render();
  });
  on("input", "#books-search", (event) => {
    view.query = event.target.value;
    view.limit = PAGE_SIZE;
    renderList();
  });
  on("click", "#books-more", () => {
    view.limit += PAGE_SIZE;
    renderList();
  });
  on("click", "#books-list .review", (event, review) => review.classList.toggle("open"));
  // A format button in a row. Tapping again removes the choice.
  on("click", "#books-list [data-format]", (event, button) => {
    const id = button.dataset.book;
    const value = button.dataset.format;
    const store = kind().store();
    const book = allBooks().find((x) => x.id === id);
    const key = book ? keyOf(book) : id;
    if (store[key] === value) delete store[key];
    else store[key] = value;
    saveSettings();
    for (const b of button.closest("li").querySelectorAll("[data-format]")) b.classList.toggle("on", Boolean(book) && kind().valueOf(book) === b.dataset.format);
    renderCounts();
  });
  on("click", "#books-bulk [data-bulk]", (event, button) => {
    const value = button.dataset.bulk;
    const targets = visible().filter((b) => kind().valueOf(b) === OPEN);
    if (!confirm(t(`${targets.length} Bücher ohne Angabe als „${kind().values[value]}“ festlegen?`))) return;
    for (const b of targets) kind().store()[keyOf(b)] = value;
    saveSettings();
    render();
  });
}

function yearOptions() {
  const books = allBooks();
  const years = [...new Set(books.filter((b) => b.dateRead).map((b) => yearOf(b.dateRead)))].sort((a, b) => b - a);
  const options = [["", "alle Jahre"]];
  if (books.some((b) => b.shelf === READING)) options.push(["reading", "gerade dabei"]);
  return [...options, ...years.map((y) => [String(y), String(y)])];
}

function renderCounts() {
  const c = counts(filtered(allBooks(), "all", yearNow()));
  const [a, b] = keysOf();
  setText("fmt-book", num(c[a]));
  setText("fmt-audio", num(c[b]));
  setText("fmt-open", num(c.open));
}

// where the edition comes from: the Goodreads export or the Reado file (data/reado.js)
const sourceOf = (b) => (String(b.id).startsWith(READO_PREFIX) ? "Reado" : "Goodreads");

const whenRead = (b) => (b.dateRead ? formatDate(b.dateRead) : isRead(b) ? "ohne Datum" : b.shelf === TO_READ ? (b.pages ? `${num(b.pages)} Seiten` : "") : "liest du gerade");

function row(b) {
  const chosen = kind().valueOf(b);
  const binding = b.binding && !kind().books ? ` · ${sourceOf(b)}: ${esc(b.binding)}` : "";
  const buttons = Object.entries(kind().values).map(([key, label]) =>
    `<button class="${chosen === key ? "on" : ""}" data-book="${esc(b.id)}" data-format="${key}" title="${label}">${kind().icons[key]}<span>${label}</span></button>`).join("");
  const rating = b.rating ? ` · <em class="stars">${stars(b.rating)}</em>` : "";
  const review = b.review ? `<q class="review" title="Klicken zum Aufklappen">${esc(b.review)}</q>` : "";
  return `<li data-book-info="${esc(b.id)}">${cover(b, "small")}<div class="format-info"><strong translate="no">${esc(shownTitle(b))}</strong>`
    + `<span>${esc(b.author)}${rating}</span><small>${whenRead(b)}${binding}</small>${review}</div>`
    + `<div class="format-choice">${buttons}</div></li>`;
}

function renderList() {
  const books = visible();
  const shown = books.slice(0, view.limit);
  setHtml("books-list", books.length ? shown.map(row).join("") : '<li class="format-empty">Keine Bücher für diese Auswahl.</li>');
  const more = el("books-more");
  more.hidden = books.length <= shown.length;
  more.textContent = `Mehr anzeigen (${num(books.length - shown.length)} weitere)`;
  const open = books.filter((b) => kind().valueOf(b) === OPEN).length;
  show("books-bulk", open > 0);
  setText("books-bulk-text", `Alle ${num(open)} ohne Angabe in dieser Auswahl festlegen als:`);
}

// A card in the stack. Only the top one has content and can be swiped.
function card(b, top) {
  if (!top) return '<div class="g-card back"></div>';
  const facts = [b.dateRead ? `gelesen am ${formatDate(b.dateRead)}` : isRead(b) || b.shelf === TO_READ ? "" : "liest du gerade", b.pages ? `${num(b.pages)} Seiten` : ""];
  return `<div id="swipe-card" class="g-card" data-book="${esc(b.id)}">`
    + `<b class="stamp stamp-book">${esc(Object.values(kind().values)[0])}</b><b class="stamp stamp-audio">${esc(Object.values(kind().values)[1])}</b>`
    + `${cover(b)}<strong translate="no">${esc(shownTitle(b))}</strong><span>${esc(b.author)}</span>`
    + `<small>${facts.filter(Boolean).join(" · ")}</small>${b.rating ? `<em class="stars">${stars(b.rating)}</em>` : ""}`
    + `${b.review ? `<q>${esc(b.review)}</q>` : ""}${b.binding && !kind().books ? `<small class="g-binding">${sourceOf(b)}-Ausgabe: ${esc(b.binding)}</small>` : ""}</div>`;
}

function renderGame(cheer = "") {
  const q = queue();
  const total = allBooks().length;
  const done = total - q.length;
  setText("game-progress-text", `${num(done)} von ${num(total)} sortiert · noch ${num(q.length)}`);
  el("game-progress-bar").style.width = `${total ? ((100 * done) / total).toFixed(1) : 0}%`;
  setText("game-cheer", cheer);
  renderCounts();
  show("game-buttons", q.length > 0);
  if (!q.length) {
    const c = counts(allBooks());
    const icons = Object.values(kind().icons).join("");
    setHtml("game-stack", `<div class="g-done"><span class="g-done-icon">${icons}</span><strong>Alles sortiert!</strong>`
      + `<span>${kind().done(c)}</span></div>`);
    return;
  }
  // back ones first, so the top card comes last in the HTML
  setHtml("game-stack", q.slice(0, 3).map((b, i) => [b, i]).reverse().map(([b, i]) => card(b, i === 0)).join(""));
}

// Texts and buttons of the page to match the thing (book/audiobook or language)
function renderTexts() {
  const k = kind();
  const page = el("page-formats");
  const [a, b] = keysOf();
  page.querySelector("h1").textContent = k.title;
  page.querySelector(".lead").textContent = k.lead;
  const back = page.querySelector(".view-back span");
  if (back) back.textContent = backName() || k.back;
  el("fmt-book").nextElementSibling.textContent = k.kpi[0];
  el("fmt-audio").nextElementSibling.textContent = k.kpi[1];
  const left = page.querySelector('[data-swipe="left"]');
  const right = page.querySelector('[data-swipe="right"]');
  left.innerHTML = `${k.icons[a]}<span>${esc(k.values[a])}</span>`;
  right.innerHTML = `${k.icons[b]}<span>${esc(k.values[b])}</span>`;
  left.title = `${k.values[a]} (Pfeil links)`;
  right.title = `${k.values[b]} (Pfeil rechts)`;
  page.querySelector(".hint-desk").textContent = k.hintDesk;
  page.querySelector(".hint-touch").textContent = k.hintTouch;
  const filter = el("books-filter");
  filter.innerHTML = [["all", "alle"], ["open", "noch offen"], [a, k.kpi[0]], [b, k.kpi[1]], ["review", "mit Rezension"]]
    .map(([v, label]) => `<option value="${v}">${esc(label)}</option>`).join("");
  if (!["all", "open", a, b, "review"].includes(settings.books_filter)) settings.books_filter = "all";
  const bulk = el("books-bulk").querySelectorAll("[data-bulk]");
  bulk[0].dataset.bulk = a; bulk[0].textContent = k.values[a];
  bulk[1].dataset.bulk = b; bulk[1].textContent = k.values[b];
}

let lastKind = null;
function render() {
  // start over when switching between book/audiobook and language (skipped, undo)
  if (lastKind !== kind()) { game.skipped = []; game.history = []; game.done = 0; lastKind = kind(); }
  renderTexts();
  const mode = ["game", "list"].includes(settings.books_mode) ? settings.books_mode : "game";
  for (const button of el("books-mode").querySelectorAll("[data-mode]")) button.classList.toggle("active", button.dataset.mode === mode);
  show("game", mode === "game");
  show("list-mode", mode === "list");
  renderCounts();
  if (mode === "game") {
    renderGame();
    return;
  }
  const options = yearOptions();
  el("books-year").closest(".field").hidden = Boolean(kind().books);
  if (!kind().books && !options.some(([v]) => v === settings.books_year)) settings.books_year = "";
  el("books-year").innerHTML = options.map(([v, label]) => `<option value="${v}">${label}</option>`).join("");
  el("books-year").value = yearNow();
  el("books-filter").value = settings.books_filter;
  el("books-search").value = view.query;
  renderList();
}

register("formats", render);
