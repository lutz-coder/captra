// Book series: which volume of a series is a book, and may it be suggested?
//
// Where the volume number comes from, in this order:
//   1. Goodreads writes it into the title: "Die Novizin (Die Gilde der Schwarzen Magier, #2)"
//   2. the book DNA (pool books): { series: { name: "Das Reich der sieben Höfe", n: 3 } }
//      The AI names only series whose volumes build on each other (no loose crime series).
//   3. additions in the title like "Band 2", "Teil 2", "Vol. 2", "Book 2"
//   4. asked of the AI (server/series_check.js, in the browser ui/series.js, setSeriesLookup).
//      Needed for pool books whose DNA has no volume number ("Biss zur Mittagsstunde").
//
// Rule for the suggestions: a later volume (number 2 or higher) only comes when you
// read the volume right before it and rated it with at least OK_STARS stars. From LIKED stars it moves
// up, with the reason "nächster Band nach …".

import { READ } from "../data/books.js";

export const OK_STARS = 3;   // the volume before needs this many stars so the next may be suggested
export const LIKED = 4;      // from this many stars the next volume gets a boost

// series asked of the AI (book → { name, n, original } or null; n 0 = no series)
let seriesLookup = () => null;
export function setSeriesLookup(fn) { seriesLookup = fn || (() => null); }

// original title according to the AI (for translations), or ""
export const originalOf = (book) => String(((book && seriesLookup(book)) || {}).original || "");

// series according to the AI (name in the original language), or null
export function askedSeriesOf(book) {
  const asked = book && book.author ? seriesLookup(book) : null;
  return asked && Number(asked.n) > 0 && asked.name ? { name: String(asked.name), n: Number(asked.n) } : null;
}

// key for the number of volumes of a series (the same on the server, server/series_sizes.js)
const plainName = (text) => String(text || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, "");
export const seriesSizeKey = (name, author) => `${plainName(name)}|${String(author || "").trim().split(/\s+/).pop().toLowerCase()}`;

// Year of first publication (always the year of the first edition, never one of a newer
// edition or translation). The year from the AI lookup counts before the pool's year; Open Library
// sometimes names too early years ("New Moon" 2001 instead of 2006). Goodreads' own year mostly counts (trustGoodreads).
// If the AI does not know it (0), the year from Goodreads or the pool stays. Years before 1000 or in the future do not count.
// If the book has a year before 1000 (e.g. the Odyssey, about -800), it always counts. The AI cannot deliver
// such years (it counts from 1000 on) and named the year of a translation instead.
export const MIN_AGE = 12;   // nobody can have published a book earlier

export function firstYear(book) {
  const own = book ? Number(book.year) : 0;
  if (own && own < 1000) return own;   // 0 = unknown (pool), does not count
  const thisYear = new Date().getFullYear();
  const asked = book && book.title && book.author ? seriesLookup(book) : null;
  const fromAi = Number(asked && asked.year);
  // Plausibility. A book cannot have come out before its author was about 12 years old
  // ("Das Lied des Achill" stood at 1979, Madeline Miller was born in 1978, correct is 2011).
  // The AI names the birth year in the lookup. Impossible years are dropped: better no year than a wrong one.
  const born = Number(asked && asked.born) || 0;
  const plausible = (year) => Boolean(year) && year <= thisYear && (!born || year >= born + MIN_AGE);
  if (fromAi >= 1000 && plausible(fromAi)) {
    if (plausible(own) && fromGoodreads(book) && trustGoodreads(own, fromAi)) return own;
    return fromAi;
  }
  return plausible(own) ? own : null;
}

// Books from the Goodreads export (numeric Book Id) bring Goodreads' "Original Publication Year". It is usually right
// and only replaced by the year of the edition when Goodreads has no original year. Then the edition is modern and
// clearly later than the first edition. So the AI's year counts only in that case: Goodreads' year is from 1950 on and
// more than EDITION_GAP years after the AI's. Otherwise Goodreads stays ("Tom Sawyer": AI 1864, Goodreads 1876, right is 1876).
export const EDITION_GAP = 5;
const fromGoodreads = (book) => /^\d+$/.test(String(book.id || ""));
export const trustGoodreads = (own, ai) => own < 1950 || own - ai <= EDITION_GAP;

// The same book with the year of first publication (editionYear: what was there before),
// also when the old year is impossible (then year null)
export function withFirstYear(book) {
  if (book.yearOwn) return book;   // you corrected the year (stats/own_books.js)
  const year = firstYear(book);
  return year !== (book.year ?? null) && (year || book.year) ? { ...book, year, editionYear: book.year || null } : book;
}

