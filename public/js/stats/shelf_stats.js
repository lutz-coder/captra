// Statistics inspired by Hardcover's statistics page.
// All pure calculations without a screen, tested in tests/app/stats.test.mjs and tests/app/series.test.mjs.
//   strictVsOthers   strictness meter: your stars against the average on Hardcover
//   genreMoodStats   genres & moods: how many books, your stars, genre × mood
//   seriesProgress   series: how far you are in each series
//   pageHistogram    pace: how thick your books are
//   popularityTaste  suggestions: hidden gems against bestsellers

import { READ, READING, TO_READ, titleKey } from "../data/books.js";
import { hasTag } from "./dna.js";
import { GENRES, coreTitle } from "./recommend.js";
import { askedSeriesOf, consistentVolumes, omnibusOf, originalOf, seriesOf } from "./series.js";
import { MOOD_MAP, MOOD_NAMES, moodKey } from "./community.js";

const mean = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);
const round = (v, digits = 2) => (v === null ? null : Math.round(v * 10 ** digits) / 10 ** digits);
const rated = (books) => books.filter((b) => b.shelf === READ && b.rating > 0);

// ============================================================
// Strictness meter: you against the others
// ============================================================
export const MIN_OTHERS = 20;   // a book needs this many ratings on Hardcover for the average to count
// hcOf(book) → Hardcover data ({ rating, ratings }) or null
export function strictVsOthers(books, hcOf, top = 5) {
  const pairs = rated(books).map((b) => ({ book: b, hc: hcOf(b) }))
    .filter((p) => p.hc && p.hc.rating > 0 && p.hc.ratings >= MIN_OTHERS)
    .map((p) => ({ book: p.book, mine: p.book.rating, others: p.hc.rating, diff: round(p.book.rating - p.hc.rating) }));
  if (!pairs.length) return { count: 0, mine: null, others: null, diff: null, higher: [], lower: [] };
  const mine = mean(pairs.map((p) => p.mine));
  const others = mean(pairs.map((p) => p.others));
  return {
    count: pairs.length,
    mine: round(mine),
    others: round(others),
    diff: round(mine - others),
    higher: pairs.filter((p) => p.diff > 0).sort((a, b) => b.diff - a.diff).slice(0, top),
    lower: pairs.filter((p) => p.diff < 0).sort((a, b) => a.diff - b.diff).slice(0, top),
  };
}

// ============================================================
// Genres & moods
// ============================================================
// Moods from the book DNA (tags of the AI), with German names as on Hardcover
const DNA_MOODS = {
  emotional: "emotional", nachdenklich: "nachdenklich", geheimnisvoll: "geheimnisvoll", inspirierend: "inspirierend",
  abenteuerlich: "abenteuerlich", humor: "witzig", spannung: "angespannt", wohlfuehl: "unbeschwert", "schwere-themen": "düster",
};

// Moods of a book (German names): from Hardcover readers and from the book DNA together
export function moodsOf(dna, hc) {
  const set = new Set();
  for (const m of (hc && hc.moods) || []) {
    const key = moodKey(m);
    if (key in MOOD_MAP && MOOD_NAMES[key]) set.add(MOOD_NAMES[key]);
  }
  for (const [tag, name] of Object.entries(DNA_MOODS)) if (hasTag(dna, tag)) set.add(name);
  return [...set];
}

export const MIN_CELL = 2;   // a cell of the genre × mood table needs this many books
// → { genres: [{ id, label, books, stars }], moods: [{ label, books, stars }], grid: { genres, moods, cells: [[{ books, stars }]] } }
export function genreMoodStats(books, dnaById, hcOf, { maxMoods = 5, maxGenres = 8 } = {}) {
  const read = books.filter((b) => b.shelf === READ && dnaById[b.id]);
  const summary = (list) => ({ books: list.length, stars: round(mean(list.filter((b) => b.rating > 0).map((b) => b.rating))) });
  const genres = GENRES.map(([id, label, test]) => ({ id, label, list: read.filter((b) => test(dnaById[b.id])) }))
    .filter((g) => g.list.length).map((g) => ({ id: g.id, label: g.label, ...summary(g.list), list: g.list }))
    .sort((a, b) => b.books - a.books);
  const byMood = new Map();
  for (const b of read) {
    for (const m of moodsOf(dnaById[b.id], hcOf(b))) {
      if (!byMood.has(m)) byMood.set(m, []);
      byMood.get(m).push(b);
    }
  }
  const moods = [...byMood.entries()].map(([label, list]) => ({ label, ...summary(list), list })).sort((a, b) => b.books - a.books);
  const gridGenres = genres.slice(0, maxGenres);
  const gridMoods = moods.slice(0, maxMoods);
  const cells = gridGenres.map((g) => gridMoods.map((m) => {
    const both = g.list.filter((b) => m.list.includes(b));
    const s = summary(both);
    return s.books >= MIN_CELL ? s : { books: s.books, stars: null };
  }));
  const strip = ({ list, ...rest }) => rest;
  return {
    genres: genres.map(strip),
    moods: moods.map(strip),
    grid: { genres: gridGenres.map((g) => g.label), moods: gridMoods.map((m) => m.label), cells },
  };
}

