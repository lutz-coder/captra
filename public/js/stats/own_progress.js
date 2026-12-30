// Reading progress you enter yourself in the app, instead of updating it on Goodreads.
//
// Stored in the settings (so synced with all devices):
//   settings.own_progress = { titleKey: [["2026-11-25", 120, "page"], ["2026-11-27", 45, "percent"], …] }
// The key is the simplified title (data/books.js titleKey), so it also works for books
// that are only on the live shelf and have no Book Id from the export yet.
// Per day the last entry counts. You can enter pages or percent.
//
// The entries count for the forecast only as "at least" (stats/reading_forecast.js, 6.): paces too slow to reach
// them drop out, and the pages read so far are never below your entry. An old entry never makes you slower.
// "Gerade lese ich" also shows how far you should be according to the forecast (expected) and how far you are
// according to your entry (actual).
// All intermediate states stay stored.

import { titleKey } from "../data/books.js";
import { addDays, today } from "../data/dates.js";

export const UNITS = { page: "Seite", percent: "Prozent" };

// Share 0–1 from an entry, null if it cannot be converted (page without a page count)
export function shareOf(value, unit, pages) {
  if (unit === "percent") return Math.min(1, Math.max(0, value / 100));
  if (unit === "page" && pages) return Math.min(1, Math.max(0, value / pages));
  return null;
}

// Check the input. Returns an error text or "" when everything is fine.
export function checkEntry(value, unit, pages) {
  if (!Number.isFinite(value) || value < 0) return "Bitte eine Zahl eintragen.";
  if (unit === "percent" && value > 100) return "Prozent gehen nur bis 100.";
  if (unit === "page" && pages && value > pages) return `Das Buch hat nur ${pages} Seiten.`;
  if (!(unit in UNITS)) return "Seite oder Prozent?";
  return "";
}

// New entry. Returns a new object (the old one stays), replaces an entry from the same day.
export function addEntry(entries, title, day, value, unit) {
  const key = titleKey(title);
  const list = (entries[key] || []).filter(([d]) => d !== day);
  list.push([day, value, unit]);
  list.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return { ...entries, [key]: list };
}

// Delete an entry (by its day)
export function removeEntry(entries, title, day) {
  const key = titleKey(title);
  const list = (entries[key] || []).filter(([d]) => d !== day);
  const result = { ...entries };
  if (list.length) result[key] = list;
  else delete result[key];
  return result;
}

export const entriesFor = (entries, book) => (entries || {})[titleKey(book.title)] || [];

// The newest entry as readable text: "Seite 120 von 350 (34 %)" or "45 %"
export function entryText([, value, unit], pages) {
  if (unit === "percent") return pages ? `${value} % (ca. Seite ${Math.round((value / 100) * pages)})` : `${value} %`;
  return pages ? `Seite ${value} von ${pages} (${Math.round((100 * value) / pages)} %)` : `Seite ${value}`;
}

// Expected against actual. item: a row from readingForecast() with expectedOn(day) → share 0–1.
//   expected:  where you are today according to the forecast (state until last night, the same all day)
//   actual:    your last entry (share), actualDay: its day
//   then:      what it is compared with (always today's expectation)
//   diff:      actual - then (positive = faster than expected), in percentage points
//   atLeast:   older entry, already above the expectation: at least this far ahead
//   stale:     older entry below the expectation: no judgement (nothing entered since)
// The expectation is set once a day, at midnight: the state you should have reached by the
// evening before. It stays the same all day and is exactly the number the forecast
// ("fertig in …") uses. A book started today is at 0 %.
export function compareProgress(item, entries, day = today()) {
  const pages = item.pages || null;
  const expected = item.started && item.expectedOn && pages ? Math.min(0.99, item.expectedOn(addDays(day, -1))) : null;
  let last = null;
  for (let i = entries.length - 1; i >= 0; i--) {
    const share = shareOf(entries[i][1], entries[i][2], pages);
    if (share !== null && (!item.book.dateStarted || entries[i][0] >= item.book.dateStarted)) { last = [entries[i][0], share]; break; }
  }
  if (!last) return { expected, actual: null, actualDay: null, then: null, diff: null };
  // Always compared with the expectation of now. Comparing an older entry with the expectation
  // of its own day would show someone who listened to 66 % on day one as "46 % ahead of the
  // forecast" two days later, although the forecast was at 65 % by then.
  //   entry from today:    actual − expected
  //   older entry:         if it is already above today's expectation, you are AT LEAST this far ahead
  //                        (atLeast). If it is below, nobody knows: you may have read on since
  //                        (stale, no judgement).
  let then = null;
  let diff = null;
  let atLeast = false;
  let stale = false;
  if (expected !== null) {
    then = expected;
    diff = Math.round(100 * last[1]) - Math.round(100 * expected);   // from rounded percent, as shown
    if (last[0] !== day) {
      if (diff >= 0) atLeast = true;
      else { stale = true; diff = null; }
    }
  }
  return { expected, actual: last[1], actualDay: last[0], then, diff, atLeast, stale };
}

