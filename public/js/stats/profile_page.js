// What the profile page of a person shows (ui/pages/profile.js). Pure calculations.
//
//   readerType()   "Lesetyp": how the books of this person feel, from the book DNA (radar chart)
//   topGenres()    the strongest genres, share of the books with book DNA
//   times()        from which decade most books are
//   origins()      the countries most authors come from
//   progressOf()   how far a book is, 0–1 (null = nothing entered, then the page shows no bar)

import { TO_READ, isRead, titleKey } from "../data/books.js";
import { mean } from "./common.js";
import { axisValue, usable } from "./dna.js";
import { shareOf } from "./own_progress.js";
import { countryCounts } from "./places.js";
import { genreMoodStats } from "./shelf_stats.js";
import { mergeProgress, mergeSpotify, spotifyEntries } from "./spotify_progress.js";

export const MIN_BOOKS = 5;   // fewer books with book DNA say little about a person
// [axis of the book DNA, its upper end, low, high], in the order around the chart. An average over many books never
// reaches the ends (1–5), and every axis spreads differently between people (humor 1.5–2.2, fantasy 1.1–4.5): low to
// high fills the chart, measured on 8 profiles in the check report of 2026-12-31 (table "Lesetyp").
export const TYPE_AXES = [["weight", "schwer", 2.4, 3.4], ["tempo", "rasant", 2, 4], ["mood", "warm", 2.2, 3.4],
  ["humor", "witzig", 1.3, 2.4], ["fantasy", "fantastisch", 1, 4.5], ["style", "anspruchsvoll", 2, 3.8]];

// Average of your read books per axis → [{ axis, label, average (1–5) | null }] or null when there are too few books.
// The check report lists it for every profile (engine/check_report.mjs), to set low and high from measured values
export function typeAverages(books, dnaById) {
  const known = books.filter((b) => isRead(b) && usable(dnaById[b.id]));
  if (known.length < MIN_BOOKS) return null;
  return TYPE_AXES.map(([axis, label]) => {
    const values = known.map((b) => axisValue(dnaById[b.id], axis)).filter((v) => typeof v === "number");
    return { axis, label, average: values.length ? mean(values) : null };
  });
}

// → [{ axis, label, value 0–1 }] or null when there are too few books
export function readerType(books, dnaById) {
  const averages = typeAverages(books, dnaById);
  return averages && averages.map(({ axis, label, average }, i) => {
    const [, , low, high] = TYPE_AXES[i];
    const share = average === null ? 0 : (average - low) / (high - low);
    return { axis, label, value: Math.max(0.06, Math.min(1, share)) };
  });
}

// → [{ label, share (%) }], at most `count` (a book can belong to several genres)
export function topGenres(books, dnaById, count = 3) {
  const read = books.filter((b) => isRead(b) && usable(dnaById[b.id]));
  if (read.length < MIN_BOOKS) return [];
  return genreMoodStats(read, dnaById, () => null).genres.slice(0, count)
    .map((g) => ({ label: g.label, share: Math.round((100 * g.books) / read.length) })).filter((g) => g.share > 0);
}

// → { decade: 2010 | null, century: 19 | null } or null. Before 1900 whole centuries count.
export function times(books) {
  const dated = books.filter((b) => isRead(b) && b.year);
  if (!dated.length) return null;
  const counts = new Map();
  for (const b of dated) {
    const key = b.year >= 1900 ? `d${Math.floor(b.year / 10) * 10}` : `c${Math.floor((b.year - 1) / 100) + 1}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const [top] = [...counts.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? 1 : -1))[0];
  const value = Number(top.slice(1));
  return { decade: top[0] === "d" ? value : null, century: top[0] === "c" ? value : null };
}

// → up to `count` country codes, most books first
export const origins = (books, places, own = {}, count = 3) => countryCounts(books.filter(isRead), places, "author", own).countries
  .slice(0, count).map((c) => c.code);

// All progress someone entered or that came from Goodreads and Spotify, from their synced settings alone
// (the playlists themselves are private, settings.spotify_best keeps their highest value)
export function progressFrom(settings, books = []) {
  const pages = new Map(books.filter((b) => b.pages).map((b) => [titleKey(b.title), b.pages]));
  return mergeSpotify(mergeProgress(settings.own_progress, settings.gr_progress || {}),
    spotifyEntries([], settings.spotify_links || {}, settings.spotify_best || {}), (key) => pages.get(key) || null);
}

export function progressOf(book, progress) {
  const entries = (progress || {})[titleKey(book.title)] || [];
  for (let i = entries.length - 1; i >= 0; i--) {
    const [day, value, unit] = entries[i];
    if (book.dateStarted && day < book.dateStarted) return null;   // from an earlier time reading it
    const share = shareOf(value, unit, book.pages || null);
    if (share !== null) return share;
  }
  return null;
}

const newest = (field) => (a, b) => (b[field] || "").localeCompare(a[field] || "");
export const wanted = (books) => books.filter((b) => b.shelf === TO_READ).sort(newest("dateAdded"));
export const recent = (books) => books.filter((b) => isRead(b) && b.dateRead).sort(newest("dateRead"));
export const readInYear = (books, year) => books.filter((b) => isRead(b) && String(b.dateRead || "").startsWith(`${year}-`)).length;

// The reading goal of this year (settings.goal), 0 = none; one from an earlier year does not carry on
export const goalOf = (settings, year) => (Number(settings.goal_year) === Number(year) ? Math.max(0, Number(settings.goal) || 0) : 0);

export const MAX_ABOUT = 120;
export const MAX_NOTE = 160;
const clean = (text, max) => String(text || "").replace(/\s+/g, " ").trim().slice(0, max);
export const cleanAbout = (text) => clean(text, MAX_ABOUT);

// Nobody chose a book: the best rated one (at least 4 stars), the one read last among equals. null = none that good
export const MIN_TIP_RATING = 4;
export function defaultTip(books) {
  const best = recent(books).filter((b) => (b.rating || 0) >= MIN_TIP_RATING).reduce((a, b) => (a && a.rating >= b.rating ? a : b), null)
    || books.filter((b) => isRead(b) && (b.rating || 0) >= MIN_TIP_RATING).sort((a, b) => b.rating - a.rating)[0];
  return makeTip(best);
}

// The book you recommend on your profile (settings.tip), or null
export function makeTip(book, note = "") {
  if (!book || !book.title) return null;
  return { id: String(book.id || ""), title: book.title, author: book.author || "", year: book.year || null, pages: book.pages || null,
    isbn: book.isbn || "", image: book.image || "", note: clean(note, MAX_NOTE) };
}
