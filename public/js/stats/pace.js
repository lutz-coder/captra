// Reading pace: pages per day, books per month, days per book, and "Wann du gelesen hast" in Verlauf.
//
// Based on books with a read date. For the pace sheet the pages of a book count
// fully on the day you finished it. Over longer periods that evens out.

import { isRead } from "../data/books.js";
import { addDays, daysBetween, formatDate, makeDate, monthOf, yearOf } from "../data/dates.js";
import { mean, round, sum } from "./common.js";

function finishedBetween(books, start, end) {
  return books.filter((b) => isRead(b) && b.dateRead && b.dateRead >= start && b.dateRead <= end);
}

// Average pages per day in the last `days` days (today included)
export function pagesPerDay(books, days, today) {
  const finished = finishedBetween(books, addDays(today, -(days - 1)), today);
  return finished.length ? sum(finished.map((b) => b.pages || 0)) / days : null;
}

// Metrics for a period start–end
export function pace(books, start, end) {
  const finished = finishedBetween(books, start, end);
  const days = daysBetween(start, end) + 1;
  if (!finished.length || days <= 0) return null;
  const pages = sum(finished.map((b) => b.pages || 0));
  return {
    books: finished.length,
    pages,
    days,
    pagesPerDay: pages / days,
    booksPerMonth: (finished.length / days) * 30.44,
    daysPerBook: days / finished.length,
  };
}

// pace in three windows: last 30 days, this year (from February on: in January a single book would distort it),
// since your reading data begins
export function paceWindows(books, today) {
  const dated = books.filter((b) => isRead(b) && b.dateRead).map((b) => b.dateRead);
  if (!dated.length) return [];
  const first = dated.reduce((a, b) => (a < b ? a : b));
  const windows = [
    ["Letzte 30 Tage", addDays(today, -29)],
    [`Seit Januar ${yearOf(today)}`, makeDate(yearOf(today), 1, 1)],
    [`Seit ${first.slice(5, 7)}/${first.slice(0, 4)}`, first],
  ];
  if (monthOf(today) === 1) windows.splice(1, 1);
  return windows.map(([label, start]) => {
    const numbers = pace(books, start, today);
    return numbers ? { label, ...numbers } : null;
  }).filter(Boolean);
}

// ============================================================
// Pages per day (spread over the reading days)
// ============================================================

export const MAX_READING_DAYS = 90;   // no book is "in progress" longer than this: then the last 90 days count
export const FALLBACK_DAYS = 7;       // reading duration when the date added is missing or after the read date

// From when to when you (probably) read a book: [first day, last day] or null.
// With your Goodreads data copy we know the real start date. Otherwise the time from
// adding to finishing counts. In both cases at most the last 90 days.
export function readingPeriod(b) {
  if (!(isRead(b) && b.dateRead)) return null;
  const end = b.dateRead;
  const begin = b.dateStarted || b.dateAdded;
  if (begin && begin <= end) {
    const days = Math.min(daysBetween(begin, end), MAX_READING_DAYS - 1);
    return [addDays(end, -days), end];
  }
  return [addDays(end, -(FALLBACK_DAYS - 1)), end];
}

// The pages of a book spread over its reading days: { "2026-11-01": 33.3, … }.
// Without progress evenly (300 pages in 3 days = 100 per day). With progress from the
// data copy as you really read: from 20 % to 50 % in two days = 30 % of the pages.
export function pagesByDay(b) {
  const period = readingPeriod(b);
  if (!period || !b.pages) return {};
  const [first, last] = period;
  // Checkpoints: [day, share in the evening]. 0 % before the first day, 100 % on the last day.
  const points = [[addDays(first, -1), 0]];
  for (const [day, share] of b.progress || []) {
    const clamped = day < first ? first : day > last ? last : day;
    if (share > points[points.length - 1][1]) points.push([clamped, share]);
  }
  points.push([last, 1]);
  const result = {};
  for (let i = 1; i < points.length; i++) {
    const [day0, share0] = points[i - 1];
    const [day1, share1] = points[i];
    const pages = (share1 - share0) * b.pages;
    const days = Math.max(1, daysBetween(day0, day1));
    for (let k = 0; k < days; k++) {
      const day = addDays(day1, -k);
      result[day] = (result[day] || 0) + pages / days;
    }
  }
  return result;
}

// Pages per day over all books (parallel books add up), without gaps from start to end:
// [{ date, pages, titles }]
export function dailyPages(books, start = null, end = null, shortTitle = (b) => b.title) {
  const perDay = {};
  const titles = {};
  for (const b of books) {
    for (const [day, pages] of Object.entries(pagesByDay(b))) {
      perDay[day] = (perDay[day] || 0) + pages;
      if (pages >= 0.5) (titles[day] = titles[day] || []).push(shortTitle(b));
    }
  }
  const days = Object.keys(perDay).sort();
  if (!days.length) return [];
  const from = start || days[0];
  const to = end || days[days.length - 1];
  const result = [];
  for (let day = from; day <= to; day = addDays(day, 1)) {
    result.push({ date: day, pages: round(perDay[day] || 0, 2), titles: titles[day] || [] });
  }
  return result;
}

// Moving average over the last `window` values (smooths the line)
export function movingAverage(values, window = 7) {
  return values.map((_, i) => round(mean(values.slice(Math.max(0, i - window + 1), i + 1)), 1));
}

export { formatDate };
