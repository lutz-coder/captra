// Your say over your own books: delete any of them (also those from Goodreads) and correct their data.
//
//   settings.hidden_books  { id: { key, title, author, day } }   deleted books. The next export or the widget may bring a
//                          book back, so nothing is removed at the source: it is left out at the very end, everywhere.
//   settings.book_edits    { id: { key, title, author, pages, year } }   only the fields you changed
//
// Both hang on the book id. A book can change its id (Goodreads widget → export): while no book has the stored id, the
// key (title|last name, stats/app_books.js) finds it. So deleting one of two entries with the same title leaves the other.
// A changed title is only shown (ui/titles.js): progress, start dates and Spotify are stored under the real title.
// A changed author keeps the original in sourceAuthor, which the app entries need (bookAppKey).
// Used by the app (ui/book_data.js) and for the other profiles and the engine (stats/profile_books.js).

import { titleKey } from "../data/books.js";
import { bookAppKey } from "./app_books.js";

export const EDIT_FIELDS = ["title", "author", "pages", "year"];

// A short fingerprint of a text (cyrb53): enough to recognise a book you know, not to read which one it is
export function fingerprint(text) {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (const char of String(text)) {
    const code = char.codePointAt(0);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

const titlePart = (key) => key.split("|")[0];

// Deleted books for the other profiles (stats/public_settings.js): [[id, key, title key]], all as fingerprints
export const fingerprints = (hidden) => Object.entries(hidden || {}).filter(([, e]) => e && e.key)
  .map(([id, e]) => [id, e.key, titlePart(e.key)].map(fingerprint));

// entries: { id: { key, … } }, or of another profile { hashed: fingerprints(), gone: [ids the server left out already] }
// → (book) → entry or null. all: the books that decide whether an id is still there
function finder(entries, all) {
  const hashed = entries && entries.hashed;
  const form = hashed ? fingerprint : String;
  const list = hashed ? hashed.map(([id, key, title]) => ({ id, key, title, entry: { key } }))
    : Object.entries(entries || {}).filter(([, e]) => e && e.key).map(([id, e]) => ({ id, key: e.key, title: titlePart(e.key), entry: e }));
  if (!list.length) return null;
  const byId = new Map(list.map((e) => [e.id, e.entry]));
  const ids = new Set(all.map((b) => form(b.id)));
  const present = hashed ? new Set([...ids, ...(entries.gone || [])]) : ids;
  const index = (rows) => ({
    byKey: new Map(rows.map((e) => [e.key, e.entry])),
    byTitle: new Map(rows.map((e) => [e.title, e.entry])),   // a book only in the grid widget has no author yet
  });
  const every = index(list);
  const lost = index(list.filter((e) => !present.has(e.id)));
  return (b) => {
    const id = form(b.id);
    const { byKey, byTitle } = ids.has(id) ? lost : every;   // a book only on the live shelf: any entry fits
    return byId.get(id) || byKey.get(form(bookAppKey(b))) || (b.author ? null : byTitle.get(form(titleKey(b.title)))) || null;
  };
}

// The books without the deleted ones
export function withoutHidden(books, hidden, all = books) {
  const find = finder(hidden, all);
  return find ? books.filter((b) => !find(b)) : books;
}

// The books with your corrections (changed ones are copies)
export function withEdits(books, edits, all = books) {
  const find = finder(edits, all);
  if (!find) return books;
  return books.map((b) => {
    const e = find(b);
    if (!e) return b;
    return { ...b, ...(e.author ? { author: e.author, sourceAuthor: b.sourceAuthor ?? b.author } : {}),
      ...(e.pages ? { pages: e.pages } : {}), ...(e.year ? { year: e.year, yearOwn: true } : {}), ...(e.title ? { shownAs: e.title } : {}) };
  });
}

// title: as shown in the list of deleted books
export function hideBook(hidden, book, title, day) {
  return { ...(hidden || {}), [book.id]: { key: bookAppKey(book), title, author: book.author || "", day } };
}

export function restoreBook(hidden, id) {
  const next = { ...(hidden || {}) };
  delete next[id];
  return next;
}

// You put a book on a shelf that you had deleted: it is back. book: from the search or the suggestions.
export function unhideByKey(hidden, book) {
  const key = bookAppKey(book);
  const ids = Object.entries(hidden || {}).filter(([, e]) => e && e.key === key).map(([id]) => id);
  return ids.length ? ids.reduce(restoreBook, hidden) : hidden || {};
}

// One field changed. An empty value, or the original one, takes the correction back.
export function editBook(edits, book, field, value) {
  if (!EDIT_FIELDS.includes(field)) return edits || {};
  const next = { ...(edits || {}) };
  const entry = { ...(next[book.id] || {}), key: bookAppKey(book) };
  let clean = String(value ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
  if (field === "pages" || field === "year") {
    const n = Math.round(Number(clean));
    const fits = clean !== "" && Number.isFinite(n) && (field === "pages" ? n > 0 && n < 100_000 : n !== 0 && Math.abs(n) < 3000);
    clean = fits ? n : "";
  }
  const original = field === "title" ? book.title : field === "author" ? book.sourceAuthor ?? book.author : null;
  if (clean === "" || clean === original) delete entry[field];
  else entry[field] = clean;
  if (EDIT_FIELDS.some((f) => f in entry)) next[book.id] = entry;
  else delete next[book.id];
  return next;
}

// ------------------------------------------------------------ the table in the settings (ui/own_books_page.js)

const text = (value) => String(value || "").toLocaleLowerCase("de");
const SORT_VALUE = {
  title: (r) => text(r.title), author: (r) => text(r.author), shelf: (r) => r.shelfOrder, rating: (r) => r.book.rating,
  dateRead: (r) => r.book.dateRead, dateStarted: (r) => r.book.dateStarted, pages: (r) => r.book.pages, year: (r) => r.book.year,
  format: (r) => r.format, language: (r) => r.language,
};
export const DESCENDING_FIRST = new Set(["rating", "dateRead", "dateStarted", "pages", "year"]);

// rows: [{ book, title, author, shelfOrder, format, language }]. Search over title and author, one shelf or "" for all,
// sorted by a column; books without a value always last. → rows
export function tableRows(rows, { query = "", shelf = "", sort = "dateRead", descending = true } = {}) {
  const words = text(query).split(/\s+/).filter(Boolean);
  const value = SORT_VALUE[sort] || SORT_VALUE.title;
  const missing = (v) => v === null || v === undefined || v === "";
  return rows
    .filter((r) => (!shelf || r.book.shelf === shelf) && words.every((w) => `${text(r.title)} ${text(r.book.title)} ${text(r.author)}`.includes(w)))
    .sort((a, b) => {
      const x = value(a);
      const y = value(b);
      if (missing(x) || missing(y)) return missing(x) - missing(y) || text(a.title).localeCompare(text(b.title), "de");
      const order = typeof x === "string" ? x.localeCompare(y, "de") : x - y;
      return (descending ? -order : order) || text(a.title).localeCompare(text(b.title), "de");
    });
}
