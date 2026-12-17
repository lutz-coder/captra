// One book per work in a profile, even when Goodreads has two editions of it.
//
// A Goodreads library can hold the same book twice as different editions: read once with date and stars and once
// without anything, or read in one edition and still on "Want to Read" in another. The app counted both (books per
// year, read books) and showed them twice. Two entries with the same title and author's last name (accents and the
// edition note left out) are one book here; Goodreads itself is not changed.
// Kept: read or did-not-finish before currently reading before want to read; then the one with a read date, then
// with stars, then the older entry. Missing stars or a review come from the other edition.
// Two read editions with two different read dates stay apart: those are two readings.

import { DNF, READ, READING, shortTitle } from "./books.js";

const fold = (text) => String(text || "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
const workKey = (b) => `${fold(shortTitle(b)).replace(/[^\p{L}\p{N}]/gu, "")}|${fold(String(b.author || "").trim().split(/\s+/).pop())}`;
const shelfRank = (b) => (b.shelf === READ || b.shelf === DNF ? 0 : b.shelf === READING ? 1 : 2);
const better = (a, b) => shelfRank(a) - shelfRank(b) || (b.dateRead ? 1 : 0) - (a.dateRead ? 1 : 0)
  || (b.rating ? 1 : 0) - (a.rating ? 1 : 0) || (a.pos ?? 0) - (b.pos ?? 0);

// books → books with one entry per work (order kept)
export function oneEditionPerWork(books) {
  const groups = new Map();
  for (const b of books) {
    const key = workKey(b);
    if (key.startsWith("|") || key.length < 4) continue;   // no usable title: leave it alone
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(b);
  }
  const drop = new Set();
  const replace = new Map();
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const readDates = new Set(list.filter((b) => b.shelf === READ && b.dateRead).map((b) => b.dateRead));
    if (readDates.size > 1) continue;   // two readings
    const [keep, ...rest] = [...list].sort(better);
    const filled = { ...keep };
    for (const other of rest) {
      if (!filled.rating && other.rating) filled.rating = other.rating;
      if (!filled.review && other.review) filled.review = other.review;
      drop.add(other);
    }
    replace.set(keep, filled);
  }
  if (!drop.size) return books;
  return books.filter((b) => !drop.has(b)).map((b) => replace.get(b) || b);
}
