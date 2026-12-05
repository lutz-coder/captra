// Books and pages over time (page "Verlauf").

import { isRead, shortTitle } from "../data/books.js";
import { MONTHS, monthOf, yearOf } from "../data/dates.js";
import { formatOf } from "./formats.js";

const STEPS_PER_YEAR = { month: 12, quarter: 4, year: 1 };

// Read books with a date, grouped per month, quarter or year: [[label, books], …].
// Empty sections are included with [], so the time axis has no gaps.
export function groupByTime(books, unit) {
  const dated = books.filter((b) => isRead(b) && b.dateRead).sort((a, b) => (a.dateRead < b.dateRead ? -1 : 1));
  if (!dated.length) return [];
  const steps = STEPS_PER_YEAR[unit];
  // running number, e.g. for quarters: 2025*4 + 1 for Q2 2025
  const bucket = (date) => yearOf(date) * steps + Math.floor(((monthOf(date) - 1) * steps) / 12);
  const label = (n) => {
    const year = Math.floor(n / steps);
    const step = n % steps;
    if (unit === "month") return `${MONTHS[step]} ${String(year).slice(2)}`;
    if (unit === "quarter") return `Q${step + 1} ${String(year).slice(2)}`;
    return String(year);
  };
  const groups = new Map();
  for (const b of dated) {
    const n = bucket(b.dateRead);
    if (!groups.has(n)) groups.set(n, []);
    groups.get(n).push(b);
  }
  const numbers = [...groups.keys()];
  const result = [];
  for (let n = Math.min(...numbers); n <= Math.max(...numbers); n++) result.push([label(n), groups.get(n) || []]);
  return result;
}

// Read books (metric "books") or pages ("pages") per month, quarter or year: [[label, number], …]
export function readOverTime(books, metric = "books", unit = "month") {
  return groupByTime(books, unit).map(([label, items]) =>
    [label, metric === "books" ? items.length : items.reduce((n, b) => n + (b.pages || 0), 0)]);
}

// Like readOverTime, but split by read ("book"), listened ("audio") and not set yet ("open")
export function splitOverTime(books, formats, metric = "books", unit = "month") {
  return groupByTime(books, unit).map(([label, items]) => {
    const counts = { book: 0, audio: 0, open: 0 };
    for (const b of items) counts[formatOf(b, formats)] += metric === "books" ? 1 : b.pages || 0;
    return [label, counts];
  });
}

// General: split by any grouping.
//   groupOf: book → group (e.g. "de"), groups: all groups, e.g. ["de", "en", "open"]
export function splitOverTimeBy(books, groupOf, groups, metric = "books", unit = "month") {
  return groupByTime(books, unit).map(([label, items]) => {
    const counts = Object.fromEntries(groups.map((g) => [g, 0]));
    for (const b of items) counts[groupOf(b)] += metric === "books" ? 1 : b.pages || 0;
    return [label, counts];
  });
}

// The titles for each section (for the box below the chart)
export function titlesOverTime(books, unit = "month") {
  return groupByTime(books, unit).map(([, items]) => items.map(shortTitle));
}

// Laufende Summe: [2, 0, 3] → [2, 2, 5]
export function cumulative(values) {
  let total = 0;
  return values.map((v) => (total += v));
}

// State on every day (for "Insgesamt"): from the 1st of the first month until today or the end of the month
// of the last book. Returns: { days, books, pages, monthIndex } (monthIndex: number of the month in
// groupByTime(…, "month"), so a tap can show the month)
export function dailyTotals(books, until = "") {
  const dated = books.filter((b) => isRead(b) && b.dateRead).sort((a, b) => (a.dateRead < b.dateRead ? -1 : 1));
  if (!dated.length) return { days: [], books: [], pages: [], monthIndex: [] };
  const first = `${dated[0].dateRead.slice(0, 7)}-01`;
  const lastBook = dated[dated.length - 1].dateRead;
  const end = until && until > lastBook ? until : lastBook;
  const perDay = new Map();
  for (const b of dated) {
    const d = perDay.get(b.dateRead) || [0, 0];
    perDay.set(b.dateRead, [d[0] + 1, d[1] + (b.pages || 0)]);
  }
  const result = { days: [], books: [], pages: [], monthIndex: [] };
  let n = 0;
  let p = 0;
  const start = new Date(`${first}T12:00:00Z`);
  const startMonth = yearOf(first) * 12 + monthOf(first) - 1;
  for (let t = start; ; t = new Date(t.getTime() + 86400000)) {
    const day = t.toISOString().slice(0, 10);
    if (day > end) break;
    const [count, pages] = perDay.get(day) || [0, 0];
    n += count;
    p += pages;
    result.days.push(day);
    result.books.push(n);
    result.pages.push(p);
    result.monthIndex.push(yearOf(day) * 12 + monthOf(day) - 1 - startMonth);
  }
  return result;
}
