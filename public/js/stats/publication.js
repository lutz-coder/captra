// Publication year of the read books (page "Erschienen").
// The bars (publicationPeriods) and the time line (ageTimeline) both use a compressed time axis, so every book fits in.

import { decimalYear, formatDate, yearOf } from "../data/dates.js";
import { formatYear, median } from "./common.js";

// Bars on a compressed time axis, like the age axis of the time line: new books in short periods, older ones in ever
// longer ones. → [{ label, from, to, books }] from the oldest period with a book to the newest
const STARTS = [1800, 1900, 1950, 1980, 1990, 2000, 2010];
export function publicationPeriods(books, thisYear) {
  const starts = [-Infinity, ...STARTS];
  for (let y = 2015; y <= thisYear; y += 5) starts.push(y);
  const periods = starts.map((from, i) => ({ from, to: (starts[i + 1] ?? thisYear + 1) - 1, books: [] }));
  for (const b of books) {
    if (b.year === null || b.year === undefined) continue;
    (periods.findLast((p) => b.year >= p.from) || periods[0]).books.push(b);
  }
  const first = periods.findIndex((p) => p.books.length), last = periods.findLastIndex((p) => p.books.length);
  return first < 0 ? [] : periods.slice(first, last + 1).map((p) => ({ ...p, era: eraOf(p.from, Infinity),
    label: p.from === -Infinity ? `vor ${STARTS[0]}` : p.from >= thisYear ? String(p.from) : `${p.from}–${String(p.to).slice(2)}`,
    books: p.books.sort((a, b) => a.year - b.year) }));
}

// How old were the books when you read them? (in years)
export function ageWhenRead(books) {
  const ages = books.filter((b) => b.dateRead && b.year !== null && b.year !== undefined)
    .map((b) => yearOf(b.dateRead) - b.year);
  if (!ages.length) return null;
  return {
    median: Math.round(median(ages)),
    newShare: Math.round((100 * ages.filter((a) => a <= 1).length) / ages.length),   // at most 1 year old
    count: ages.length,
  };
}

// ============================================================
// Time line "Wie alt waren deine Bücher?" (ui/charts/age_timeline.js)
// ============================================================
// One point per book: read date along the time axis, age of the book when you read it on a compressed
// axis (0, 1, 5, 10, 25, 50, 100, 250 years: the many new books spread out, the Odyssey still fits).
// Books older than AGE_MAX sit at the edge; their exact year is on the card. No book is left out.

export const AGE_TICKS = [0, 1, 5, 10, 25, 50, 100, 250];
export const AGE_MAX = 250;

// age in years → 0 (new) … 1 (AGE_MAX and older)
export function agePosition(age) {
  return Math.min(1, Math.log1p(Math.max(0, age)) / Math.log1p(AGE_MAX));
}

// Eras by publication year (colour of the point); "new" = at most 1 year old when read
export const ERAS = ["old", "early", "mid", "late", "new"];
export function eraOf(published, age) {
  if (age <= 1) return "new";
  if (published < 1900) return "old";
  if (published < 1950) return "early";
  if (published < 2000) return "mid";
  return "late";
}

const quantile = (sorted, q) => {
  const i = (sorted.length - 1) * q;
  const lo = Math.floor(i);
  return sorted[lo] + (sorted[Math.min(sorted.length - 1, lo + 1)] - sorted[lo]) * (i - lo);
};

export const BAND_MIN = 3;   // a month needs this many books for the band (middle half of the ages)

// books → { points: [...] (oldest read first), months: [{key, t, low, mid, high}], oldest }
export function ageTimeline(books) {
  const points = books.filter((b) => b.dateRead && b.year !== null && b.year !== undefined).map((b) => {
    const age = Math.max(0, yearOf(b.dateRead) - b.year);
    return {
      id: b.id, title: b.title, author: b.author, stars: b.rating || null,
      date: b.dateRead, t: decimalYear(b.dateRead), published: b.year, age,
      pos: agePosition(age), era: eraOf(b.year, age),
      readText: formatDate(b.dateRead), publishedText: formatYear(b.year),
    };
  }).sort((a, b) => a.t - b.t || a.pos - b.pos);
  const byMonth = new Map();
  for (const p of points) {
    const key = p.date.slice(0, 7);
    if (!byMonth.has(key)) byMonth.set(key, []);
    byMonth.get(key).push(p.pos);
  }
  const months = [...byMonth].filter(([, list]) => list.length >= BAND_MIN).map(([key, list]) => {
    const sorted = [...list].sort((a, b) => a - b);
    const [y, m] = key.split("-").map(Number);
    return { key, t: y + (m - 0.5) / 12, low: quantile(sorted, 0.25), mid: quantile(sorted, 0.5), high: quantile(sorted, 0.75) };
  });
  const oldest = points.reduce((o, p) => (!o || p.published < o.published ? p : o), null);
  return { points, months, oldest };
}

// Points that would cover each other move a little along the time axis (at most maxShift),
// alternately earlier and later. positions: [{a: time px, b: age px}] in drawing order → new a values.
export function spread(positions, radius, maxShift) {
  const placed = [];   // in time order, so only the last ones can be near
  const reach = maxShift * 2 + radius * 2;
  const free = (a, b) => {
    for (let i = placed.length - 1; i >= 0 && Math.abs(placed[i].a - a) <= reach; i -= 1) {
      if ((placed[i].a - a) ** 2 + (placed[i].b - b) ** 2 < (2 * radius) ** 2) return false;
    }
    return true;
  };
  return positions.map(({ a, b }) => {
    let best = a;
    for (let k = 0; k <= maxShift / radius * 2; k += 1) {
      const shift = (k % 2 ? 1 : -1) * Math.ceil(k / 2) * radius;
      if (free(a + shift, b)) { best = a + shift; break; }
    }
    placed.push({ a: best, b });
    return best;
  });
}
