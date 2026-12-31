// Input for the Python engine (engine/python/). The JavaScript engine (compute.mjs) has already prepared a
// profile's books exactly like the app and knows book DNA, Hardcover, reviews and the pool.
// Here that is written out as one flat JSON file per profile.
//
// Only Python computes. JavaScript learns and estimates nothing, it only prepares the books and the
// candidates here (wish list, pool, book stock).

import { DNF, READ, READING, TO_READ } from "../public/js/data/books.js";
import { AXES, TAGS } from "../public/js/stats/dna.js";
import { formatOf } from "../public/js/stats/formats.js";
import { languageOf } from "../public/js/stats/languages.js";
import { addDays } from "../public/js/data/dates.js";
import { openBooks, progressCheckpoints, soloPaces } from "../public/js/stats/reading_forecast.js";
import { dailyPages } from "../public/js/stats/pace.js";
import { candidateKey, knownWork, readByAuthor, sameWorkByDna } from "../public/js/stats/recommend.js";
import { mergeProgress } from "../public/js/stats/spotify_progress.js";
import { originalOf, seriesGate, seriesOf, withFirstYear } from "../public/js/stats/series.js";
import { isClassicSource } from "../server/works.js";

export const DNF_STARS = 1.5;   // dropped counts like 1.5 stars
export const poolId = (key) => `pool:${key}`;

// books you know, with everything you are reading right now (also only from the Goodreads widget) as "reading now"
export function knownBooks(books, current = []) {
  const ids = new Set(books.map((b) => b.id));
  const currentIds = new Set(current.map((c) => c.id));
  const live = current.filter((b) => !ids.has(b.id)).map((b) => ({ ...b, shelf: READING }));
  return [...books.map((b) => (currentIds.has(b.id) ? { ...b, shelf: READING } : b)), ...live];
}

// wish list and pool as candidates
export function candidatesOf({ books, settings, pool }) {
  return [
    ...books.filter((b) => b.shelf === TO_READ).map((b) => ({
      key: candidateKey(b.title, b.author), title: b.title, author: b.author, pages: b.pages, year: b.year,
      isbn: b.isbn, langs: [languageOf(b, settings.languages, books)].filter((l) => l !== "open"),
      source: "tbr", book: b, dnaId: b.id,
    })),
    ...(pool || []).map((b) => ({
      key: candidateKey(b.title, b.author), title: b.title, author: b.author, pages: b.pages, year: withFirstYear(b).year, isbn: b.isbn,
      langs: String(b.langs || "").split(",").map((l) => ({ ger: "de", eng: "en" })[l]).filter(Boolean),
      source: "pool", dnaId: poolId(b.key), origin: b.source || "",
    })),
  ];
}

const hcFields = (hc) => (hc ? { id: hc.id || 0, rating: hc.rating || null, ratings: hc.ratings || 0, readers: hc.readers || 0, moods: hc.moods || [], warnings: hc.warnings || [],
  image: hc.image || "", isbn: hc.isbn || "" } : null);
// axes and tags, plus the second round (engine/python/themes.py): themes, when it is set, who tells it, original language
const dnaFields = (d) => (d && d.known && d.axes
  ? { axes: d.axes, tags: d.tags || [], themes: d.themes || [], era: d.era || "", pov: d.pov || "", lang: d.lang || "" }
  : null);

// work of a book (all languages the same): from the brief, otherwise from the original title (book_facts).
// If there are work groups (server/work_groups.js), the group. It knows all spellings,
// languages and nearly equal titles ("Der zerbrochne Krug" = "Der zerbrochene Krug").
export function workOf(b, briefs = {}, groups = null) {
  const key = candidateKey(b.title, b.author);
  if (groups) return groups.of(key);
  if (briefs[key] && briefs[key].work) return briefs[key].work;
  return candidateKey(originalOf(b) || b.title, b.author);
}

const seriesFields = (b, dna) => {
  const s = seriesOf(b, dna);
  return { series_name: s ? s.name || "" : "", series_number: s ? s.n || 0 : 0 };
};

// Solo pace of every finished book, exactly as the app computes it (stats/reading_forecast.js), for the
// Monte Carlo range of the books you are reading (engine/python/reading_pace.py)
export function readingSamples(books, current, formats, today) {
  return soloPaces(books, current || [], formats, today).map((s) => ({
    group: s.group, solo: s.solo, eff_days: s.effDays, pages: s.book.pages,
    start: addDays(s.book.dateRead, -(s.days - 1)), end: s.book.dateRead, real_start: s.realStart,
  }));
}

