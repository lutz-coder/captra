// Calculating with days.
//
// In the whole app a date is simply a text like "2026-11-23" (year-month-day).
// That has two advantages: texts compare directly ("2026-01-05" < "2026-02-01"),
// and there are no surprises with time zones and daylight saving time, which JavaScript Date objects
// like to bring along. Internally we calculate with "day numbers" (days since 1970).

import { LANG } from "../i18n.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const EN = LANG === "en";

export const MONTHS = EN
  ? ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
  : ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"];
export const MONTHS_LONG = EN
  ? ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
  : ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];

// Today on this device, e.g. "2026-11-23"
export function today() {
  const now = new Date();
  return makeDate(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

export function makeDate(year, month, day) {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function isDate(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

export const yearOf = (date) => Number(date.slice(0, 4));
export const monthOf = (date) => Number(date.slice(5, 7));
export const dayOf = (date) => Number(date.slice(8, 10));

// "2026-11-23" → days since 1 Jan 1970 (and back)
export function dayNumber(date) {
  return Math.round(Date.UTC(yearOf(date), monthOf(date) - 1, dayOf(date)) / DAY_MS);
}

export function fromDayNumber(n) {
  const d = new Date(n * DAY_MS);
  return makeDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

export function addDays(date, days) {
  return fromDayNumber(dayNumber(date) + days);
}

// How many days from a to b (b later = positive)
export function daysBetween(a, b) {
  return dayNumber(b) - dayNumber(a);
}

export function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function daysInYear(year) {
  return daysBetween(makeDate(year, 1, 1), makeDate(year + 1, 1, 1));
}

export function monthEnd(date) {
  return makeDate(yearOf(date), monthOf(date), daysInMonth(yearOf(date), monthOf(date)));
}

// day of the year: 1 January = 1
export function dayOfYear(date) {
  return daysBetween(makeDate(yearOf(date), 1, 1), date) + 1;
}

// "2026-11-23" → "23.11.2026" (English: "23 Nov 2026")
export function formatDate(date) {
  if (!date) return "";
  return EN ? `${dayOf(date)} ${MONTHS[monthOf(date) - 1]} ${yearOf(date)}` : `${date.slice(8, 10)}.${date.slice(5, 7)}.${date.slice(0, 4)}`;
}

// "2026-11-23" → "23.11." (in the current year) or "23.11.2025"
export function formatShort(date, now = today()) {
  if (!date) return "";
  const short = EN ? `${dayOf(date)} ${MONTHS[monthOf(date) - 1]}` : `${dayOf(date)}.${monthOf(date)}.`;
  return yearOf(date) === yearOf(now) ? short : short + (EN ? " " : "") + yearOf(date);
}

// Wochentag 0 = Montag … 6 = Sonntag
export function weekday(date) {
  return (dayNumber(date) + 3) % 7;   // 1 Jan 1970 was a Thursday
}

// Days since 1 Jan as a fraction of the year: "2025-07-02" → 2025.5 (for time axes)
export function decimalYear(date) {
  return yearOf(date) + (dayOfYear(date) - 1) / daysInYear(yearOf(date));
}

// Fraction of the year → "Jul 25" (axis label)
export function formatDecimalYear(x) {
  const year = Math.floor(x);
  const month = Math.min(11, Math.floor((x - year) * 12 + 1e-6));
  return `${MONTHS[month]} ${String(year).slice(2)}`;
}

export function monthName(year, month) {
  return `${MONTHS_LONG[month - 1]} ${year}`;
}
