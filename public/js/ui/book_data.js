// The books: load, cache, import.
//
// The books are in the database at Cloudflare (table books, server/books.js),
// not as a whole export in the browser. This is how it runs:
//   1. On start the app shows the copy from last time right away (device storage, not synced).
//   2. At the same time it asks the server for the newest state. If it is newer, the books are reloaded.
//   3. When you import an export, the server matches it with the table: new books are added,
//      changed ones updated, vanished ones removed. What you set yourself
//      (book/audiobook, added read dates) is in the settings and is kept.
//   4. The state is announced via sync (books_stand), your other devices then reload.
//
// Moving from the old format: if the old export (goodreads_csv) is still in the browser but the
// database is empty, the app sends it to the server once. The old export stays as a backup.

import { shortTitle, withoutEdition } from "../data/books.js";
import { oneEditionPerWork } from "../data/editions.js";
import { parseGoodreadsCsv } from "../data/csv.js";
import { readArchive } from "../data/gdpr.js";
import { isReadoFile, parseReado } from "../data/reado.js";
import { today } from "../data/dates.js";
import { applyAppBooks, savedOnShelf } from "../stats/app_books.js";
import { withKnownAuthors } from "../stats/live_shelf.js";
import { applyReadDates } from "../stats/corrections.js";
import { apply as applyGdpr } from "../stats/gdpr.js";
import { withEdits, withoutHidden } from "../stats/own_books.js";
import { withFirstYear } from "../stats/series.js";
import * as live from "./live.js";
import * as log from "./log.js";
import {
  BOOKS_UPDATED_KEY, OLD_CSV_KEY, OLD_CSV_SOURCE_KEY, OLD_GDPR_KEY, currentProfile, load, loadGlobal, save, saveLocal,
} from "./storage.js";
import { canEdit } from "./access.js";
import { saveSettings, settings, state } from "./state.js";
import { request } from "./sync.js";

const cacheKey = (profile) => `lesestatistik_cache:${profile}`;

// Recompute the books with all additions (after every change to books or settings)
export function rebuild() {
  let books = oneEditionPerWork(applyGdpr(state.exportBooks, state.gdpr));   // two editions of one book = one book
  books = live.applyStarts(books);
  books = applyReadDates(books, settings.read_dates);
  books = live.applyFinished(books);   // also without an export: a profile with only the Goodreads link (4.14)
  books = live.applyShelves(books);     // "did-not-finish", "to-read", "favorites"
  const before = books;
  books = applyAppBooks(books, settings.app_books);   // what you add in the app wins over Goodreads
  // "Gemerkt" from before 4.5 moves to "Will ich lesen" (only with the export loaded: an app entry would win over it)
  if (state.exportBooks.length && canEdit(currentProfile())) {
    const moved = savedOnShelf(settings.app_books, settings.rec_feedback, books, today());
    if (moved.changed) {
      settings.app_books = moved.appBooks;
      settings.rec_feedback = moved.feedback;
      saveSettings();
      books = applyAppBooks(before, settings.app_books);
    }
  }
  books = withKnownAuthors(books, settings.live_info);
  // always the year of first publication (stats/series.js firstYear, AI lookup from ui/series.js)
  // last: books you deleted and your corrections (stats/own_books.js; settings → "Deine Bücher")
  state.allBooks = books;
  state.books = withEdits(withoutHidden(books, settings.hidden_books).map(withFirstYear), settings.book_edits, books)
    .map(withoutEdition);   // without "(German Edition)"
}

function take(data) {
  state.exportBooks = data.books || [];
  state.gdpr = data.gdpr || null;
  state.updated = data.updated || 0;
  state.exportFile = data.exportFile || "";
  state.exportAt = data.exportAt || 0;
  rebuild();
}

function emptyState() {
  take({ books: [], gdpr: null, updated: 0 });
}

// Instant start: the copy from last time. true if there was one.
export function loadCached(profile = currentProfile()) {
  try {
    const data = JSON.parse(loadGlobal(cacheKey(profile)) || "null");
    if (data && Array.isArray(data.books)) {
      take(data);
      return true;
    }
  } catch { /* broken copy: then from the server */ }
  emptyState();
  return false;
}

function cache(profile, data) {
  if (!saveLocal(cacheKey(profile), JSON.stringify(data))) {
    log.warning("Kopie der Bücher passt nicht in den Gerätespeicher");
  }
}

// Fetches the books from the server if they are newer there. true if something changed.
export async function fetchBooks(force = false) {
  const profile = currentProfile();
  if (!profile) return false;
  try {
    if (!force && state.updated) {
      const { updated } = await request("GET", `api/books/updated?profile=${encodeURIComponent(profile)}`);
      if (updated === state.updated) {
        state.booksError = "";
        return false;
      }
    }
    const data = await request("GET", `api/books?profile=${encodeURIComponent(profile)}`);
    if (profile !== currentProfile()) return false;   // profile switched meanwhile
    state.booksError = "";
    if (!data.updated && await migrate(profile)) return true;
    const changed = data.updated !== state.updated;
    cache(profile, data);
    take(data);
    return changed;
  } catch (error) {
    state.booksError = error.login ? error.message : "Der Server war nicht erreichbar, du siehst den letzten Stand auf diesem Gerät.";
    log.warning(`Bücher nicht geladen: ${error.message}`);
    return false;
  }
}

