// Books you add in the app (the app still takes from Goodreads, but has more authority).
//
// Stored in the settings (settings.app_books, the same on all devices):
//   { key: { title, author, shelf, rating, dateRead, undated, dateAdded, pages, year, isbn, image, changed, shelfDay, review } }
//   shelfDay: the day you chose the shelf (changed: the day of any change)
//   review: only when you wrote one in the app ("" = you removed the one from Goodreads)
//   undated: true = "schon früher gelesen": read, but without a date. Counts as a known book (no longer
//   in the suggestions), but in no year and no month of the statistics.
// Key as everywhere in suggestions: title without series, only letters and digits | last name (candidateKey).
//
// Rules:
//   - If the same book is in the Goodreads export, what you entered in the app wins (shelf, stars, date),
//     unless Goodreads marked it read on the day of your entry or later (overtaken()).
//     Everything else (pages, reading data from the data copy …) still comes from Goodreads.
//   - captra must also work for someone who no longer keeps Goodreads up to date: a book you put on a shelf here is not
//     moved back by an older state of the Goodreads shelf "currently-reading" (appSince, live_shelf.merge).
//   - If it is not (yet) in the export, it is a book of its own with the id "app:<key>".
//   - Goodreads lets no apps write into it. Hence goodreadsCsv(): a file for the import on
//     goodreads.com with everything that is missing or different there.
//
// Used by ui/book_data.js (rebuild) and by the engine (engine/compute.mjs prepareBooks), so
// statistics and suggestions see the same books.

import { DNF, READ, READING, TO_READ, makeBook, titleKey } from "../data/books.js";

export const SHELVES = [[TO_READ, "Will ich lesen"], [READING, "Lese ich"], [READ, "Gelesen"], [DNF, "Abgebrochen"]];

const lastName = (author) => String(author || "").trim().split(/\s+/).pop().toLowerCase();
// same as candidateKey in stats/recommend.js (not imported, otherwise this file would depend on the suggestions)
export const appKey = (title, author) => `${titleKey(title)}|${lastName(author)}`;
// the key of one of your books; a corrected author (stats/own_books.js) does not change it
export const bookAppKey = (book) => appKey(book.title, book.sourceAuthor ?? book.author);
export const appId = (key) => `app:${key}`;

// An entry Goodreads has overtaken: you put the book on a shelf in the app (to-read, reading, did-not-finish) and
// marked it read on Goodreads on that day or later. Goodreads is newer then; the entry no longer counts.
export function overtaken(entry, book) {
  const since = entry.changed || entry.dateAdded || "";
  return Boolean(book && entry.shelf && entry.shelf !== READ && book.shelf === READ && book.dateRead && since && book.dateRead >= since);
}

// The entry that counts for a book as the app shows it: undefined if there is none or Goodreads is newer. Then the book
// stands on another shelf than the entry: finished there since (overtaken()) or started there since (live_shelf.merge).
// A reread is no such case, the entry with your read date still counts.
export function entryOf(appBooks, book) {
  const entry = (appBooks || {})[bookAppKey(book)];
  if (!entry) return undefined;
  const newer = [READ, READING].includes(book.shelf) && entry.shelf && entry.shelf !== READ && entry.shelf !== book.shelf;
  return newer ? undefined : entry;
}

// Your own text, if you wrote one in the app
const ownReview = (entry) => (entry.review === undefined ? {} : { review: entry.review, appReview: true });

// Books with your app entries. books: as from the export (after data copy and live shelf).
export function applyAppBooks(books, appBooks) {
  const entries = Object.entries(appBooks || {});
  if (!entries.length) return books;
  const byKey = new Map(books.map((b, i) => [appKey(b.title, b.author), i]));
  const out = [...books];
  for (const [key, e] of entries) {
    if (!e || !e.title) continue;
    const i = byKey.get(key);
    if (i !== undefined) {
      const b = out[i];
      if (overtaken(e, b)) {
        if (e.review) out[i] = { ...b, ...ownReview(e) };
        continue;
      }
      out[i] = {
        ...b,
        ...ownReview(e),
        shelf: e.shelf || b.shelf,
        rating: e.rating === undefined ? b.rating : e.rating,
        dateRead: e.shelf && e.shelf !== READ ? null : e.undated ? null : e.dateRead || b.dateRead,
        undated: !!e.undated,
        fromApp: true,
        appSince: e.shelfDay || e.changed || e.dateAdded || "",
      };
      continue;
    }
    out.push(makeBook({
      id: appId(key), title: e.title, author: e.author || "", shelf: e.shelf || TO_READ, rating: e.rating ?? null,
      dateRead: e.shelf === READ && !e.undated ? e.dateRead || null : null, dateAdded: e.dateAdded || null, pages: e.pages || null,
      year: e.year || null, isbn: e.isbn || "", pos: out.length + 1, fromApp: true, image: e.image || "",
      appSince: e.shelfDay || e.changed || e.dateAdded || "", ...ownReview(e),
    }));
    if (e.undated) out[out.length - 1].undated = true;
  }
  return out;
}

