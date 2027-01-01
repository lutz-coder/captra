// What a book looks like in the app. No UI code here, only the description
// of a book and a few small helpers used everywhere.
//
// A book is a plain object:
//   {
//     id:         "12345"          Goodreads Book Id
//     title:      "Eragon (Eragon, #1)"
//     author:     "Christopher Paolini"
//     rating:     4.5              your stars (1–5, halves too), null = not rated
//     avgRating:  3.9              average on Goodreads (missing in some exports)
//     pages:      509              null = unknown
//     year:       2002             first publication (negative = BC), null = unknown
//     dateRead:   "2026-11-23"     when you finished it, null = no date
//     dateAdded:  "2026-11-01"     when you added it on Goodreads
//     shelf:      "read"           READ, READING, TO_READ or DNF (see below)
//     isbn:       "9783…"
//     binding:    "Paperback"      edition according to Goodreads (often wrong, hence "Buch oder Hörbuch?")
//     review:     "My text …"
//     readCount:  2                how often read (2 = reread once)
//     pos:        17               order in the export
//   from your Goodreads data copy (js/stats/gdpr.js), the export knows neither:
//     dateStarted: "2026-11-10"    when you started, null = unknown
//     progress:   [["2026-11-12", 0.3], …]   progress (day, share 0–1), oldest first
//   }

export const READ = "read";
export const READING = "currently-reading";
export const TO_READ = "to-read";
export const DNF = "did-not-finish";

// A book with all fields (missing ones get their empty value)
export function makeBook(fields) {
  return {
    id: "", title: "", author: "", rating: null, avgRating: null, pages: null, year: null,
    dateRead: null, dateAdded: null, shelf: "", isbn: "", binding: "", review: "", readCount: 0, pos: 0,
    dateStarted: null, progress: [],
    ...fields,
    // "Benedict   Wells": Goodreads exports some names with several spaces
    ...(typeof fields.author === "string" ? { author: fields.author.replace(/\s+/g, " ").trim() } : {}),
  };
}

export const isRead = (book) => book.shelf === READ;

// Remove additions like "(German Edition)" or "(Kindle Edition)" from the title. They come from the
// Goodreads export and do not belong to it. Series additions like "(Eragon, #1)" stay. The language it names is kept as
// editionLanguage ("de"/"en"), for books without an ISBN (stats/languages.js).
const EDITION = /\s*\((German|English|Kindle|Deutsche|deutsche|Englische|englische)\s+(?:Edition|Ausgabe)\)\s*$/;
const EDITION_LANGUAGE = { german: "de", deutsche: "de", english: "en", englische: "en" };
export function withoutEdition(book) {
  const found = EDITION.exec(book.title || "");
  if (!found) return book;
  const language = EDITION_LANGUAGE[found[1].toLowerCase()];
  return { ...book, title: book.title.replace(EDITION, ""), ...(language ? { editionLanguage: language } : {}) };
}

// title without the series part: "Eragon (Eragon, #1)" → "Eragon"
export function shortTitle(book) {
  const title = typeof book === "string" ? book : book.title;
  if (title.endsWith(")") && title.includes(" (")) return title.slice(0, title.lastIndexOf(" ("));
  return title;
}

// Comparable title: without the series addition, lower case, only letters and digits.
// With it the app finds the same book in the export, the Goodreads widget and the data copy.
// "Himmel und Hölle (Noughts & Crosses, #1)" → { name: "Noughts & Crosses", number: 1 }; null without a series
export function goodreadsSeries(title) {
  const match = String(title || "").match(/\(([^()]+?),?\s*#(\d+(?:\.\d+)?)\)\s*$/);
  return match ? { name: match[1].trim(), number: Number(match[2]) } : null;
}

// Like titleKey, but the Goodreads series stays: "Himmel und Hölle (Noughts & Crosses, #1)" is not "Himmel und Hölle"
export function seriesTitleKey(title) {
  return String(title || "").toLocaleLowerCase("de").normalize("NFC").replace(/[^\p{L}\p{N}]/gu, "");
}

export function titleKey(title) {
  return shortTitle(String(title || "")).toLocaleLowerCase("de").normalize("NFC").replace(/[^\p{L}\p{N}]/gu, "");
}
