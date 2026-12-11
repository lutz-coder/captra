// How you read a book: as a book (printed or e-book) or as an audiobook.
//
// The export only knows the edition you chose on Goodreads (column "Binding").
// That is often not the one you really read. So you set the format yourself:
// settings.formats = { Book Id: "book" | "audio" }. Books without a choice count nowhere, except books from
// Reado (data/reado.js): there the format was entered in that app, so it is the starting value until you change it.

import { READING, isRead } from "../data/books.js";
import { ID_PREFIX as READO_PREFIX } from "../data/reado.js";
import { yearOf } from "../data/dates.js";
import { mean, round } from "./common.js";

export const FORMATS = { book: "Buch", audio: "Hörbuch" };
export const OPEN = "open";   // not set yet

export function formatOf(book, formats) {
  const value = (formats || {})[book.id] || "";
  if (value in FORMATS) return value;
  return enteredFormat(book);
}

// Format entered in another reading app (Reado): "Hörbuch" = audiobook, any other edition = book
function enteredFormat(book) {
  if (!String(book.id || "").startsWith(READO_PREFIX) || !book.binding) return OPEN;
  return /hörbuch/i.test(book.binding) ? "audio" : "book";
}

// Books where a format makes sense: read or reading. First the ones you are
// reading, then by read date (newest first), books without a date at the end.
export function relevantBooks(books) {
  const rank = (b) => [b.shelf === READING ? 1 : 0, b.dateRead ? 1 : 0, b.dateRead || ""];
  return books.filter((b) => isRead(b) || b.shelf === READING).sort((a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    for (let i = 0; i < 3; i++) if (ra[i] !== rb[i]) return ra[i] < rb[i] ? 1 : -1;
    return 0;
  });
}

export function formatCounts(books, formats) {
  const counts = { book: 0, audio: 0, open: 0 };
  for (const b of books) counts[formatOf(b, formats)]++;
  return counts;
}

// which: "all", "open", "review" (with review) or a format.
// year: "" (all), "reading" (reading now) or "2026". query: part of title, author or review.
export function filterBooks(books, formats, which = "all", year = "", query = "") {
  const q = query.trim().toLowerCase();
  return books.filter((b) => {
    if (which === "review") { if (!b.review) return false; }
    else if (which !== "all" && formatOf(b, formats) !== which) return false;
    if (year === "reading" && b.shelf !== READING) return false;
    if (/^\d+$/.test(year) && !(b.dateRead && yearOf(b.dateRead) === Number(year))) return false;
    if (q && ![b.title, b.author, b.review].some((t) => (t || "").toLowerCase().includes(q))) return false;
    return true;
  });
}

// For Rückblick: "12 als Buch · 4 als Hörbuch · 2 ohne Angabe", empty when nothing is set
export function formatSummary(books, formats) {
  const counts = formatCounts(books, formats);
  if (counts.open === books.length) return "";
  const parts = Object.entries(FORMATS).filter(([key]) => counts[key]).map(([key, label]) => `${counts[key]} als ${label}`);
  if (counts.open) parts.push(`${counts.open} ohne Angabe`);
  return parts.join(" · ");
}

// Order for the sorting game: all open books (newest first), skipped ones at the end
export function gameQueue(books, formats, skipped) {
  const open = relevantBooks(books).filter((b) => formatOf(b, formats) === OPEN);
  const later = new Map(skipped.map((id, i) => [id, i]));
  return open.map((b, i) => [later.has(b.id) ? later.get(b.id) : -1, i, b])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(([, , b]) => b);
}

// Summary of your sorting (only read books with a choice). null when nothing is sorted yet.
export function formatReport(books, formats) {
  const read = books.filter((b) => isRead(b) && formatOf(b, formats) !== OPEN);
  if (!read.length) return null;
  const groups = { book: read.filter((b) => formatOf(b, formats) === "book"), audio: read.filter((b) => formatOf(b, formats) === "audio") };
  const summary = (items) => {
    const rated = items.map((b) => b.rating).filter(Boolean);
    const paged = items.map((b) => b.pages).filter(Boolean);
    return {
      count: items.length,
      pages: paged.reduce((a, b) => a + b, 0),
      ratingAvg: rated.length ? round(mean(rated), 2) : null,
      pagesAvg: paged.length ? Math.round(mean(paged)) : null,
      reviews: items.filter((b) => b.review).length,
    };
  };
  const byAuthor = new Map();
  for (const b of read) {
    if (!b.author) continue;
    if (!byAuthor.has(b.author)) byAuthor.set(b.author, { book: 0, audio: 0 });
    byAuthor.get(b.author)[formatOf(b, formats)]++;
  }
  const topAudio = [...byAuthor.entries()].filter(([, r]) => r.audio).map(([a, r]) => [a, r.audio])
    .sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0], "de")).slice(0, 5);
  const audio = groups.audio;
  const withPages = audio.filter((b) => b.pages);
  const rated = audio.filter((b) => b.rating);
  return {
    total: read.length,
    audioShare: Math.round((100 * audio.length) / read.length),
    book: summary(groups.book),
    audio: summary(audio),
    topAudioAuthors: topAudio,
    longestAudio: withPages.reduce((best, b) => (!best || b.pages > best.pages ? b : best), null),
    bestAudio: rated.reduce((best, b) => (!best || b.rating > best.rating
      || (b.rating === best.rating && (b.dateRead || "") > (best.dateRead || "")) ? b : best), null),
  };
}

// How many of the books finished this year you listened to
export function heardInYear(books, formats, year) {
  return books.filter((b) => isRead(b) && b.dateRead && yearOf(b.dateRead) === year && formatOf(b, formats) === "audio").length;
}
