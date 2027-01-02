// Recognising books and genres.
//
// The suggestions themselves are computed only by the engine in Python (engine/python/wege.py); the app displays.
// What stays here is what app, server and engine still need:
//   - candidateKey: key of a book (simplified title | last name), the same everywhere
//   - knownWork / findWork / sameWorkByDna / readByAuthor: is a book one you already know?
//   - GENRES: the classic genres from the book DNA tags (filter on the page Vorschläge)

import { DNF, READ, READING, shortTitle, titleKey } from "../data/books.js";
import { hasTag } from "./dna.js";
import { mixedUpByAi, originalOf, seriesOf } from "./series.js";

// Key of a suggestion (the same for wish list and pool): simplified title | last name
export const candidateKey = (title, author) => `${titleKey(title)}|${lastNameKey(author)}`;
const lastNameKey = (author) => String(author || "").trim().split(/\s+/).pop().toLowerCase();

// Same person? Same last name and fitting first names: "J. K. Rowling" = "Joanne K. Rowling" = "Rowling",
// but "Lewis Carroll" ≠ "Jonathan Carroll". First names fit when one is missing or every initial agrees.
export function sameAuthor(a, b) {
  const parts = (name) => String(name || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[.,]/g, " ").split(/\s+/).filter(Boolean);
  const x = parts(a);
  const y = parts(b);
  if (!x.length || !y.length || x[x.length - 1] !== y[y.length - 1]) return false;
  const first = (p) => p.slice(0, -1);
  const fx = first(x);
  const fy = first(y);
  if (!fx.length || !fy.length) return true;
  const n = Math.min(fx.length, fy.length);
  for (let i = 0; i < n; i++) {
    const [u, v] = [fx[i], fy[i]];
    if (u.length > 1 && v.length > 1 ? u !== v : u[0] !== v[0]) return false;
  }
  return true;
}

// ============================================================
// Comparing titles across translations (only for matching; keys stay candidateKey)
// ============================================================
// "In 80 Tagen um die Welt" / "Around the World in Eighty Days" / "Le Tour du monde en quatre-vingts jours":
// number words become digits, "&"/"and"/"und"/"et" are left out ("Noughts & Crosses" = "Noughts and Crosses").
const UNITS = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
  eins: 1, ein: 1, zwei: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10, elf: 11, zwölf: 12,
  dreizehn: 13, vierzehn: 14, fünfzehn: 15, sechzehn: 16, siebzehn: 17, achtzehn: 18, neunzehn: 19,
  zwanzig: 20, dreißig: 30, vierzig: 40, fünfzig: 50, sechzig: 60, siebzig: 70, achtzig: 80, neunzig: 90,
  hundred: 100, hundert: 100, thousand: 1000, tausend: 1000,
};
const CONNECTORS = new Set(["and", "und", "et"]);

function numberWord(word) {
  if (word in UNITS && word !== "ein") return String(UNITS[word]);
  // German compounds: "zwanzigtausend", "dreihundert"
  const m = word.match(/^(.+?)(hundert|tausend)$/);
  if (m && m[1] in UNITS) return String(UNITS[m[1]] * UNITS[m[2]]);
  return word;
}