const GOODREADS = /\(([^()]*?),?\s*#\s*(\d+(?:\.\d+)?)\)\s*$/;
// Goodreads omnibus: "The New York Trilogy (The New York Trilogy, #1-3)"
const GOODREADS_RANGE = /\(([^()]*?),?\s*#\s*(\d+)\s*[-–]\s*(\d+)\)\s*$/;
const OMNIBUS_WORDS = /\b(trilog(?:y|ie)|tetralog(?:y|ie)|sammelband|gesamtausgabe|omnibus|box\s*set|boxed\s*set|complete\s+series)\b/i;
const plainTitle = (text) => String(text || "").replace(/\([^()]*\)\s*$/, "").toLocaleLowerCase("de").normalize("NFKD")
  .replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").replace(/^(the|die|der|das) /, "").trim();

// Is the book several volumes in one (omnibus)? → { from, to } (to null = up to the last volume) or null.
// Goodreads "#1-3"; or the title (also the original title) is the series' name ("Die New-York-Trilogie" =
// "The New York Trilogy"); or words like "Trilogie", "Sammelband", "Box Set". seriesNames: names of the series.
// Not when the series is named after its first volume: a title that is also one of the volume titles
// (volumeTitles: [[original, german]], "Pippi Långstrump", "Fourth Wing") or has its own Goodreads number "#1" is one volume.
export function omnibusOf(book, seriesNames = [], volumeTitles = []) {
  const title = String((book && book.title) || "");
  const range = title.match(GOODREADS_RANGE);
  if (range && Number(range[3]) > Number(range[2])) return { from: Number(range[2]), to: Number(range[3]) };
  const own = [plainTitle(title), plainTitle(originalOf(book))].filter(Boolean);
  const names = seriesNames.map(plainTitle).filter(Boolean);
  const volumes = new Set(volumeTitles.flat().map(plainTitle).filter(Boolean));
  const oneVolume = GOODREADS.test(title) || own.some((t) => volumes.has(t));
  if (!oneVolume && own.some((t) => names.includes(t))) return { from: 1, to: null };
  if (OMNIBUS_WORDS.test(title.replace(/\([^()]*\)\s*$/, "")) || OMNIBUS_WORDS.test(originalOf(book))) return { from: 1, to: null };
  return null;
}
const VOLUME = /(?:\bBand|\bBd\.|\bTeil|\bVol\.?|\bVolume|\bBook)\s*(\d+)\b/i;

// { name, n } or null. dna may be missing.
export function seriesOf(book, dna = null) {
  const title = String((book && book.title) || "");
  const fromTitle = title.match(GOODREADS);
  if (fromTitle) return { name: fromTitle[1].trim(), n: Number(fromTitle[2]) };
  const range = title.match(GOODREADS_RANGE);
  if (range) return { name: range[1].trim(), n: Number(range[2]) };   // omnibus: its first volume (omnibusOf)
  // the targeted lookup (ui/series.js) counts before the book DNA
  const asked = book && book.author ? seriesLookup(book) : null;
  if (asked && Number(asked.n) > 0) return { name: String(asked.name || ""), n: Number(asked.n) };
  const fromDna = dna && dna.series;
  if (fromDna && Number(fromDna.n) >= 1) return { name: String(fromDna.name || ""), n: Number(fromDna.n) };
  const volume = title.match(VOLUME);
  if (volume && Number(volume[1]) >= 1) return { name: "", n: Number(volume[1]) };
  return null;
}

// The AI sometimes takes a book for another one by the same author ("Lieben lernen" for "All About Love"). Its year is
// then far from the one Goodreads names, and its volume number belongs to the other book.
const YEARS_APART = 2;
export function mixedUpByAi(book) {
  const asked = book && book.author ? seriesLookup(book) : null;
  const own = Number(book && (book.editionYear || book.year));
  return Boolean(asked && Number(asked.year) && own && fromGoodreads(book)) && Math.abs(asked.year - own) >= YEARS_APART;
}

// The volume number from every source: Goodreads title, targeted lookup, book DNA, "Band 3" in the title
function volumeSources(book, dna = null) {
  const title = String((book && book.title) || "");
  const fromTitle = title.match(GOODREADS);
  const asked = book && book.author ? seriesLookup(book) : null;
  const fromDna = dna && dna.series;
  const volume = title.match(VOLUME);
  return {
    title: fromTitle ? Number(fromTitle[2]) : null,
    asked: asked && Number(asked.n) > 0 ? Number(asked.n) : null,
    dna: fromDna && Number(fromDna.n) >= 1 ? Number(fromDna.n) : null,
    volume: volume && Number(volume[1]) >= 1 ? Number(volume[1]) : null,
  };
}

// Some series have two orders: Narnia by publication (AI, Hardcover: "Der König von Narnia" = 1) and by story
// (Goodreads titles: "Das Wunder von Narnia" = 1, "Der König von Narnia" = 2). Mixing them gave two volumes 2 and
// no 1. So one order per series: the first source order whose numbers do not collide; seriesOf's order first.
const ORDERS = [["title", "asked", "dna", "volume"], ["asked", "dna", "title", "volume"], ["dna", "asked", "title", "volume"]];

// list: [{ book, dna }] of one series → volume numbers in the same order (null where there is none)
export function consistentVolumes(list) {
  const sources = list.map(({ book, dna }) => volumeSources(book, dna));
  const numbersBy = (order) => sources.map((src) => {
    for (const k of order) if (src[k] !== null) return src[k];
    return null;
  });
  const clean = (numbers) => {
    const whole = numbers.filter((n) => n !== null && Number.isInteger(n));
    return new Set(whole).size === whole.length;
  };
  for (const order of ORDERS) {
    const numbers = numbersBy(order);
    if (clean(numbers)) return numbers;
  }
  return freeSlots(numbersBy(ORDERS[0]), sources.map((src) => src.title !== null));
}

// Still a volume twice (Narnia: "Das Wunder von Narnia" has no number in its title and every source puts it on 2,
// next to "Der König von Narnia #2"): the books with a Goodreads number keep theirs, the others that collide move to
// the free slots from 1 on (here volume 1). If there are fewer free slots than such books, the rest stays.
function freeSlots(numbers, fixed) {
  const result = [...numbers];
  const taken = new Set(result.filter((n, i) => fixed[i] && Number.isInteger(n)));
  const movers = [];
  const seen = new Set(taken);
  result.forEach((n, i) => {
    if (fixed[i] || !Number.isInteger(n)) return;
    if (seen.has(n)) movers.push(i);
    else seen.add(n);
  });
  const highest = Math.max(0, ...result.filter(Number.isInteger));
  const free = [];
  for (let n = 1; n <= highest; n++) if (!seen.has(n)) free.push(n);
  movers.forEach((i, k) => { if (k < free.length) result[i] = free[k]; });
  return result;
}

// Make series names comparable: lower case, without umlaut dots, without articles and punctuation
function words(name) {
  return String(name || "").toLocaleLowerCase("de").normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9ß ]/g, " ").split(/\s+/).filter((w) => w.length >= 4 && !["die", "der", "das", "the", "von", "und", "chroniken"].includes(w));
}