// Every finished book with a date: when it was finished and from when you read it (as soloPaces counts it; without
// pages or period: started = finished), for the year forecast with open books (engine/python/forecast_open.py)
export function readPeriods(books, current, formats, today) {
  const byId = new Map(soloPaces(books, current || [], formats, today).map((s) => [s.book.id, s]));
  return books.filter((b) => b.shelf === READ && b.dateRead && b.dateRead <= today).map((b) => {
    const s = byId.get(b.id);
    return s ? { end: b.dateRead, start: addDays(b.dateRead, -(s.days - 1)), group: s.group, eff_days: s.effDays, real_start: s.realStart }
      : { end: b.dateRead, start: b.dateRead, group: "book", eff_days: 1, real_start: false };
  });
}

// Your entered progress plus the one from your Goodreads updates (stats/goodreads_updates.js; yours wins per day)
const progressOf = (settings) => mergeProgress(settings.own_progress || {}, settings.gr_progress || {});

// What you are reading now (stats/reading_forecast.js openBooks), with a typical page count when it is missing
export function openNow(books, current, settings, today) {
  const pages = books.filter((b) => b.shelf === READ && b.pages).map((b) => b.pages).sort((a, b) => a - b);
  const typical = pages.length ? pages[Math.floor(pages.length / 2)] : 0;
  return openBooks(books, current || [], settings.formats, today, typical, progressOf(settings));
}

// Stars as the taste models learn them. A book on your Goodreads shelf "favorites" (stats/live_shelf.js
// withLiveShelves) is a signal too: without stars it counts as 5, with stars a quarter more (at most 5).
export const FAVORITE_BONUS = 0.25;
export function starsOf(b) {
  if (b.shelf === DNF) return DNF_STARS;
  if (b.shelf !== READ) return null;
  if (b.favorite) return b.rating ? Math.min(5, b.rating + FAVORITE_BONUS) : 5;
  return b.rating || null;
}

