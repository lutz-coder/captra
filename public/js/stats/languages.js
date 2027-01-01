// In which language you read a book: German or English.
//
// Like book/audiobook, but the app almost always detects the language itself, so you need not
// sort every book. Order, the first answer wins:
//   1. You set it yourself (in the book window): settings.languages = { Book Id: "de" | "en" }
//   2. ISBN: books with 978-3… (or old ISBN 3…) are published in the German-speaking area,
//      978-0… and 978-1… in the English one. That holds for the vast majority of books.
//   3. The title: "(German Edition)" (cut off by data/books.js withoutEdition, kept as editionLanguage), umlauts, typical German or English words
//   4. The other books by the same author, if there are at least SURE_FROM and all in one language. You may read the same
//      author in both languages: measured on a real shelf, "what prevails" was wrong for 15 %, this rule for 4 %.
//   Otherwise: still open, the sorting page asks.
// languageInfo() also says where the answer comes from (for "automatisch erkannt" in the book window).

import { isRead, shortTitle } from "../data/books.js";
import { mean, round } from "./common.js";

export const LANGUAGES = { de: "Deutsch", en: "Englisch" };
export const OPEN = "open";
const SURE_FROM = 3;

// Where the answer comes from, as shown in the book window
export const SOURCE_TEXT = {
  own: "von dir festgelegt",
  isbn: "erkannt an der ISBN",
  title: "erkannt am Titel",
  author: "geschätzt nach den anderen Büchern der Autorin / des Autors",
  open: "nicht erkannt",
};

// Typical words in titles. Words that exist in both languages ("in", "an", "man", "all", "so")
// are left out on purpose, they would decide nothing.
const GERMAN_WORDS = new Set(["der", "die", "das", "und", "ein", "eine", "einer", "eines", "einem", "einen", "von", "vom", "mit",
  "im", "zu", "zum", "zur", "den", "dem", "des", "auf", "für", "nicht", "ich", "du", "wir", "ist", "über", "unter", "ohne", "bei",
  "aus", "nach", "wie", "wer", "wo", "meine", "mein", "meiner", "meinem", "deiner", "unsere", "dein", "deine", "sein", "seine", "ihr", "ihre", "uns", "auch", "oder",
  "aber", "nur", "noch", "alles", "nichts", "liebe", "leben", "zeit", "tag", "tage", "nacht", "jahr", "welt", "mann", "frau",
  "kinder", "geschichte", "buch", "roman", "sommer", "winter", "herz", "haus", "weg", "ende", "eins", "zwei", "drei"]);
const ENGLISH_WORDS = new Set(["the", "and", "of", "a", "to", "my", "your", "for", "with", "from", "is", "are", "on", "at",
  "you", "we", "it", "this", "that", "what", "who", "how", "when", "where", "why", "life", "love", "time", "day", "days", "night",
  "year", "world", "woman", "people", "girl", "boy", "story", "book", "summer", "heart", "house", "way", "end", "one",
  "two", "three", "never", "little", "last", "first", "new", "into", "about", "after", "before", "our", "their", "her", "his"]);

// Language by ISBN, null = says nothing
export function languageFromIsbn(isbn) {
  const digits = String(isbn || "").replace(/[^0-9Xx]/g, "");
  if (digits.length === 13) {
    if (digits.startsWith("9783")) return "de";
    if (digits.startsWith("9780") || digits.startsWith("9781")) return "en";
    return null;   // 979-8 (USA, self-publishing) and other countries: better not guess
  }
  if (digits.length === 10) {
    if (digits.startsWith("3")) return "de";
    if (digits.startsWith("0") || digits.startsWith("1")) return "en";
  }
  return null;
}

// Language by title, null = not clear
export function languageFromTitle(title) {
  const text = String(title || "");
  if (/german edition|deutsche ausgabe/i.test(text)) return "de";
  if (/english edition/i.test(text)) return "en";
  const main = shortTitle(text).toLocaleLowerCase("de");
  let de = /[äöüß]/.test(main) ? 2 : 0;
  let en = /\b\w+'s\b|’s\b/.test(main) ? 1 : 0;
  for (const word of main.split(/[^\p{L}]+/u)) {
    if (GERMAN_WORDS.has(word)) de++;
    if (ENGLISH_WORDS.has(word)) en++;
  }
  if (de > en) return "de";
  if (en > de) return "en";
  return null;
}