// Full title (without series addition) for comparing translations
export function matchKey(title) {
  const t = shortTitle(String(title || "")).toLocaleLowerCase("de").normalize("NFC")
    .replace(/quatre[- ]vingts?/g, " 80 ").replace(/&/g, " and ")
    .replace(/(\d)[.,'’ ](?=\d{3}(?!\d))/g, "$1");   // "20.000" = "20000"
  return t.split(/[^\p{L}\p{N}]+/u).filter((w) => w && !CONNECTORS.has(w)).map(numberWord).join("");
}

// The same for the core (without subtitle)
export const matchCore = (title) => matchKey(String(title || "").split(/\s*[:;(]\s*|\s+[-–—]\s+|,?\s+(?:oder|or)[\s,]/i)[0]);

// The engine knows which spellings and languages are one work (server/work_groups.js) and sends that along
// (app data "works": key → number; ui/works.js). "" = not known.
let workLookup = () => "";
export function setWorkLookup(fn) { workLookup = fn || (() => ""); }
export const workIdOf = (book) => (book && book.title && book.author ? String(workLookup(candidateKey(book.title, book.author)) || "") : "");

// Title without the author's name and without articles, for books whose title names the author:
// "Das Tagebuch der Anne Frank" = "Tagebuch" (Anne Frank), "Stefan Zweig: Sternstunden der Menschheit" =
// "Sternstunden der Menschheit". Only for comparing books by the same author.
const FILLERS = new Set(["der", "die", "das", "des", "dem", "den", "ein", "eine", "einer", "eines", "von", "vom",
  "the", "a", "an", "of", "by"]);
const words = (text) => String(text || "").toLocaleLowerCase("de").normalize("NFC").split(/[^\p{L}\p{N}]+/u).filter(Boolean);

// → { key, named }: key = the remaining words ("" when fewer than 4 letters are left), named = the title contained
// a part of the author's name
export function titleWithoutAuthor(title, author) {
  const name = new Set(words(author));
  const all = words(shortTitle(String(title || "")));
  const rest = all.filter((w) => !name.has(w) && !FILLERS.has(w)).join("");
  return { key: rest.length >= 4 ? rest : "", named: all.some((w) => name.has(w)) };
}

// Same book by the same author when one of the titles names the author ("Tagebuch" = "Das Tagebuch der Anne Frank").
// Titles without the name are left to the other rules.
export function sameTitleWithoutAuthor(a, b, author) {
  const x = titleWithoutAuthor(a, author);
  const y = titleWithoutAuthor(b, author);
  return Boolean(x.key && x.key === y.key && (x.named || y.named));
}

// Core of the title: without subtitle and additions like "oder Der Wal", "; or, The Whale", "(Roman)"
export function coreTitle(title) {
  const main = String(title || "").split(/\s*[:;(]\s*|\s+[-–—]\s+|,?\s+(?:oder|or)[\s,]/i)[0];
  return titleKey(main);
}

// Is a suggestion a book you already know? Same author (last name) and
//   - same title core ("Moby-Dick oder Der Wal" = "Moby Dick; or, The Whale"), or
//   - one title starts with the other (at least 5 characters), or
//   - same publication year (catches translations: "Die Glasglocke" = "The Bell Jar", both 1963)
export const knownWork = (candidate, byAuthor) => Boolean(findWork(candidate, byAuthor));

// like knownWork, but returns the matching own book (for the hit record)
// Two translations with the same number in the title and one more word in common are one work by the same author:
// "In 80 Tagen um die Welt" and "Reise um die Erde in 80 Tagen". The number has at least two digits (a "2" is often a
// volume), the shared word at least four letters, short words like "eine" or "über" do not count.
const FILLER = new Set(["band", "teil", "folge", "volume", "book", "eine", "einer", "einem", "einen", "über", "unter", "with", "from", "into", "dans", "pour", "nach", "durch"]);
const titleWords = (title) => String(title || "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
export function sameNumberTitle(a, b) {
  const numbers = (t) => new Set(titleWords(t).filter((w) => /^\d{2,}$/.test(w)));
  const plain = (t) => new Set(titleWords(t).filter((w) => w.length >= 4 && !/\d/.test(w) && !FILLER.has(w)));
  const na = numbers(a);
  if (!na.size || ![...numbers(b)].some((n) => na.has(n))) return false;
  const pa = plain(a);
  return [...plain(b)].some((w) => pa.has(w));
}

export function findWork(candidate, byAuthor) {
  const mine = byAuthor.get(lastNameKey(candidate.author));
  if (!mine) return null;
  const core = coreTitle(candidate.title);
  const original = coreTitle(originalOf(candidate));   // original title according to the AI
  const work = workIdOf(candidate);
  const matched = [matchCore(candidate.title), matchCore(originalOf(candidate))].filter((t) => t.length >= 3);
  return mine.find((b) => {
    if (work && work === workIdOf(b)) return true;   // the engine says: same work (translations too)
    const other = coreTitle(b.title);
    if (core && core === other) return true;
    if (matched.length && [matchCore(b.title), matchCore(originalOf(b))].some((t) => matched.includes(t))) return true;
    const otherOriginal = coreTitle(originalOf(b));
    if (original && (original === other || original === otherOriginal)) return true;
    if (otherOriginal && otherOriginal === core) return true;
    if (core.length >= 5 && other.length >= 5 && (core.startsWith(other) || other.startsWith(core))) return true;
    if (sameTitleWithoutAuthor(candidate.title, b.title, candidate.author || b.author)) return true;
    if (sameNumberTitle(candidate.title, b.title)) return true;
    return Boolean(candidate.year && b.year && candidate.year === b.year);
  }) || null;
}

// Translation of a book you know? ("A Little Life" from the pool = "Ein wenig Leben" that you
// are reading; the pool book often lacks the year of first publication.) Same author, and:
//   - the years are at most 1 apart (or one is missing): different years = different books
//   - similar thickness (translations are often thicker, hence generous)
//   - not two different volumes of a series
//   - the book DNA is similar. Generously: the AI does not judge the same book in German and English
//     quite the same (requiring every axis to differ by at most half a point was too strict).
export const SAME_WORK = { meanAxis: 0.6, maxAxis: 1.25, tags: 0.35 };
export function sameWorkByDna(candidate, candidateDna, byAuthor, dnaById) {
  const mine = byAuthor.get(lastNameKey(candidate.author));
  if (!mine || !candidateDna || !candidateDna.known || !candidateDna.axes) return null;
  const a = candidateDna;
  // the next volume of your series brings its number (engine/next_volumes.mjs): the AI often gives every volume of a
  // series the same book DNA, so without the number volume 3 looked like the volume 2 you read. Your own book often has
  // no number (volume 1 mostly names no series): then the same DNA counts only together with the same year of first
  // publication ("Communion" = "Lieben lernen", both 2002); titles are compared by findWork. The number also does not
  // count when the AI took your book for another one (mixedUpByAi: "Lieben lernen" as "All About Love", volume 1)
  const next = candidate.source === "series" && candidate.series_number;
  const sa = next ? { name: candidate.series_name || "", n: candidate.series_number } : seriesOf(candidate, a);
  return mine.find((book) => {
    // only for wish list books: the pool often has the year of a later edition
    if (candidate.source === "tbr" && candidate.year && book.year && Math.abs(candidate.year - book.year) > 1) return false;
    if (candidate.pages && book.pages && (candidate.pages / book.pages < 0.6 || candidate.pages / book.pages > 1.7)) return false;
    const b = dnaById[book.id];
    if (!b || !b.known || !b.axes) return false;
    const sb = next && mixedUpByAi(book) ? null : seriesOf(book, b);
    const sameYear = Boolean(candidate.first_year) && candidate.first_year === book.year;
    if (sa && sb ? sa.n !== sb.n : next && !sameYear) return false;
    const n = Math.min(a.axes.length, b.axes.length);
    if (n < 7) return false;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const diff = Math.abs(a.axes[i] - b.axes[i]);
      if (diff > SAME_WORK.maxAxis) return false;
      sum += diff;
    }
    if (sum / n > SAME_WORK.meanAxis) return false;
    const ta = new Set(a.tags || []);
    const tb = new Set(b.tags || []);
    const union = new Set([...ta, ...tb]).size;
    const both = [...ta].filter((t) => tb.has(t)).length;
    return !union || both / union >= SAME_WORK.tags;
  }) || null;
}

// Your read, dropped and currently read books by last name, for knownWork
export function readByAuthor(books) {
  const map = new Map();
  for (const b of books) {
    if (b.shelf !== READ && b.shelf !== DNF && b.shelf !== READING) continue;
    const key = lastNameKey(b.author);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(b);
  }
  return map;
}

// Classic genres (like the shelves in Apple Books), from the book DNA tags.
// Tags that are a classic genre (everything without them counts as "Fiktion")
const GENRE_TAGS = ["krimi", "fantasy", "klassiker", "science-fiction", "liebe", "dystopie", "jugendbuch", "mythen", "satire"];
export const GENRES = [
  ["krimi", "Krimi & Thriller", (d) => hasTag(d, "krimi")],
  ["fantasy", "Fantasy", (d) => hasTag(d, "fantasy")],
  ["klassiker", "Klassiker", (d) => hasTag(d, "klassiker")],
  ["science-fiction", "Science-Fiction", (d) => hasTag(d, "science-fiction")],
  ["liebe", "Liebe", (d) => hasTag(d, "liebe")],
  ["historisch", "Historisch", (d) => hasTag(d, "historisch")],
  ["dystopie", "Dystopie", (d) => hasTag(d, "dystopie")],
  ["sachbuch", "Sachbuch", (d) => hasTag(d, "sachbuch")],
  ["jugendbuch", "Jugendbuch", (d) => hasTag(d, "jugendbuch")],
  ["humor", "Humor", (d) => hasTag(d, "humor") || hasTag(d, "satire")],
  ["mythen", "Mythen & Neuerzählungen", (d) => hasTag(d, "mythen")],
  // general prose: novels without a classic genre and no non-fiction
  ["fiktion", "Fiktion", (d) => !hasTag(d, "sachbuch") && !GENRE_TAGS.some((t) => hasTag(d, t))],
];
