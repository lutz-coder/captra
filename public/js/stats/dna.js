// Book DNA in the browser: description of the axes and conversion into numbers for calculating.
//
// The DNA comes from the server (/api/dna, server/dna.js) and looks like this:
//   { known: true, axes: [3, 2, 4, 4, 2, 1, 1], tags: ["feministisch", "familie"] }
// Axes 1 to 5, order as in AXES. known = false: the AI did not know the book for sure.
// Sometimes also: series: { name: "…", n: 2 } (volume of a series, stats/series.js).

import { seriesOf } from "./series.js";

// [name, left end (1), right end (5), short name for explanations]
// (Same order as AXES in server/dna.js)
export const AXES = [
  ["weight", "leicht", "schwer", "Schwere"],
  ["tempo", "ruhig", "rasant", "Tempo"],
  ["focus", "Handlung", "Figuren", "Figuren statt Handlung"],
  ["style", "zugänglich", "anspruchsvoll", "Anspruch"],
  ["mood", "düster", "warm", "Wärme"],
  ["humor", "ernst", "witzig", "Humor"],
  ["fantasy", "realistisch", "fantastisch", "Fantastik"],
  ["language", "sprachlich platt", "sprachlich stark", "Sprache"],
];

// Tags with a readable name (same list as TAGS in server/dna.js)
export const TAG_NAMES = {
  classic: "Klassiker", feministisch: "feministisch", queer: "queer", politisch: "politisch",
  historisch: "historisch", liebe: "Liebe", familie: "Familie", freundschaft: "Freundschaft",
  erwachsenwerden: "Erwachsenwerden", spannung: "Spannung", fantasy: "Fantasy", "science-fiction": "Science-Fiction",
  sachbuch: "Sachbuch", autofiktion: "Autofiktion", natur: "Natur", gesellschaft: "Gesellschaft",
  preisgekroent: "preisgekrönt", wohlfuehl: "Wohlfühlbuch", jugendbuch: "Jugendbuch", kinderbuch: "Kinderbuch",
  psychologie: "Psychologie", humor: "Humor",
  dystopie: "Dystopie", mythen: "Mythen & Neuerzählungen", krimi: "Krimi & Thriller", "schwere-themen": "schwere Themen",
  satire: "Satire",
  // moods and narrative form
  emotional: "emotional", nachdenklich: "nachdenklich", geheimnisvoll: "geheimnisvoll", inspirierend: "inspirierend",
  abenteuerlich: "abenteuerlich", "magischer-realismus": "magischer Realismus", "mehrere-perspektiven": "mehrere Perspektiven",
  "ungewoehnliche-form": "ungewöhnliche Form",
};
export const TAGS = Object.keys(TAG_NAMES);

// Tags the taste model does NOT use (none at the moment).
// Nearly equal features (e.g. axis "witzig" and tag "Humor") stay in; the reading profile
// explains them instead (stats/recommend.js PAIRS).
export const NOT_IN_MODEL = [];
const MODEL_TAGS = TAGS.filter((t) => !NOT_IN_MODEL.includes(t));

// The newer tags count in the taste model only when the look-back test gets better with them
// (pages/recs.js decides that on every computation and calls useNewTags). For searching
// moods they always count.
export const NEW_TAGS = ["emotional", "nachdenklich", "geheimnisvoll", "inspirierend", "abenteuerlich",
  "magischer-realismus", "mehrere-perspektiven", "ungewoehnliche-form"];
let newTagsInModel = true;
export function useNewTags(on) { newTagsInModel = Boolean(on); }
export const newTagsUsed = () => newTagsInModel;

// How well known a book is, from the number of readers on Hardcover. For own books the number
// comes via readersLookup (set by pages/recs.js), for pool books it is in book.hc.
let readersLookup = () => null;
export function setReadersLookup(fn) { readersLookup = fn || (() => null); }

// -1 (hardly anyone, ~30 readers) to 1 (bestseller, ~30,000), 0 = unknown or middle (~1,000)
export function popularity(book) {
  const readers = book && book.hc && book.hc.readers ? book.hc.readers : readersLookup(book);
  if (!readers || readers < 1) return 0;
  return Math.max(-1, Math.min(1, (Math.log10(readers + 1) - 3) / 1.5));
}

