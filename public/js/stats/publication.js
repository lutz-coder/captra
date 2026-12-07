// Publication year of the read books (page "Erschienen").
//
// Very old single books (e.g. the Odyssey) can be left out of the bars and listed below, so they do not
// blow up the axis (splitOutliers). The time line (ageTimeline) always shows every book.

import { shortTitle } from "../data/books.js";
import { decimalYear, formatDate, yearOf } from "../data/dates.js";
import { formatYear, median } from "./common.js";
import { LANG } from "../i18n.js";

// Separates very old single books: the oldest book counts as an outlier as long as more than
// maxGap years lie between it and the next younger one. Returns: [normal books, outliers], sorted by year.
export function splitOutliers(books, maxGap = 50) {
  const dated = books.filter((b) => b.year !== null && b.year !== undefined).sort((a, b) => a.year - b.year);
  const outliers = [];
  while (dated.length > 1 && dated[1].year - dated[0].year > maxGap) outliers.push(dated.shift());
  return [dated, outliers];
}

const SIZE = { year: 1, decade: 10, century: 100 };

function groupNumber(year, unit) {
  return Math.floor(year / SIZE[unit]);
}

function groupLabel(n, unit) {
  if (unit === "year") return formatYear(n);
  if (LANG === "en") {
    const nth = (k) => k + ([, "st", "nd", "rd"][k % 100 >> 3 ^ 1 && k % 10] || "th");   // 1st, 2nd, 11th, 21st
    if (unit === "decade") return n >= 0 ? `${n * 10}s` : `${-n * 10}s BC`;
    return n >= 0 ? `${nth(n + 1)} c.` : `${nth(-n)} c. BC`;
  }
  if (unit === "decade") return n >= 0 ? `${n * 10}er` : `${-n * 10}er v. Chr.`;
  return n >= 0 ? `${n + 1}. Jh.` : `${-n}. Jh. v. Chr.`;
}

// Number of books per publication year, decade or century, empty sections with 0
export function publicationGroups(books, unit = "decade") {
  const years = books.map((b) => b.year).filter((y) => y !== null && y !== undefined);
  if (!years.length) return [];
  const counts = new Map();
  for (const y of years) counts.set(groupNumber(y, unit), (counts.get(groupNumber(y, unit)) || 0) + 1);
  const keys = [...counts.keys()];
  const result = [];
  for (let n = Math.min(...keys); n <= Math.max(...keys); n++) result.push([groupLabel(n, unit), counts.get(n) || 0]);
  return result;
}

// The titles for each group (for the box below the chart)
export function publicationTitles(books, unit = "decade") {
  const dated = books.filter((b) => b.year !== null && b.year !== undefined).sort((a, b) => a.year - b.year);
  if (!dated.length) return [];
  const groups = new Map();
  for (const b of dated) {
    const n = groupNumber(b.year, unit);
    if (!groups.has(n)) groups.set(n, []);
    groups.get(n).push(`${shortTitle(b)} (${formatYear(b.year)})`);
  }
  const keys = [...groups.keys()];
  const result = [];
  for (let n = Math.min(...keys); n <= Math.max(...keys); n++) result.push(groups.get(n) || []);
  return result;
}

// One point per book with read date and publication year:
//   read: read date as a fraction (2025.5 = middle of 2025), published: publication year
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