// All books you are reading together. items: rows from readingForecast(); entriesOf(item) → its entries.
// read: pages by your entries (a book without an entry counts 0), expected: pages by the forecast (at least your entry),
// pages: all pages of all books with a page count, withoutEntry: how many of them have no entry
export function totalProgress(items, entriesOf, day = today()) {
  const sum = { read: 0, expected: 0, pages: 0, withoutEntry: 0 };
  for (const item of items) {
    if (!item.pages) continue;
    const c = compareProgress(item, entriesOf(item), day);
    sum.pages += item.pages;
    sum.read += (c.actual || 0) * item.pages;
    sum.expected += Math.max(c.expected || 0, c.actual || 0) * item.pages;
    if (c.actual === null) sum.withoutEntry += 1;
  }
  return { ...sum, read: Math.round(sum.read), expected: Math.round(sum.expected) };
}

// Short sentence: "Erwartet heute ca. 45 % · eingetragen 38 % (23.11.), 3 % hinter der Prognose"
export function compareText(c, dateText = (d) => `${Number(d.slice(8, 10))}.${Number(d.slice(5, 7))}.`) {
  const pct = (share) => `${Math.round(share * 100)} %`;
  const parts = [];
  if (c.expected !== null) parts.push(`erwartet heute ca. ${pct(c.expected)}`);
  if (c.actual !== null) {
    let how = "";
    if (c.stale) how = ", seitdem nichts eingetragen";
    else if (c.diff !== null) how = Math.abs(c.diff) < 3 ? ", wie erwartet" : c.diff > 0 ? `, ${c.atLeast ? "mindestens " : ""}${c.diff} % vor der Prognose` : `, ${-c.diff} % hinter der Prognose`;
    parts.push(`eingetragen ${pct(c.actual)} (${dateText(c.actualDay)})${how}`);
  }
  const text = parts.join(" · ");
  return text ? text[0].toUpperCase() + text.slice(1) : "";
}

// Short for the overview: "4 % · erwartet 55 %" (your entry first, then the forecast)
export function shortCompareText(c) {
  const pct = (share) => `${Math.round(share * 100)} %`;
  const parts = [];
  if (c.actual !== null) parts.push(pct(c.actual));
  if (c.expected !== null) parts.push(c.actual !== null && c.diff !== null && Math.abs(c.diff) < 3 ? "wie erwartet" : `erwartet ${pct(c.expected)}`);
  return parts.join(" · ");
}

// ============================================================
// Fraction mode and prefilling in the progress sheet
// ============================================================

// The three ways to enter. "fraction": "123 / 412" (e.g. page of pages in an e-book or minute of
// minutes in an audiobook); it is stored as a percent entry. The denominator is remembered per book.
export const MODES = { percent: "%", page: "Seite", fraction: "Bruch" };

// Fraction → percent (whole number) or null if not possible
export function fractionToPercent(top, bottom) {
  if (!Number.isFinite(top) || !Number.isFinite(bottom) || bottom <= 0 || top < 0 || top > bottom) return null;
  return Math.round((100 * top) / bottom);
}

// Error text for a fraction or ""
export function checkFraction(top, bottom) {
  if (!Number.isFinite(bottom) || bottom <= 0) return "Unten bitte die Gesamtzahl eintragen (z. B. alle Seiten).";
  if (!Number.isFinite(top) || top < 0) return "Oben bitte eine Zahl eintragen.";
  if (top > bottom) return "Die obere Zahl darf nicht größer sein als die untere.";
  return "";
}

// Convert the last entry the way it should appear in the field in the chosen mode (or "" if not possible)
export function prefill(entry, mode, pages, bottom) {
  if (!entry) return "";
  const [, value, unit] = entry;
  if (mode === unit) return String(value);
  const share = shareOf(value, unit, pages);
  if (share === null) return "";
  if (mode === "percent") return String(Math.round(100 * share));
  if (mode === "page") return pages ? String(Math.round(share * pages)) : "";
  if (mode === "fraction") return bottom ? String(Math.round(share * bottom)) : "";
  return "";
}
