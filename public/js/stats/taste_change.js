// Taste over the years (in Rückblick).
//
// Three angles, all from the book DNA of your read books (ui/dna.js):
//   axesByYear()   per year the average of the axes (e.g. how heavy, how demanding) → lines
//   axesByMonth()  the same per month, rolling over ROLLING_MONTHS months (otherwise it jumps wildly)
//   tagShift()     which tags became more or less frequent (earlier against the last two years)
//   likedByPeriod() what you liked when: one taste model per period
//                  (stats/taste.js), with its strongest features

import { isRead } from "../data/books.js";
import { AXES, TAG_NAMES, usable } from "./dna.js";
import { fitTaste, tasteProfile } from "./taste.js";
import { mean } from "./common.js";

export const MIN_PER_YEAR = 5;      // fewer books in a year: too random for an average
const MIN_PER_PERIOD = 20;          // a taste model per period needs this many rated books
export const SHOWN_AXES = ["weight", "tempo", "style", "mood", "humor"];

const yearOf = (b) => Number(String(b.dateRead || "").slice(0, 4)) || 0;

// read books with a certain DNA: [{ book, dna, year }]
function withDna(books, dnaById) {
  return books.filter((b) => isRead(b) && b.dateRead && usable(dnaById[b.id])).map((b) => ({ book: b, dna: dnaById[b.id], year: yearOf(b) }));
}

// { years: [2019, …], series: [{ axis, name, values: [3.1, …] }] }  (null for years with too few books)
export function axesByYear(books, dnaById) {
  const items = withDna(books, dnaById);
  const counts = new Map();
  for (const i of items) counts.set(i.year, (counts.get(i.year) || 0) + 1);
  const years = [...counts.entries()].filter(([, n]) => n >= MIN_PER_YEAR).map(([y]) => y).sort((a, b) => a - b);
  const series = SHOWN_AXES.map((axis) => {
    const index = AXES.findIndex(([n]) => n === axis);
    const [, left, right, name] = AXES[index];
    const values = years.map((y) => Math.round(mean(items.filter((i) => i.year === y).map((i) => i.dna.axes[index])) * 100) / 100);
    return { axis, name, left, right, values };
  });
  return { years, counts: years.map((y) => counts.get(y)), series };
}

export const ROLLING_MONTHS = 6;

// Per month: average of the books from the last ROLLING_MONTHS months (this one included).
// Months with fewer than MIN_PER_YEAR books in the window: null (gap in the line).
// { months: ["2024-01", …], series: [...] }
export function axesByMonth(books, dnaById, today) {
  const items = withDna(books, dnaById).map((i) => ({ ...i, month: String(i.book.dateRead).slice(0, 7) }));
  if (!items.length) return { months: [], series: SHOWN_AXES.map((axis) => ({ axis, values: [] })) };
  const first = items.reduce((m, i) => (i.month < m ? i.month : m), "9999-99");
  const last = String(today).slice(0, 7);
  const months = [];
  for (let [y, m] = first.split("-").map(Number); `${y}-${String(m).padStart(2, "0")}` <= last; m === 12 ? (y++, m = 1) : m++) {
    months.push(`${y}-${String(m).padStart(2, "0")}`);
  }
  const index = (month) => { const [y, m] = month.split("-").map(Number); return y * 12 + m; };
  const windows = months.map((month) => items.filter((i) => index(month) - index(i.month) >= 0 && index(month) - index(i.month) < ROLLING_MONTHS));
  const keep = windows.map((w) => w.length >= MIN_PER_YEAR);
  const start = keep.indexOf(true);
  const series = SHOWN_AXES.map((axis) => {
    const a = AXES.findIndex(([n]) => n === axis);
    const [, left, right, name] = AXES[a];
    return { axis, name, left, right, values: windows.map((w, k) => (keep[k] ? Math.round(mean(w.map((i) => i.dna.axes[a])) * 100) / 100 : null)).slice(Math.max(0, start)) };
  });
  return { months: start < 0 ? [] : months.slice(start), series };
}

// Tags earlier (everything before the last two years) against now (the last two years).
// Returns { from, to, more: [{ tag, name, before, now }], less: [...] }, shares 0–1. null when too few.
export function tagShift(books, dnaById, today) {
  const items = withDna(books, dnaById);
  const thisYear = Number(String(today).slice(0, 4));
  const before = items.filter((i) => i.year && i.year < thisYear - 1);
  const now = items.filter((i) => i.year >= thisYear - 1);
  if (before.length < 15 || now.length < 10) return null;
  const share = (list, tag) => list.filter((i) => (i.dna.tags || []).includes(tag)).length / list.length;
  const rows = Object.keys(TAG_NAMES).map((tag) => ({ tag, name: TAG_NAMES[tag], before: share(before, tag), now: share(now, tag) }))
    .filter((r) => Math.abs(r.now - r.before) >= 0.07);
  const firstYear = Math.min(...before.map((i) => i.year));
  return {
    from: `${firstYear}–${thisYear - 2}`, to: `${thisYear - 1}–${thisYear}`,
    more: rows.filter((r) => r.now > r.before).sort((a, b) => (b.now - b.before) - (a.now - a.before)).slice(0, 4),
    less: rows.filter((r) => r.now < r.before).sort((a, b) => (a.now - a.before) - (b.now - b.before)).slice(0, 4),
  };
}

// Periods with enough rated books: combine years from the back (newest) until it is enough.
// rows: training data from taste.js trainingRows. Returns: [{ label, count, likes: [text], dislikes: [text] }]
export function likedByPeriod(rows) {
  const byYear = new Map();
  for (const r of rows) {
    const y = yearOf(r.book);
    if (!y) continue;
    if (!byYear.has(y)) byYear.set(y, []);
    byYear.get(y).push(r);
  }
  const years = [...byYear.keys()].sort((a, b) => b - a);
  const periods = [];
  let current = [];
  let span = [];
  for (const y of years) {
    current = current.concat(byYear.get(y));
    span.push(y);
    if (current.length >= MIN_PER_PERIOD) {
      periods.push({ span: [...span], rows: current });
      current = [];
      span = [];
    }
  }
  if (current.length && periods.length) {   // add the rest to the oldest period
    const last = periods[periods.length - 1];
    last.span.push(...span);
    last.rows = last.rows.concat(current);
  }
  return periods.reverse().map(({ span: s, rows: list }) => {
    const model = fitTaste(list);
    const profile = tasteProfile(model, list, 3);
    const from = Math.min(...s);
    const to = Math.max(...s);
    return { label: from === to ? String(from) : `${from}–${to}`, count: list.length,
      likes: profile.likes.map((i) => i.more), dislikes: profile.dislikes.map((i) => i.more) };
  }).filter((p) => p.likes.length || p.dislikes.length);
}
