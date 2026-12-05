// Publication year of the read books (page "Erschienen").
//
// The year axis in the scatter chart is even (linear): every year gets the same
// space. Very old single books (e.g. the Odyssey) can be shown separately below,
// so they do not blow up the axis (splitOutliers).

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
export function publicationVsRead(books) {
  return books.filter((b) => b.dateRead && b.year !== null && b.year !== undefined).map((b) => ({
    read: Math.round(decimalYear(b.dateRead) * 10000) / 10000,
    published: b.year,
    title: b.title,
    author: b.author,
    readText: formatDate(b.dateRead),
    publishedText: formatYear(b.year),
    id: b.id,
  }));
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

// Axes for the scatter chart, even:
//   read date: from the first to the last read date (some margin), ticks every quarter (or less often)
//   publication year: from the oldest to the newest book, ticks at round years
export const YEAR_STEPS = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000];   // possible distances of the year ticks
export const MAX_YEAR_TICKS = 9;   // at most this many years on the axis

export function scatterAxes(points) {
  if (!points.length) return null;
  const reads = points.map((p) => p.read);
  const years = points.map((p) => p.published);
  const readMin = Math.min(...reads) - 0.03;
  const readMax = Math.max(...reads) + 0.03;
  // ticks every quarter; when you have used the app longer, every half or whole year
  const readSpan = readMax - readMin;
  const readStep = readSpan <= 2.5 ? 0.25 : readSpan <= 5 ? 0.5 : 1;
  const readTicks = [];
  for (let t = Math.ceil(readMin / readStep) * readStep; t <= readMax + 1e-9; t += readStep) readTicks.push(Math.round(t * 10000) / 10000);

  const oldest = Math.min(...years);
  const newest = Math.max(...years);
  const span = Math.max(1, newest - oldest);
  const step = YEAR_STEPS.find((s) => span / s <= MAX_YEAR_TICKS - 1) || 1000;
  const yearMin = Math.floor(oldest / step) * step;
  const yearMax = Math.ceil((newest + 0.5) / step) * step;
  const yearTicks = [];
  for (let y = yearMin; y <= yearMax; y += step) yearTicks.push(y);
  return { readMin, readMax, readTicks, yearMin, yearMax, yearTicks };
}