// How typical is a book for what you pick? (Your choice says something too.)
// choiceProfile: per tag, how much more (or less) often it appears in your read books than
// in books in general (log2 ratio, -2 … 2). Not set any more (null): the engine computes this now.
let choiceProfile = null;
export function setChoiceProfile(profile) { choiceProfile = profile || null; }
export const choiceProfileNow = () => choiceProfile;
// -1 (you rarely pick this) to 1 (you often pick this), 0 = unknown or average
export function choiceValue(dna) {
  if (!choiceProfile || !dna || !dna.tags || !dna.tags.length) return 0;
  const known = dna.tags.filter((t) => t in choiceProfile);
  if (!known.length) return 0;
  return Math.max(-1, Math.min(1, known.reduce((sum, t) => sum + choiceProfile[t], 0) / known.length / 2));
}

// Part of a series? Goodreads writes that into the title: "Rubinrot (Edelstein-Trilogie, #1)".
// The series from the book DNA counts too (pool books, stats/series.js).
export const inSeries = (book, dna = null) => (seriesOf(book, dna) ? 1 : 0);

export const axisIndex = (name) => AXES.findIndex(([n]) => n === name);
export const axisValue = (dna, name) => (dna && dna.axes && dna.axes.length ? dna.axes[axisIndex(name)] : null);
export const hasTag = (dna, tag) => Boolean(dna && dna.tags && dna.tags.includes(tag));
// DNA with seven axes (older format) can be used too; the missing language then counts as the middle
export const usable = (dna) => Boolean(dna && dna.known && dna.axes && dna.axes.length >= AXES.length - 1);

// Publication period as a curve instead of a hard line at 1950.
// Five support points; a book belongs partly to the two nearest (1980 = half "around 1965", half "around 1995").
// Each support point gets its own weight, so the curve can go up and down. Without a year: 0 everywhere.
export const ERAS = [
  [1850, "Bücher aus dem 19. Jahrhundert und älter"],
  [1925, "Bücher um 1925"],
  [1965, "Bücher um 1965"],
  [1995, "Bücher um 1995"],
  [2015, "Bücher ab etwa 2015"],
];
export function eraWeights(year) {
  const y = Number(year);
  const weights = ERAS.map(() => 0);
  if (!y) return weights;
  if (y <= ERAS[0][0]) { weights[0] = 1; return weights; }
  if (y >= ERAS[ERAS.length - 1][0]) { weights[ERAS.length - 1] = 1; return weights; }
  for (let i = 0; i < ERAS.length - 1; i++) {
    const [a] = ERAS[i];
    const [b] = ERAS[i + 1];
    if (y >= a && y <= b) {
      weights[i] = (b - y) / (b - a);
      weights[i + 1] = (y - a) / (b - a);
      break;
    }
  }
  return weights;
}

// All features the taste model calculates with: the eight axes, the tags
// and things that do not come from the AI (long, publication period, well known and series).
// [key, readable name for "more of it", readable name for "less of it"]
export const FEATURES = [
  ...AXES.map(([name, left, right]) => [`axis:${name}`, right, left]),
  ...MODEL_TAGS.map((tag) => [`tag:${tag}`, TAG_NAMES[tag], `kein ${TAG_NAMES[tag]}`]),
  ["long", "dicke Bücher", "dünne Bücher"],
  // instead of "before 1950 yes/no" a curve over time (eras, see ERAS below)
  ...ERAS.map(([year, name]) => [`era:${year}`, name, `nicht ${name}`]),
  ["popular", "bekannte Bücher", "Geheimtipps"],
  ["series", "Bücher aus Reihen", "Einzelbände"],
  ["choice", "das wählst du oft", "das wählst du selten"],  // choiceValue
];

// A book as a row of numbers (same order as FEATURES). Axes are brought to -1 … 1
// (3 = middle = 0), tags are 0 or 1.
export function featureVector(dna, book = {}) {
  const axes = AXES.map((_, i) => (dna.axes[i] ? (dna.axes[i] - 3) / 2 : 0));   // fehlende Achse = Mitte
  const tags = MODEL_TAGS.map((t) => (hasTag(dna, t) && (newTagsInModel || !NEW_TAGS.includes(t)) ? 1 : 0));
  const long = book.pages ? Math.max(-1, Math.min(1, (book.pages - 350) / 250)) : 0;
  const eras = eraWeights(book.year);
  return [...axes, ...tags, long, ...eras, popularity(book), inSeries(book, dna), choiceValue(dna)];
}

// How similar two books are (cosine, -1 to 1). Only axes and tags.
export function similarity(a, b) {
  const n = AXES.length + MODEL_TAGS.length;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < n; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}