// ============================================================
// Reihen
// ============================================================
export const PAUSE_DAYS = 180;
const lastName = (author) => String(author || "").trim().split(/\s+/).pop().toLowerCase();
const nameKey = (name) => String(name || "").toLocaleLowerCase("de").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
const nameWords = (name) => nameKey(name).split(" ").filter((w) => w.length >= 4 && !["chronicles", "chroniken", "series", "reihe", "saga", "trilogy", "trilogie"].includes(w));

// A series used to be named as in the title and was therefore split into several
// ("Miss Peregrine's Peculiar Children", "Die besonderen Kinder", "Miss Peregrine").
// Now per author: names attached to the same book (Goodreads title and AI lookup) and names with a
// shared longer word belong together. Shown is the name from the AI lookup (original language).
// sizeOf(name, author) → { total, finished } or null (unknown). total 0 = not a real series (dropped).
// → [{ name, author, total, finished, volumes: [{ n, book, state }], read, reading, wished, next, lastRead, days, status }]
// status: "liest du gerade" | "dran" | "pausiert" | "fertig gelesen"
export function seriesProgress(books, dnaById, today, sizeOf = () => null) {
  const entries = [];
  for (const b of books) {
    if (![READ, READING, TO_READ].includes(b.shelf)) continue;
    const s = seriesOf(b, dnaById[b.id]);
    if (!s || !(s.n >= 0)) continue;   // also #0 and #0.5 (prequels, e.g. Panem)
    const asked = askedSeriesOf(b);
    const names = [...new Set([asked && asked.name, s.name].filter(Boolean))];
    const goodreadsName = (String(b.title || "").match(/\(([^()]*?),?\s*#\s*[\d.]+(?:\s*[-–]\s*\d+)?\)\s*$/) || [])[1] || "";
    entries.push({ book: b, n: s.n, names, asked: asked ? asked.name : "", shown: goodreadsName.trim(), author: lastName(b.author) });
  }
  // Merge (union-find over the names, per author)
  const parent = new Map();
  const find = (x) => { while (parent.get(x) !== x) x = parent.get(x); return x; };
  const join = (a, b) => { const ra = find(a); const rb = find(b); if (ra !== rb) parent.set(ra, rb); };
  const key = (author, name) => `${author}|${nameKey(name)}`;
  for (const e of entries) for (const name of e.names) if (!parent.has(key(e.author, name))) parent.set(key(e.author, name), key(e.author, name));
  for (const e of entries) for (let i = 1; i < e.names.length; i++) join(key(e.author, e.names[0]), key(e.author, e.names[i]));
  const byAuthor = new Map();
  for (const k of parent.keys()) {
    const author = k.slice(0, k.indexOf("|"));
    if (!byAuthor.has(author)) byAuthor.set(author, []);
    byAuthor.get(author).push(k);
  }
  for (const list of byAuthor.values()) {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const wi = nameWords(list[i].slice(list[i].indexOf("|") + 1));
        const wj = new Set(nameWords(list[j].slice(list[j].indexOf("|") + 1)));
        if (wi.some((w) => wj.has(w))) join(list[i], list[j]);
      }
    }
  }
  const groups = new Map();
  for (const e of entries) {
    let root;
    if (e.names.length) root = find(key(e.author, e.names[0]));
    else {
      // without a name: belongs to this author's only series, otherwise a group of its own
      const roots = [...new Set((byAuthor.get(e.author) || []).map(find))];
      root = roots.length === 1 ? roots[0] : `${e.author}|`;
    }
    if (!groups.has(root)) groups.set(root, { entries: [], askedNames: [], names: [], shownNames: [] });
    const g = groups.get(root);
    g.entries.push(e);
    if (e.asked) g.askedNames.push(e.asked);
    g.names.push(...e.names);
    if (e.shown) g.shownNames.push(e.shown);
  }
  const mostCommon = (list) => {
    const count = {};
    for (const x of list) count[x] = (count[x] || 0) + 1;
    return Object.entries(count).sort((a, b) => b[1] - a[1])[0]?.[0] || "";
  };
  // Same series name with different authors (co-author, illustrator) = one series; it belongs to
  // the author with the most volumes ("Die Wilden Hühner" appeared twice, once under the illustrator)
  const byName = new Map();
  for (const [root, g] of [...groups.entries()].sort((a, b) => b[1].entries.length - a[1].entries.length)) {
    const nk = nameKey(mostCommon(g.askedNames) || mostCommon(g.names));
    if (nk.length < 5) continue;
    const first = byName.get(nk);
    if (!first) { byName.set(nk, g); continue; }
    first.entries.push(...g.entries.map((e) => ({ ...e, foreign: true })));
    first.askedNames.push(...g.askedNames);
    first.names.push(...g.names);
    first.shownNames.push(...g.shownNames);
    groups.delete(root);
  }
  // Compare titles: equal, or one is contained in the other (at least 8 characters), only unique hits.
  // "Das Vermächtnis der Drachenreiter" is contained in "Eragon – Das Vermächtnis der Drachenreiter".
  const volKey = (t) => titleKey(String(t || "").replace(/\s*\([^)]*\)\s*$/, ""));
  const matcher = (titles) => {
    // every title of a volume: original, German, and further spellings (server/hardcover_series.js mergeVolumes)
    const volumeKeys = titles.map((names) => {
      const keys = new Set();
      for (const t of Array.isArray(names) ? names : []) {
        if (volKey(t)) keys.add(volKey(t));
        // Part after a dash or colon ("Eragon – Der Auftrag des Ältesten" → "Der Auftrag des Ältesten")
        const parts = String(t || "").split(/\s+[-–—]\s+|:\s*/);
        if (parts.length > 1 && volKey(parts[parts.length - 1]).length >= 8) keys.add(volKey(parts[parts.length - 1]));
      }
      return [...keys];
    });
    return (b) => {
      for (const exact of [true, false]) {
        const hits = new Set();
        for (const t of [b.title, originalOf(b)]) {
          const k = volKey(t);
          if (!k) continue;
          volumeKeys.forEach((keys, i) => {
            if (keys.some((v) => v === k || (!exact && v.length >= 8 && k.length >= 8 && (v.includes(k) || k.includes(v))))) hits.add(i + 1);
          });
        }
        if (hits.size === 1) return [...hits][0];
        if (hits.size > 1) return 0;
      }
      return 0;
    };
  };
  // Name, volume list and title comparison per group
  const list = [...groups.values()].sort((x, y) => y.entries.length - x.entries.length);
  for (const g of list) {
    g.name = mostCommon(g.askedNames) || mostCommon(g.names);
    g.author = g.entries.find((e) => !e.foreign).book.author;
    let size = (g.name && sizeOf(g.name, g.author)) || null;
    if (size && !(size.total >= 0)) size = null;   // -1 = the AI did not know, asked again later
    g.size = size;
    g.titles = size && Array.isArray(size.titles) ? size.titles : [];
    g.numberOf = g.titles.length ? matcher(g.titles) : () => 0;
  }
  // If all books of a group by the same author match the volume titles of another series, they belong to it
  // (Eragon 1–3 are called "Eragon" on Goodreads, volume 4 "The Inheritance Cycle")
  for (const g of list) {
    if (g.gone || !g.titles.length) continue;
    for (const other of list) {
      if (other === g || other.gone || lastName(other.author) !== lastName(g.author)) continue;
      if (other.entries.every((e) => g.numberOf(e.book) > 0)) {
        g.entries.push(...other.entries);
        g.shownNames.push(...other.shownNames);
        other.gone = true;
      }
    }
  }
  const result = [];
  const used = new Set(entries.map((e) => e.book.id));
  for (const g of list) {
    if (g.gone) continue;
    const { name: askedName, author, size, titles, numberOf } = g;
    // Shown is the name your books carry on Goodreads (usually German), otherwise the one from the AI lookup.
    // The volume list still uses the AI name.
    const name = mostCommon(g.shownNames) || askedName;
    // Find books without a volume number in the title via the titles of the volumes ("Das Wunder von Narnia" = volume 1)
    if (titles.length) {
      // The number from the Goodreads title ("… (Eragon, #3)") always counts. The AI's titles decide only for
      // books without a number; the AI's German titles are sometimes shifted by one volume (Eragon 3 ended up on 4).
      for (const e of g.entries) {
        // Co-author: their number belongs to another count. #0, #0.5 or a number above the volume count
        // (prequels, extra volumes) are decided by the titles too.
        const mainNumber = Number.isInteger(e.n) && e.n >= 1 && e.n <= size.total;
        if (/#\s*\d/.test(e.book.title) && !e.foreign && mainNumber) continue;
        const n = numberOf(e.book);
        if (n) e.n = n;
      }
      const authors = new Set(g.entries.map((e) => lastName(e.book.author)));
      for (const b of books) {
        if (used.has(b.id) || ![READ, READING, TO_READ].includes(b.shelf) || !authors.has(lastName(b.author))) continue;
        const n = numberOf(b);
        if (!n) continue;
        used.add(b.id);
        g.entries.push({ book: b, n, names: [], asked: "", author: lastName(b.author) });
      }
    }
    // Two orders mixed (Narnia: Goodreads titles count by story, the AI by publication): two volumes 2, none 1.
    // Then one order for all books of the series: the volume titles, if they number every book without collision,
    // otherwise the first source order without collision (series.js consistentVolumes).
    const own = g.entries.filter((e) => !e.foreign);
    const collides = (numbers) => {
      const whole = numbers.filter((n) => Number.isInteger(n) && n > 0);
      return new Set(whole).size !== whole.length;
    };
    if (collides(own.map((e) => e.n))) {
      const byTitles = titles.length ? own.map((e) => numberOf(e.book)) : [];
      const bySource = consistentVolumes(own.map((e) => ({ book: e.book, dna: dnaById[e.book.id] })));
      const better = [byTitles, bySource].find((numbers) => numbers.length && numbers.every((n) => n > 0) && !collides(numbers));
      if (better) own.forEach((e, i) => { e.n = better[i]; });
    }
    // Books by another author without a matching title: the number is uncertain, keep only if the slot is free
    g.entries = g.entries.filter((e) => !e.foreign || !g.entries.some((o) => !o.foreign && o.n === e.n));
    // per volume the "best" state: read before reading before wish list
    const rank = { [READ]: 0, [READING]: 1, [TO_READ]: 2 };
    const byN = new Map();
    // With the same state the book with a Goodreads number wins ("Die Insel der besonderen Kinder (…, #1)"
    // before "Die Legenden der besonderen Kinder", which the AI had also put on volume 1)
    const numbered = (e) => (/#\s*\d/.test(e.book.title) && !e.foreign ? 0 : 1);
    for (const e of g.entries) {
      const old = byN.get(e.n);
      if (!old || rank[e.book.shelf] < rank[old.book.shelf] || (rank[e.book.shelf] === rank[old.book.shelf] && numbered(e) < numbered(old))) byN.set(e.n, e);
    }
    // Omnibus ("Die New-York-Trilogie", "#1-3"): one book, all its volumes. Free slots get the same book.
    const seriesNames = [askedName, ...g.names, ...g.shownNames].filter(Boolean);
    for (const e of [...byN.values()]) {
      const omni = e.foreign ? null : omnibusOf(e.book, seriesNames, titles);
      if (!omni) continue;
      const last = omni.to || (size && size.total > 0 ? size.total : null);
      for (let n = omni.from; last && n <= last; n++) if (!byN.has(n)) byN.set(n, { ...e, n });
    }
    const stateOf = (book) => (book.shelf === READ ? "read" : book.shelf === READING ? "reading" : "wished");
    const chosen = new Set([...byN.values()].map((e) => e.book.id));
    const volumes = [...byN.values()].sort((a, b) => a.n - b.n).map((e) => ({ n: e.n, book: e.book, state: stateOf(e.book) }));
    // read books that got no slot of their own count as extra volumes (companion book, duplicate)
    const seenBooks = new Set();
    for (const e of g.entries) {
      if (chosen.has(e.book.id) || seenBooks.has(e.book.id) || e.book.shelf !== READ) continue;
      seenBooks.add(e.book.id);
      volumes.push({ n: null, book: e.book, state: "read" });
    }
    const read = volumes.filter((v) => v.state === "read").map((v) => v.n);
    if (!read.length) continue;
    // Not a series according to the AI → dropped (e.g. Voyages extraordinaires, Grüffelo).
    // Unknown number of volumes (not asked yet or no answer): show only from two read volumes on.
    if (size && size.total === 0) continue;
    if (!size && volumes.filter((v) => v.state !== "wished").length < 2) continue;
    const total = size && size.total > 0 ? size.total : null;
    const reading = volumes.filter((v) => v.state === "reading").map((v) => v.n);
    const wished = volumes.filter((v) => v.state === "wished").map((v) => v.n);
    // main volumes 1 … total; everything else (prequel #0, novella #1.5, a volume the AI does not know yet) counts extra
    const isMain = (n) => Number.isInteger(n) && n >= 1 && (!total || n <= total);
    const extras = read.filter((n) => !isMain(n)).length;
    const highest = Math.max(0, ...read.filter(isMain), ...reading.filter(isMain));
    // there is a next volume only when it is known how many volumes the series has
    let next = total && highest + 1 <= total ? highest + 1 : null;
    // last volume read, but one is missing in between: the first missing one is the next
    if (total && !next) for (let n = 1; n <= total && !next; n++) if (!read.includes(n) && !reading.includes(n)) next = n;
    let lastRead = null;
    for (const v of volumes) if (v.state === "read" && v.book.dateRead && (!lastRead || v.book.dateRead > lastRead)) lastRead = v.book.dateRead;
    const days = lastRead && today ? Math.round((Date.parse(today) - Date.parse(lastRead)) / 86400000) : null;
    const done = Boolean(total) && read.filter((n) => n >= 1 && n <= total && Number.isInteger(n)).length >= total;
    // "fertig gelesen" only when really all volumes are read (not already when the last one is)
    const status = reading.length ? "liest du gerade" : done ? "fertig gelesen"
      : days !== null && days > PAUSE_DAYS ? "pausiert" : "dran";
    // Titles of the volumes (German, otherwise original) for the missing ones
    const titleOf = (n) => (titles[n - 1] ? titles[n - 1][1] || titles[n - 1][0] : "");
    // original title first (external lookups search it first, engine/next_volumes.mjs seriesPlan)
    const originalTitleOf = (n) => (titles[n - 1] ? titles[n - 1][0] || titles[n - 1][1] : "");
    result.push({ name, sizeName: askedName, author, extras, total, finished: total ? size.finished : null, volumes, read, reading, wished, next, lastRead, days, status, titleOf, originalTitleOf });
  }
  const order = { "liest du gerade": 0, current: 1, pausiert: 2, "fertig gelesen": 3 };
  return result.sort((a, b) => order[a.status] - order[b.status] || (b.lastRead || "").localeCompare(a.lastRead || ""));
}

// Names and authors of the series (for asking how many volumes there are)
export function seriesToSize(books, dnaById, today) {
  return seriesProgress(books, dnaById, today).filter((s) => s.sizeName).map((s) => ({ name: s.sizeName, author: s.author }));
}

// ============================================================
// Seitenzahlen
// ============================================================
export const PAGE_BINS = [[0, 199, "unter 200"], [200, 299, "200–299"], [300, 399, "300–399"], [400, 499, "400–499"],
  [500, 699, "500–699"], [700, Infinity, "ab 700"]];
// → [{ label, books, stars }]
export function pageHistogram(books) {
  const read = books.filter((b) => b.shelf === READ && b.pages > 0);
  return PAGE_BINS.map(([low, high, label]) => {
    const list = read.filter((b) => b.pages >= low && b.pages <= high);
    return { label, books: list.length, stars: round(mean(list.filter((b) => b.rating > 0).map((b) => b.rating))) };
  });
}

// ============================================================
// Hidden gems against bestsellers
// ============================================================
// By the number of readers on Hardcover
export const POPULARITY_BINS = [[0, 499, "Geheimtipps", "unter 500 Leser:innen"], [500, 4999, "Mittelfeld", "500 bis 5.000"],
  [5000, Infinity, "Bestseller", "ab 5.000"]];
export function popularityTaste(books, hcOf) {
  const pairs = rated(books).map((b) => ({ book: b, hc: hcOf(b) })).filter((p) => p.hc && p.hc.readers > 0);
  return POPULARITY_BINS.map(([low, high, label, range]) => {
    const list = pairs.filter((p) => p.hc.readers >= low && p.hc.readers <= high);
    return { label, range, books: list.length, stars: round(mean(list.map((p) => p.book.rating))) };
  });
}