// input as in compute.mjs. extra: more candidates (book stock), briefs: briefs { key: { werk, … } }
export function pythonInput(profile, input, { extra = [], briefs = {}, groups = null, seriesOnly = [], titlesOf = null, trending = null,
  seriesSkipped = [], seriesConfirmed = null, goodbooks = {}, knownElsewhere = [], fullReport = false } = {}) {
  const { books, settings, hcByKey, tones, today, dnaById } = input;
  const notes = input.notes || {};   // what your review praises (p) and criticises (k), server/review_tone.js

  // with everything you are reading right now (for "Passt das zu dir?", which Python computes)
  const ownBooks = knownBooks(books, input.current).map((b) => {
    const dna = dnaById[b.id];
    const series = seriesOf(b, dna);
    return {
      id: String(b.id), key: candidateKey(b.title, b.author), title: b.title, author: b.author, shelf: b.shelf, rating: b.rating || 0,
      stars: starsOf(b), favorite: Boolean(b.favorite),
      date_read: b.dateRead || "", date_added: b.undated ? "" : b.dateAdded || "", date_started: b.dateStarted || "",
      pages: b.pages || 0, year: b.year || 0, format: formatOf(b, settings.formats), language: languageOf(b, settings.languages, books),
      read_count: b.readCount || 0, review_length: String(b.review || "").length, tone: tones[b.id] || 0,
      review_notes: notes[b.id] || null,
      series_number: series ? series.n || 0 : 0, series_name: series ? series.name || "" : "",
      work: workOf(b, briefs, groups),
      titles: (titlesOf && titlesOf(candidateKey(b.title, b.author))) || null,
      dna: dnaFields(dna), hc: hcFields(hcByKey[candidateKey(b.title, b.author)]),
    };
  });

  // candidates: all that come into question at all (without mood and language)
  const mine = knownBooks(books, input.current);
  const byAuthor = readByAuthor(mine);
  const feedback = settings.rec_feedback || {};
  const candidates = [];
  const feedbackDna = {};   // book DNA of the books where you pressed a button (learning signal for the lanes)
  const seen = new Set();
  // series without a next volume, and why (engine/next_volumes.mjs seriesPlan), then the next volumes that fall out here
  const nextVolumesDropped = [...seriesSkipped];
  for (const c of [...candidatesOf(input).map((c) => ({ ...c, hc: hcByKey[c.key] || null })), ...extra]) {
    // the next volumes of your series that fall out here, and why (Python adds them to the report: lanes.py)
    const drop = (why) => { if (c.source === "series") nextVolumesDropped.push({ title: c.title, why }); };
    if (seen.has(c.key)) { drop("schon unter den Kandidaten"); continue; }
    if (knownWork(c, byAuthor)) { drop("schon gelesen oder auf deinen Regalen (Titel)"); continue; }
    seen.add(c.key);
    const fb = feedback[c.key];
    const dna = dnaById[c.dnaId];
    if (fb && dna && dna.known && dna.axes) feedbackDna[c.key] = dna.axes;
    if (fb && fb[0] === "never") { drop("„Nicht für mich“"); continue; }
    if (!dna || !dna.known || !dna.axes || dna.axes.length < AXES.length - 1) { drop("noch keine Buch-DNA"); continue; }
    if (sameWorkByDna(c, dna, byAuthor, dnaById)) { drop("gleiche Buch-DNA wie ein Buch von dir"); continue; }
    const gate = seriesGate(c, dna, mine, dnaById);
    candidates.push({
      key: c.key, title: c.title, author: c.author, source: c.source, origin: c.origin || "", work: workOf(c, briefs, groups),
      // the next volume of your series brings its series name (engine/next_volumes.mjs), so Python finds the volume before
      ...(c.series_name ? { series_name: c.series_name, series_number: c.series_number || 0 } : seriesFields(c, dna)),
      titles: (titlesOf && titlesOf(c.key)) || null,   // German and English title, for the app (ui/titles.js)
      classic: isClassicSource(c.origin || ""),
      trending: Boolean(trending && trending({ ...c, hc: c.hc || hcByKey[c.key] })),   // read a lot right now (server/works.js)
      pages: c.pages || 0, year: c.year || 0,
      languages: c.langs || [], series_ok: Boolean(gate.ok), saved: Boolean(fb && fb[0] === "saved"),
      dna: dnaFields(dna), hc: hcFields(c.hc || hcByKey[c.key]),
    });
  }

  return {
    profile, today, axes: AXES.map(([name]) => name), tags: TAGS,
    // reading goal of this year (for the chance in the Monte Carlo forecast, engine/python/forecast.py)
    goal: Number(settings.goal_year) === Number(String(today).slice(0, 4)) ? Number(settings.goal) || 0 : 0,
    // the profiles this one follows (stats/follow.js); null = never chosen, then everyone counts as a friend
    following: settings.following && typeof settings.following === "object" ? Object.keys(settings.following) : null,
    books: ownBooks.filter((b) => [READ, DNF, TO_READ, READING].includes(b.shelf)),
    // friends' books the app counts as yours under another title (candidates.py drops them from the friends lane)
    known_elsewhere: knownElsewhere,
    full_report: fullReport,   // the lanes written out in the check report (engine/python/check_report.py)
    reading_samples: readingSamples(books, input.current, settings.formats, today),
    // for the year forecast with the books you are reading (engine/python/forecast_open.py)
    read_periods: readPeriods(books, input.current, settings.formats, today),
    open_books: openNow(books, input.current, settings, today),
    // pages per day over your whole history (stats/pace.js, with the progress of your data copy), for the weather
    // measurement (engine/python/weather.py): [[day, pages], …]
    reading_days: dailyPages(books).map((d) => [d.date, d.pages]),
    // your entered progress as points, to test how much an entry tells (engine/python/entry_progress.py)
    progress_checkpoints: progressCheckpoints(books, input.current || [], settings.formats, today, progressOf(settings)),
    candidates,
    next_volumes_dropped: nextVolumesDropped,
    // your buttons on the suggestions (Gemerkt / Später / Nicht für mich), as a learning signal
    feedback: Object.entries(feedback).map(([key, f]) => ({ key, match_kind: f[0], day: f[1] || "", title: f[2] || "", author: f[3] || "", dna: feedbackDna[key] || null })),
    // keys that according to Hardcover are only the name of a series (also books of friends)
    series_only: [...seriesOnly],
    // names of the real series (with a known number of volumes): only their later volumes are "Reihe weiterlesen"
    series_confirmed: seriesConfirmed,
    // goodbooks-10k: your books found in the data set and the books their readers liked too
    // { your key: { as: goodbooks key, near: [[key, score], …] } } (server/goodbooks.js, engine/python/readers.py)
    goodbooks,
  };
}
