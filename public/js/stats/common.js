// Shared building blocks for all statistics: filters, writing numbers nicely, average.

import { isRead } from "../data/books.js";
import { yearOf, monthOf } from "../data/dates.js";
import { LANG, LOCALE } from "../i18n.js";

// Read books, optionally only in the period start–end (by read date, both as "2026-01-01").
// Without a period, books without a read date are included too.
export function readBooks(books, start = null, end = null) {
  const read = books.filter(isRead);
  if (!start && !end) return read;
  return read.filter((b) => b.dateRead && (!start || b.dateRead >= start) && (!end || b.dateRead <= end));
}

// All years in which you finished something (newest first)
export function readYears(books) {
  return [...new Set(books.filter((b) => isRead(b) && b.dateRead).map((b) => yearOf(b.dateRead)))].sort((a, b) => b - a);
}

// All [year, month] in which you finished something (newest first)
export function readMonths(books) {
  const keys = new Set(books.filter((b) => isRead(b) && b.dateRead).map((b) => b.dateRead.slice(0, 7)));
  return [...keys].sort().reverse().map((k) => [yearOf(k), monthOf(k + "-01")]);
}

// -800 → "ca. 800 v. Chr."
export function formatYear(year) {
  if (year >= 0) return String(year);
  return LANG === "en" ? `c. ${-year} BC` : `ca. ${-year} v. Chr.`;
}

// In the language of the interface: 12345.6 → "12.345,6" (English "12,345.6")
export function formatNumber(value, decimals = 0) {
  return new Intl.NumberFormat(LOCALE, { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(value);
}

export function mean(values) {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
}

export function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// Value at a point of the sorted list: quantile(values, 0.1) = 10 % value (linear in between)
export function quantile(values, q) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const pos = (sorted.length - 1) * q;
  const low = Math.floor(pos);
  const high = Math.min(sorted.length - 1, low + 1);
  return sorted[low] + (sorted[high] - sorted[low]) * (pos - low);
}

export function round(value, decimals = 0) {
  const f = 10 ** decimals;
  return Math.round(value * f) / f;
}

export function sum(values) {
  return values.reduce((a, b) => a + b, 0);
}

// Sort a list by several keys: sortBy(books, (b) => [b.author, b.title])
export function sortBy(items, key) {
  return [...items].sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    for (let i = 0; i < ka.length; i++) {
      if (ka[i] < kb[i]) return -1;
      if (ka[i] > kb[i]) return 1;
    }
    return 0;
  });
}

export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