// Same series? If a name is missing, the same author is enough. Otherwise a longer word must match
// (Goodreads writes the same series once "Miss Peregrine", once "Die besonderen Kinder"; the
// author check does not always catch that, but it is rare).
export function sameSeries(a, b) {
  if (!a.name || !b.name) return true;
  const wa = words(a.name);
  const wb = new Set(words(b.name));
  return !wa.length || !wb.size || wa.some((w) => wb.has(w));
}

const lastName = (author) => String(author || "").trim().split(/\s+/).pop().toLowerCase();

// May the candidate be suggested? books: your books (read, dropped, reading).
// Returns: { ok: true } (no later volume) | { ok: true, previous: book } | { ok: false, missing: number }
export function seriesGate(candidate, dna, books, dnaById = {}) {
  const series = seriesOf(candidate, dna);
  if (!series || series.n < 2) return { ok: true };
  const author = lastName(candidate.author);
  const before = books.filter((b) => b.shelf === READ && lastName(b.author) === author)
    .map((b) => ({ book: b, series: seriesOf(b, dnaById[b.id]) }))
    .filter((x) => x.series && sameSeries(series, x.series) && x.series.n < series.n);
  // the volume right before (for "#2.5" volume 2)
  const wanted = Math.ceil(series.n) - 1;
  const previous = before.filter((x) => Math.floor(x.series.n) === wanted && !Number.isNaN(x.series.n))
    .sort((a, b) => (b.book.rating || 0) - (a.book.rating || 0))[0];
  if (!previous) return { ok: false, missing: wanted };
  if (!previous.book.rating || previous.book.rating < OK_STARS) return { ok: false, missing: wanted, disliked: previous.book };
  return { ok: true, previous: previous.book, liked: previous.book.rating >= LIKED };
}
