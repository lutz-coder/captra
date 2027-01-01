// Gender of the author: woman, man, diverse, or mixed (a group or shared pen name with members of
// different genders, e.g. a couple writing under one name).
//
// Order, the first answer wins:
//   1. You set it yourself (in the book window or on the page "Geschlecht"), per author: settings.author_genders = { "Name": "w" | "m" | "d" | "x" }
//   2. Wikidata, looked up once per person by the server (/api/genders, server/author_genders.js)
//   Otherwise: open. Nothing is guessed from first names.
// Only the named author counts, translators and illustrators never do.

import { isRead, shortTitle } from "../data/books.js";
import { mean, round } from "./common.js";

export const GENDERS = { w: "Frau", m: "Mann", d: "divers", x: "gemischt" };
export const OPEN = "open";
// order in charts and tables
export const GENDER_KEYS = ["w", "m", "d", "x"];

const valid = (value) => Object.hasOwn(GENDERS, value);

// known: { "Name": "w" | … | "" } from the server. source: "own", "wikidata" or "open" (for the book window)
export function genderInfo(book, own = {}, known = {}) {
  const name = book.author || "";
  if (!name) return { gender: OPEN, source: OPEN };
  if (valid(own[name])) return { gender: own[name], source: "own" };
  if (valid(known[name])) return { gender: known[name], source: "wikidata" };
  return { gender: OPEN, source: OPEN };
}

export const genderOf = (book, own = {}, known = {}) => genderInfo(book, own, known).gender;

function summary(items) {
  const rated = items.map((b) => b.rating).filter(Boolean);
  const paged = items.map((b) => b.pages).filter(Boolean);
  return {
    count: items.length,
    pages: paged.reduce((a, b) => a + b, 0),
    ratingAvg: rated.length ? round(mean(rated), 2) : null,
    pagesAvg: paged.length ? Math.round(mean(paged)) : null,
  };
}

// Comparison of the groups (only read books with a known gender). null if there are none.
//   groups: { w: summary, m: …, d: …, x: … }, shares: { w: 45, … } (percent, sum 100),
//   topAuthors: { w: [[name, books], …], … } (at most 3 each), open: read books still open
export function genderReport(books, own, known) {
  const read = books.filter(isRead);
  const byGender = { w: [], m: [], d: [], x: [] };
  let open = 0;
  for (const b of read) {
    const g = genderOf(b, own, known);
    if (g === OPEN) open++;
    else byGender[g].push(b);
  }
  const total = GENDER_KEYS.reduce((sum, g) => sum + byGender[g].length, 0);
  if (!total) return null;
  const groups = Object.fromEntries(GENDER_KEYS.map((g) => [g, summary(byGender[g])]));
  const shares = sharesOf(Object.fromEntries(GENDER_KEYS.map((g) => [g, byGender[g].length])), total);
  const topAuthors = Object.fromEntries(GENDER_KEYS.map((g) => {
    const counts = new Map();
    for (const b of byGender[g]) counts.set(b.author, (counts.get(b.author) || 0) + 1);
    return [g, [...counts.entries()].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0], "de")).slice(0, 3)];
  }));
  return { total, open, groups, shares, topAuthors };
}

// Authors of read books without a known gender, for the choice on the page: [{ author, count, title }], most books first.
// The title is one of their books, as a reminder who it is.
export function openAuthors(books, own, known) {
  const open = new Map();
  for (const b of books) {
    if (!isRead(b) || !b.author || genderOf(b, own, known) !== OPEN) continue;
    const entry = open.get(b.author) || { author: b.author, count: 0, title: shortTitle(b) };
    entry.count++;
    open.set(b.author, entry);
  }
  return [...open.values()].sort((a, b) => b.count - a.count || a.author.localeCompare(b.author, "de"));
}

// Percentages that add up to exactly 100 (largest remainder), so the bar is always full
export function sharesOf(counts, total) {
  const raw = Object.entries(counts).map(([g, n]) => [g, (100 * n) / total]);
  const shares = Object.fromEntries(raw.map(([g, v]) => [g, Math.floor(v)]));
  let rest = 100 - Object.values(shares).reduce((a, b) => a + b, 0);
  for (const [g] of [...raw].sort((a, b) => (b[1] % 1) - (a[1] % 1))) {
    if (rest <= 0) break;
    if (counts[g]) { shares[g]++; rest--; }
  }
  return shares;
}

// Authors to look up: every author of a read or current book that is not known yet
export function authorsToAsk(books, known) {
  return [...new Set(books.map((b) => b.author).filter((name) => name && !(name in known)))];
}