// One-time move from the old format: old export (and data copy) from the browser into the database
async function migrate(profile) {
  const csv = load(OLD_CSV_KEY);
  if (!csv) return false;
  log.info("Umzug: alter Export geht in die Datenbank");
  let books;
  try {
    books = parseGoodreadsCsv(csv);
  } catch (error) {
    log.warning(`Umzug: alter Export unlesbar: ${error.message}`);
    return false;
  }
  await sendBooks(profile, books, load(OLD_CSV_SOURCE_KEY) || "goodreads_library_export.csv", csv);
  try {
    const gdpr = JSON.parse(load(OLD_GDPR_KEY) || "null");
    if (gdpr && Array.isArray(gdpr.sessions)) await sendGdpr(profile, gdpr);
  } catch (error) {
    log.warning(`Umzug: alte Datenkopie nicht übernommen: ${error.message}`);
  }
  await fetchBooks(true);
  return true;
}

async function sendBooks(profile, books, file, csv) {
  const result = await request("POST", "api/books/import", { profile, file, csv, books });
  save(BOOKS_UPDATED_KEY, String(result.updated));   // other devices then reload
  return result;
}

async function sendGdpr(profile, data) {
  const result = await request("POST", "api/books/gdpr", { profile, ...data });
  save(BOOKS_UPDATED_KEY, String(result.updated));
  return result;
}

// New export as text. Returns { count, added, changed, removed }, throws
// an Error with an understandable text on problems.
export async function importCsv(text, file) {
  const books = parseGoodreadsCsv(text);   // throws on a wrong file
  const result = await sendBooks(currentProfile(), books, file, text);
  await fetchBooks(true);
  log.info(`Export importiert: ${result.count} Bücher, ${result.added.length} neu, ${result.changed.length} geändert, ${result.removed.length} entfernt`);
  return result;
}

// Any book file: the Reado data file (JSON) or the Goodreads export (CSV), told apart by content.
export const importFile = (text, file) => (isReadoFile(text) ? importReado(text, file) : importCsv(text, file));

// Data file of the app Reado (JSON, data/reado.js): books plus start and end dates like the data copy.
// The file itself is not stored on the server (it also holds account data), only what was read from it.
// onStatus(text) reports the page lookup, which takes a moment.
export async function importReado(text, file, onStatus = () => {}) {
  const { books, gdpr } = parseReado(text);   // throws with an understandable text
  const filled = await fillPages(books, onStatus);
  const profile = currentProfile();
  const result = await sendBooks(profile, books, file || "reado.json", "");
  if (gdpr.sessions.length) await sendGdpr(profile, gdpr);
  await fetchBooks(true);
  log.info(`Reado-Datei importiert: ${result.count} Bücher, ${gdpr.sessions.length} Durchgänge, ${filled} Seitenzahlen ergänzt`);
  return { ...result, sessions: gdpr.sessions.length, pagesFilled: filled };
}

// Books without a page count (often audiobooks) get it from the server (/api/bookinfo: Hardcover, Open Library,
// Google Books; the server keeps the answers), so the page statistics count them too. Returns how many were found.
const MAX_PAGE_LOOKUPS = 60;
async function fillPages(books, onStatus) {
  const missing = books.filter((b) => !b.pages && b.shelf !== "to-read").slice(0, MAX_PAGE_LOOKUPS);
  let found = 0;
  for (const [i, b] of missing.entries()) {
    onStatus(`Suche Seitenzahlen (${i + 1} von ${missing.length}) …`);
    try {
      const response = await fetch(`api/bookinfo?${new URLSearchParams({ title: shortTitle(b), author: b.author })}`);
      const data = response.ok ? await response.json() : {};
      if (data.pages > 0) {
        b.pages = data.pages;
        found++;
      }
    } catch (error) {
      log.warning(`Seitenzahl für ${b.title} nicht gefunden: ${error.message}`);
    }
  }
  return found;
}

// Data copy as ZIP (Uint8Array). Returns the server's summary.
export async function importGdprZip(bytes) {
  const data = await readArchive(bytes);   // throws with an understandable text
  const result = await sendGdpr(currentProfile(), data);
  await fetchBooks(true);
  log.info(`Datenkopie eingelesen: ${result.sessions} Durchgänge, ${result.progress} Fortschritte`);
  return result;
}

// what: "books" | "gdpr" | "all"
export async function clear(what, profile = currentProfile()) {
  const result = await request("POST", "api/books/clear", { profile, what });
  if (profile === currentProfile()) {
    save(BOOKS_UPDATED_KEY, String(result.updated));
    await fetchBooks(true);
  }
  return result;
}

// Everything of a profile, as in the database (for the backup)
export async function everything(profile) {
  return request("GET", `api/books?profile=${encodeURIComponent(profile)}`);
}

// Restore a backup: books and data copy of a profile back into the database
export async function restore(profile, data) {
  if (Array.isArray(data.books) && data.books.length) await sendBooks(profile, data.books, data.exportFile || "Sicherung", "");
  if (data.gdpr && Array.isArray(data.gdpr.sessions)) await sendGdpr(profile, data.gdpr);
}

export async function exportsList() {
  return request("GET", `api/books/exports?profile=${encodeURIComponent(currentProfile())}`);
}

export const exportUrl = (imported) => `api/books/exports?profile=${encodeURIComponent(currentProfile())}&imported=${imported}`;

export { today };
