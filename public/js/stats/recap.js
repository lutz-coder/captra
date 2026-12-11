// Rückblick ("Wrapped") for a month or a year.

import { isRead } from "../data/books.js";
import { MONTHS_LONG, daysBetween, daysInMonth, makeDate, monthOf, today as todayDate, yearOf } from "../data/dates.js";
import { mean, median, readBooks, round } from "./common.js";

// Start and end of a month (kind "month") or year (kind "year")
export function periodBounds(kind, year, month = null) {
  if (kind === "month") return [makeDate(year, month, 1), makeDate(year, month, daysInMonth(year, month))];
  return [makeDate(year, 1, 1), makeDate(year, 12, 31)];
}

export function previousPeriod(kind, year, month = null) {
  if (kind === "month") return month === 1 ? [year - 1, 12] : [year, month - 1];
  return [year - 1, null];
}

export function periodLabel(kind, year, month = null) {
  return kind === "month" ? `${MONTHS_LONG[month - 1]} ${year}` : String(year);
}

// The highlight: best own rating, on a tie the most recently read
export function highlight(items) {
  const rated = items.filter((b) => b.rating);
  return rated.reduce((best, b) => (!best || b.rating > best.rating
    || (b.rating === best.rating && b.dateRead > best.dateRead) ? b : best), null);
}

const maxBy = (items, key) => items.reduce((best, b) => (!best || key(b) > key(best) ? b : best), null);
const minBy = (items, key) => items.reduce((best, b) => (!best || key(b) < key(best) ? b : best), null);

export function recap(books, kind, year, month = null, today = todayDate()) {
  const [start, end] = periodBounds(kind, year, month);
  const items = readBooks(books, start, end);
  if (!items.length) return null;
  const [prevYear, prevMonth] = previousPeriod(kind, year, month);
  const [prevStart, prevEnd] = periodBounds(kind, prevYear, prevMonth);
  const previous = readBooks(books, prevStart, prevEnd);

  const withPages = items.filter((b) => b.pages);
  const rated = items.filter((b) => b.rating);
  const withYear = items.filter((b) => b.year !== null && b.year !== undefined);
  const authorCounts = new Map();
  for (const b of items) if (b.author) authorCounts.set(b.author, (authorCounts.get(b.author) || 0) + 1);
  let topAuthor = null;
  let topCount = 0;
  for (const [author, n] of authorCounts) if (n > topCount) { topAuthor = author; topCount = n; }
  const ebooks = items.filter((b) => /kindle|e-?book/i.test(b.binding)).length;
  const pages = items.reduce((n, b) => n + (b.pages || 0), 0);
  const lastDay = end < today ? end : today;

  const result = {
    label: periodLabel(kind, year, month),
    kind,
    items: [...items].sort((a, b) => (a.dateRead < b.dateRead ? 1 : -1)),
    highlight: highlight(items),
    books: items.length,
    pages,
    previousBooks: previous.length,
    previousLabel: periodLabel(kind, prevYear, prevMonth),
    ratingAvg: rated.length ? round(mean(rated.map((b) => b.rating)), 2) : null,
    fiveStars: rated.filter((b) => b.rating >= 5),
    lowest: minBy(rated, (b) => b.rating),
    longest: maxBy(withPages, (b) => b.pages),
    shortest: minBy(withPages, (b) => b.pages),
    oldest: minBy(withYear, (b) => b.year),
    newest: maxBy(withYear, (b) => b.year),
    medianAge: withYear.length ? Math.round(median(withYear.map((b) => yearOf(b.dateRead) - b.year))) : null,
    topAuthor: topCount > 1 ? topAuthor : null,
    topAuthorCount: topCount,
    newAuthors: newAuthors(books, items, start),
    authors: authorCounts.size,
    rereads: items.filter((b) => b.readCount > 1),
    reviews: items.filter((b) => b.review).length,
    ebookShare: Math.round((100 * ebooks) / items.length),
    pagesPerDay: pages / (daysBetween(start, lastDay) + 1),
    busiestMonth: kind === "year" ? busiestMonth(items) : null,
  };
  result.readerType = readerType(result);
  return result;
}

// Authors you read for the first time in this period
function newAuthors(books, items, start) {
  const before = new Set(books.filter((b) => isRead(b) && b.dateRead && b.dateRead < start).map((b) => b.author));
  return new Set(items.map((b) => b.author).filter((a) => a && !before.has(a))).size;
}

function busiestMonth(items) {
  const counts = new Array(12).fill(0);
  for (const b of items) counts[monthOf(b.dateRead) - 1]++;
  const best = counts.indexOf(Math.max(...counts));
  return [MONTHS_LONG[best], counts[best]];
}

// A tongue-in-cheek reading profile from the numbers of the period. The first matching rule wins.
export function readerType(r) {
  const longestPages = r.longest ? r.longest.pages : 0;
  const rules = [
    [r.medianAge !== null && r.medianAge >= 50, "Zeitreisende", "Deine Bücher waren im Mittel über 50 Jahre alt."],
    [r.rereads.length >= Math.max(2, Math.floor(r.books / 4)), "Wiederholungstäter:in", "Alte Lieblinge haben dich besonders oft zurückgeholt."],
    [r.ratingAvg !== null && r.ratingAvg >= 4.3, "Glückliche Hand", "Fast alles, was du gelesen hast, hat dich begeistert."],
    [r.ratingAvg !== null && r.ratingAvg <= 3.2, "Strenge Kritiker:in", "Volle Sterne gab es bei dir nur selten."],
    [r.books >= 2 && r.pages / r.books >= 450, "Ziegelstein-Bezwinger:in",
      `Im Schnitt ${Math.round(r.pages / r.books)} Seiten pro Buch, der dickste hatte ${longestPages}.`],
    [r.newAuthors >= Math.max(3, r.books * 0.7), "Entdecker:in", "Die meisten Autor:innen waren neu für dich."],
    [r.pagesPerDay >= 150, "Sprinter:in", `Du hast im Schnitt ${Math.round(r.pagesPerDay)} Seiten am Tag geschafft.`],
  ];
  const match = rules.find(([matches]) => matches);
  return match ? [match[1], match[2]] : ["Genussleser:in", "Ein schöner, ausgewogener Lesezeitraum."];
}
