// Book titles in the language of the interface (German or English, i18n.js).
//
// The engine knows the German and the English title of most works (table works, book briefs) and sends them
// along: for your books and the pool in its data (engine_state data.titles: key → { de, en }), for the
// suggestions with every book (book.titles). Switch the language and the titles follow.
// Where only one title is known, the book keeps its own title. Only for display: matching and keys always use
// the real title (book.title).

import { shortTitle } from "../data/books.js";
import { LANG } from "../i18n.js";
import { candidateKey } from "../stats/recommend.js";
import { loadGlobal, saveLocal } from "./storage.js";

const CACHE_KEY = "captra_titles";   // this device: the last list from the engine, for a fast start
let known = null;

function all() {
  if (!known) {
    try { known = JSON.parse(loadGlobal(CACHE_KEY) || "{}") || {}; } catch { known = {}; }
  }
  return known;
}

// From the engine (ui/engine_state.js)
export function seed(titles) {
  if (!titles || !Object.keys(titles).length) return;
  known = { ...all(), ...titles };
  saveLocal(CACHE_KEY, JSON.stringify(known));
}

// { de, en } of a book, or null
export function titlesOf(book) {
  if (!book || typeof book !== "object") return null;
  if (book.titles && (book.titles.de || book.titles.en)) return book.titles;
  return book.author ? all()[candidateKey(book.title, book.author)] || null : null;
}

// The title to show: in your language if known, otherwise the book's own (without series addition)
export function shownTitle(book, lang = LANG) {
  if (typeof book === "string") return shortTitle(book);
  const t = titlesOf(book);
  const wanted = t && t[lang];
  return wanted ? shortTitle(wanted) : shortTitle(book);
}

// Does the shown title differ from the book's own one? (then the cover is searched with it, ui/covers.js)
export const translated = (book, lang = LANG) => shownTitle(book, lang).toLowerCase() !== shortTitle(book).toLowerCase();