// Change an entry (fields: shelf, rating, dateRead, undated, review). Returns the new app_books (the old object stays).
// fields = null deletes the entry (then Goodreads applies again).
export function setAppBook(appBooks, book, fields, day) {
  const key = bookAppKey(book);
  const next = { ...(appBooks || {}) };
  if (!fields) {
    delete next[key];
    return next;
  }
  // of an overtaken entry only the review is left: the rest would put the book back on its old shelf
  const entered = entryOf(appBooks, book);
  const old = entered || (next[key] ? { dateAdded: next[key].dateAdded, review: next[key].review } : {});
  const entry = {
    title: book.title, author: book.sourceAuthor ?? (book.author || ""),
    pages: book.pages || old.pages || null, year: book.year || old.year || null, isbn: book.isbn || old.isbn || "",
    image: book.image || old.image || "", dateAdded: old.dateAdded || day,
    shelf: old.shelf || book.shelf || TO_READ, rating: old.rating ?? book.rating ?? null, dateRead: old.dateRead ?? book.dateRead ?? null,
    // a read book without a date stays without one when you change its stars (only "Gelesen" on another shelf is today)
    undated: entered ? !!entered.undated : book.shelf === READ && !book.dateRead,
    shelfDay: fields.shelf || !old.shelf ? day : old.shelfDay || old.changed || day,
    ...(old.review === undefined ? {} : { review: old.review }),
    ...fields, changed: day,
  };
  if (fields.dateRead) entry.undated = false;   // a date entered: no longer "read earlier"
  entry.undated = entry.shelf === READ && !!entry.undated;
  if (entry.undated) entry.dateRead = null;
  else if (entry.shelf === READ && !entry.dateRead) entry.dateRead = day;
  if (entry.shelf !== READ) entry.dateRead = null;
  next[key] = entry;
  return next;
}

// "Merken" on a suggestion = "Will ich lesen" (one list since 4.5). A saved suggestion that is not one of your
// books becomes an app entry on TO_READ. The feedback keeps its learning signal and gets a 5th field
// "shelf", so this happens only once (a later "Eintrag löschen" is not undone).
// books: your books (with app entries). Returns { appBooks, feedback, changed }.
export function savedOnShelf(appBooks, feedback, books, day) {
  const own = new Set((books || []).map((b) => appKey(b.title, b.author)));
  let nextBooks = appBooks || {};
  const nextFeedback = { ...(feedback || {}) };
  let changed = false;
  for (const [key, f] of Object.entries(feedback || {})) {
    if (!Array.isArray(f) || f[0] !== "saved" || f[4] === "shelf" || !f[2]) continue;
    const book = { title: f[2], author: f[3] || "" };
    if (!own.has(appKey(book.title, book.author))) {
      nextBooks = setAppBook(nextBooks, book, { shelf: TO_READ }, f[1] || day);
      own.add(appKey(book.title, book.author));
    }
    nextFeedback[key] = [f[0], f[1] || day, f[2], f[3] || "", "shelf"];
    changed = true;
  }
  return changed ? { appBooks: nextBooks, feedback: nextFeedback, changed } : { appBooks, feedback, changed };
}

// ------------------------------------------------------------ file for the Goodreads import

const csvCell = (v) => {
  const text = v === null || v === undefined ? "" : String(v);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};
const gr = (day) => (day ? day.replace(/-/g, "/") : "");

// What is missing or different on Goodreads. exportBooks: the last export (state.exportBooks).
export function forGoodreads(appBooks, exportBooks) {
  const byKey = new Map((exportBooks || []).map((b) => [appKey(b.title, b.author), b]));
  const rows = [];
  for (const [key, e] of Object.entries(appBooks || {})) {
    if (!e || !e.title) continue;
    const b = byKey.get(key);
    const stars = e.rating ? Math.round(e.rating) : 0;   // Goodreads knows only whole stars
    const sameDate = e.shelf !== READ || (e.undated ? !b?.dateRead : b?.dateRead === e.dateRead);
    if (b && ((b.shelf === e.shelf && Math.round(b.rating || 0) === stars && sameDate) || overtaken(e, b))) continue;
    rows.push({ key, entry: e, isNew: !b, stars });
  }
  return rows;
}

// CSV in the format of the Goodreads export (Goodreads' import page reads exactly these columns)
export function goodreadsCsv(rows) {
  const head = ["Title", "Author", "ISBN", "ISBN13", "My Rating", "Date Read", "Date Added", "Bookshelves", "Exclusive Shelf"];
  const lines = rows.map(({ entry: e, stars }) => {
    const isbn = String(e.isbn || "").replace(/[^0-9X]/gi, "");
    return [e.title, e.author, isbn.length === 10 ? isbn : "", isbn.length === 13 ? isbn : "", stars || 0,
      e.shelf === READ && !e.undated ? gr(e.dateRead) : "", gr(e.dateAdded), e.shelf, e.shelf].map(csvCell).join(",");
  });
  return `${head.join(",")}\n${lines.join("\n")}\n`;
}
