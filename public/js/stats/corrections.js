// Corrections for gaps in the Goodreads export.
//
// When you read a book a second time, Goodreads no longer writes a read date into the
// CSV ("Date Read" stays empty), although the reading challenge counts the session.
// Two ways to get the date back:
//   1. Estimate: the CSV is sorted roughly by last activity. A reread therefore sits
//      between books you finished around the same time. If both neighbours are in the
//      same year, we take the date in their middle.
//   2. Enter it yourself: a month you choose in the app always wins.
// With the Goodreads data copy rereads have their real date, then neither is needed.

import { READING, isRead, titleKey } from "../data/books.js";
import { addDays, daysBetween, makeDate, yearOf } from "../data/dates.js";

export const NOT_READ_AGAIN = "none";   // choice "nicht mitzählen": the book stays without a date

const isUndatedReread = (b) => isRead(b) && !b.dateRead && b.readCount > 1;

// Read books with several sessions but without a read date
export function undatedRereads(books) {
  return books.filter(isUndatedReread)
    .sort((a, b) => a.author.localeCompare(b.author, "de") || a.title.localeCompare(b.title, "de"));
}

// Estimates the read date of rereads from their neighbours in the CSV (books in CSV order).
// Returns: { Book Id: "2026-05-14" }
export function estimateRereadDates(books) {
  const ordered = [...books].sort((a, b) => a.pos - b.pos);
  const dated = ordered.map((b, i) => [i, b.dateRead]).filter(([, d]) => d);
  const estimates = {};
  ordered.forEach((b, i) => {
    if (!isUndatedReread(b)) return;
    const before = [...dated].reverse().find(([j]) => j < i);
    const after = dated.find(([j]) => j > i);
    if (before && after && yearOf(before[1]) === yearOf(after[1])) {
      estimates[b.id] = addDays(before[1], Math.floor(daysBetween(before[1], after[1]) / 2));
    }
  });
  return estimates;
}

// Start dates. own: the ones you entered on the book page { titleKey: "2026-11-20" } (settings.start_dates), they win
// over everything; seen: the day the app first saw a book on "currently-reading" (settings.started_seen), only where
// no start date is known. A start after the end does not count.
export function applyStartDates(books, own = {}, seen = {}) {
  if (!Object.keys(own || {}).length && !Object.keys(seen || {}).length) return books;
  return books.map((b) => {
    const key = titleKey(b.title);
    const fits = (start) => start && (b.shelf === READING || !b.dateRead || start <= b.dateRead);
    if (fits((own || {})[key])) return own[key] === b.dateStarted ? b : { ...b, dateStarted: own[key] };
    if (b.dateStarted) return b;
    const start = (seen || {})[key];
    return start && (b.shelf === READING || (b.dateRead && start <= b.dateRead)) ? { ...b, dateStarted: start } : b;
  });
}

// Sets read dates for rereads. readDates: your choice { Book Id: "2026-05" } or
// { Book Id: "none" }. Without a choice it is estimated. A chosen month counts from the 1st.
export function applyReadDates(books, readDates, estimate = true) {
  const estimates = estimate ? estimateRereadDates(books) : {};
  return books.map((b) => {
    if (b.dateRead) return b;
    const choice = (readDates || {})[b.id];
    if (choice && choice !== NOT_READ_AGAIN) {
      const m = /^(\d{4})-(\d{1,2})$/.exec(choice);
      return m ? { ...b, dateRead: makeDate(Number(m[1]), Number(m[2]), 1) } : b;
    }
    if (!choice && estimates[b.id]) return { ...b, dateRead: estimates[b.id] };
    return b;
  });
}
