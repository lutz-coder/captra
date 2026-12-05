// What the app makes of your Goodreads data copy (read in js/data/gdpr.js).
//
// apply() adds the reading sessions and progress to the books from the export:
//   - rereads without a read date get their real date
//   - every book gets its start date (dateStarted) and its progress (progress)
// Matched by title, as Goodreads writes it in both files.

import { READ, READING, isRead, shortTitle, titleKey } from "../data/books.js";
import { addDays, daysBetween, makeDate, weekday } from "../data/dates.js";
import { mean, median } from "./common.js";

export function apply(books, data) {
  if (!data || !(data.sessions || []).length) return books;
  const sessions = byTitle(data.sessions);
  const progress = byTitle(data.progress || []);
  return books.map((book) => {
    let b = book;
    const own = sessions.get(b.title) || sessions.get(titleKey(b.title)) || [];
    if (b.shelf === READ) b = applyRead(b, own);
    else if (b.shelf === READING) b = applyReading(b, own);
    const points = progress.get(b.title) || progress.get(titleKey(b.title)) || [];
    if (points.length && b.dateStarted) b = { ...b, progress: progressPoints(b, points) };
    return b;
  });
}

// File by title: once exactly as written, once simplified (titleKey)
function byTitle(items) {
  const index = new Map();
  const add = (key, item) => { if (!index.has(key)) index.set(key, []); index.get(key).push(item); };
  for (const item of items) {
    add(item.title, item);
    const key = titleKey(item.title);
    if (key !== item.title) add(key, item);
  }
  return index;
}

function applyRead(b, own) {
  const finished = own.filter((s) => s.state === "COMPLETED" && s.end).sort((x, y) => (x.end < y.end ? -1 : 1));
  if (!finished.length) return b;
  let result = b;
  if (!result.dateRead) result = { ...result, dateRead: finished[finished.length - 1].end };
  const match = finished.find((s) => s.end === result.dateRead);
  if (match && match.start && match.start <= result.dateRead) result = { ...result, dateStarted: match.start };
  return result;
}

// Reading now according to the export. If the newest session in the data copy is already finished
// (the copy is newer than the export), the book counts as read.
function applyReading(b, own) {
  if (!own.length) return b;
  const rank = (s) => (s.end || s.start || "") + (s.state === "READING" ? "1" : "0");
  const latest = own.reduce((best, s) => (rank(s) > rank(best) ? s : best));
  if (latest.state === "COMPLETED" && latest.end) {
    return applyRead({ ...b, shelf: READ, readCount: Math.max(1, b.readCount) }, [latest]);
  }
  if (latest.state === "READING" && latest.start) return { ...b, dateStarted: latest.start };
  return b;
}

// Progress [day, share] between start and end of this session, rising only
function progressPoints(b, points) {
  const end = b.shelf === READ && b.dateRead ? b.dateRead : "9999-12-31";
  const result = [];
  let best = 0;
  for (const p of points) {
    const day = localDay(p.at);
    if (!(b.dateStarted <= day && day <= end)) continue;
    let share;
    if (p.percent !== undefined && p.percent !== null) share = p.percent / 100;
    else if (b.pages) share = p.page / b.pages;
    else continue;
    share = Math.min(1, Math.max(0, share));
    if (share > best) {
      best = share;
      result.push([day, Math.round(share * 10000) / 10000]);
    }
  }
  return result;
}

// ============================================================
// Uhrzeit: Goodreads speichert UTC, du liest in deutscher Zeit
// ============================================================

// "2026-06-23T06:47:27" (UTC) → day in German time ("2026-06-23").
// Summer time runs from the last Sunday in March to the last Sunday in October, each at 1 am UTC.
export function localDay(moment) {
  const day = moment.slice(0, 10);
  const year = Number(day.slice(0, 4));
  const hour = Number(moment.slice(11, 13));
  const start = lastSunday(year, 3);
  const end = lastSunday(year, 10);
  const summer = (day > start || (day === start && hour >= 1)) && (day < end || (day === end && hour < 1));
  return hour + (summer ? 2 : 1) >= 24 ? addDays(day, 1) : day;
}

function lastSunday(year, month) {
  const last = addDays(makeDate(month === 12 ? year + 1 : year, month === 12 ? 1 : month + 1, 1), -1);
  return addDays(last, -((weekday(last) - 6 + 7) % 7));
}

// ============================================================
// Reading duration (page "Verlauf")
// ============================================================

const DURATION_BUCKETS = [[1, "1 Tag"], [3, "2–3 Tage"], [7, "4–7 Tage"], [14, "1–2 Wochen"],
  [30, "2–4 Wochen"], [null, "länger"]];

// How many days a book took: start and end on the same day = 1 day
export function readingDays(b) {
  return isRead(b) && b.dateRead && b.dateStarted ? daysBetween(b.dateStarted, b.dateRead) + 1 : null;
}

// Reading duration of finished books with a start date: average, median, distribution, records.
// Audiobooks do not count for the page record.
export function durations(books, formats = {}) {
  const rows = books.map((b) => [readingDays(b), b]).filter(([d]) => d).sort((x, y) => x[0] - y[0]);
  if (!rows.length) return null;
  const days = rows.map(([d]) => d);
  let lower = 1;
  const buckets = DURATION_BUCKETS.map(([upper, label]) => {
    const titles = rows.filter(([d]) => d >= lower && (upper === null || d <= upper)).map(([, b]) => shortTitle(b));
    lower = (upper || 0) + 1;
    return { label, count: titles.length, titles };
  });
  const withPages = rows.filter(([, b]) => b.pages && formats[b.id] !== "audio").map(([d, b]) => [b.pages / d, b]);
  return {
    count: rows.length,
    average: mean(days),
    median: median(days),
    oneDay: days.filter((d) => d === 1).length,
    fastest: rows[0],
    longest: rows[rows.length - 1],
    buckets,
    fastestPages: withPages.reduce((best, r) => (!best || r[0] > best[0] ? r : best), null),
  };
}