// For all books once: { Book Id: { lang, source } }
export function detectLanguages(books, own = {}) {
  const result = {};
  const byAuthor = new Map();   // author → { de: n, en: n } from ISBN and title
  for (const b of books) {
    let lang = null;
    let source = OPEN;
    if (own[b.id] in LANGUAGES) [lang, source] = [own[b.id], "own"];
    else if ((lang = languageFromIsbn(b.isbn))) source = "isbn";
    else if ((lang = b.editionLanguage || languageFromTitle(b.title))) source = "title";
    result[b.id] = { lang: lang || OPEN, source };
    if (lang && b.author) {
      if (!byAuthor.has(b.author)) byAuthor.set(b.author, { de: 0, en: 0 });
      byAuthor.get(b.author)[lang]++;
    }
  }
  for (const b of books) {
    if (result[b.id].lang !== OPEN) continue;
    const counts = byAuthor.get(b.author);
    if (!counts || (counts.de && counts.en) || counts.de + counts.en < SURE_FROM) continue;
    result[b.id] = { lang: counts.de ? "de" : "en", source: "author" };
  }
  return result;
}

// Memory for detectLanguages, so it is not recomputed for every chart
const memo = { books: null, own: null, result: null };
function detected(books, own) {
  if (memo.books !== books || memo.own !== JSON.stringify(own || {})) {
    memo.books = books;
    memo.own = JSON.stringify(own || {});
    memo.result = detectLanguages(books, own || {});
  }
  return memo.result;
}

// allBooks: all books (for the guess by author), book: the one asked about. Pass state.books everywhere, so that
// chart, count and sorting page agree. A book missing there (just started, live shelf) is judged together with them.
export function languageInfo(book, own = {}, allBooks = null) {
  const found = allBooks ? detected(allBooks, own)[book.id] : null;
  return found || detectLanguages([...(allBooks || []), book], own)[book.id];
}

export const languageOf = (book, own = {}, allBooks = null) => languageInfo(book, own, allBooks).lang;

// Like splitOverTime in stats/timeline.js, only for counting per language: { de, en, open }
export function languageCounts(books, own, allBooks) {
  const counts = { de: 0, en: 0, open: 0 };
  for (const b of books) counts[languageOf(b, own, allBooks)]++;
  return counts;
}

// German/English comparison (only read books with a detected language). null if none.
export function languageReport(books, own, allBooks) {
  const read = books.filter((b) => isRead(b) && languageOf(b, own, allBooks) !== OPEN);
  if (!read.length) return null;
  const groups = { de: read.filter((b) => languageOf(b, own, allBooks) === "de"), en: read.filter((b) => languageOf(b, own, allBooks) === "en") };
  const summary = (items) => {
    const rated = items.map((b) => b.rating).filter(Boolean);
    const paged = items.map((b) => b.pages).filter(Boolean);
    return {
      count: items.length,
      pages: paged.reduce((a, b) => a + b, 0),
      ratingAvg: rated.length ? round(mean(rated), 2) : null,
      pagesAvg: paged.length ? Math.round(mean(paged)) : null,
    };
  };
  const byAuthor = new Map();
  for (const b of groups.en) if (b.author) byAuthor.set(b.author, (byAuthor.get(b.author) || 0) + 1);
  const topEnglish = [...byAuthor.entries()].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0], "de")).slice(0, 5);
  const best = groups.en.filter((b) => b.rating).reduce((top, b) => (!top || b.rating > top.rating
    || (b.rating === top.rating && (b.dateRead || "") > (top.dateRead || "")) ? b : top), null);
  return {
    total: read.length,
    englishShare: Math.round((100 * groups.en.length) / read.length),
    de: summary(groups.de),
    en: summary(groups.en),
    topEnglishAuthors: topEnglish,
    bestEnglish: best,
  };
}
