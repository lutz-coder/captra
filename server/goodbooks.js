// "Leser:innen mochten auch": books that the readers of your favourite books liked too (goodbooks-10k).
//
// The table goodbooks holds one row per book of the data set (10,000 much-rated books until 2017), with its 20
// neighbours: the books its readers liked most often too. It is loaded by hand (engine/python/goodbooks.py,
// workflow "goodbooks"); without it everything here returns empty and the engine works as before.
//
// Every night:
//   - the neighbours of the books you liked (4 or 5 stars) go into the book stock (catalog, a few dozen per
//     night), so they get a brief, book DNA and Hardcover like every stock book;
//   - plus a few of the most rated books of the data set that are not in the stock yet (it fills up slowly);
//   - the lane "Leser:innen mochten auch" (engine/python/lanes.py) gets per profile which candidate was liked by
//     the readers of which of your books.
// Reads only the rows of your books and of their neighbours (by key, indexed), never the whole table.

import { candidateKey } from "../public/js/stats/recommend.js";
import { ensureTables } from "./works.js";

export const NEIGHBOURS_SOURCE = "Vorrat: Leser:innen mochten auch (goodbooks)";
export const POPULAR_SOURCE = "Vorrat: Viel gelesen (goodbooks)";
export const NEIGHBOURS_PER_NIGHT = 40;   // each new stock book costs lookups (brief, book DNA, Hardcover)
export const POPULAR_PER_NIGHT = 20;
export const LIKED = 4;                   // stars from which a book of yours counts as liked
const BECAUSE = 3;                        // name at most this many of your books as the reason

async function rowsBy(db, column, keys, fields) {
  const out = [];
  const list = [...new Set(keys)].filter(Boolean);
  for (let i = 0; i < list.length; i += 90) {
    const part = list.slice(i, i + 90);
    const { results } = await db.prepare(`SELECT ${fields} FROM goodbooks WHERE ${column} IN (${part.map(() => "?").join(",")})`).bind(...part).all();
    out.push(...(results || []));
  }
  return out;
}

// own: [{ key, keys: [candidate keys of all its titles] }] → Map(own key → goodbooks row)
async function matchRows(db, own) {
  const keys = own.flatMap((b) => b.keys);
  const rows = [...await rowsBy(db, "key", keys, "key, alt, similar"), ...await rowsBy(db, "alt", keys, "key, alt, similar")];
  const byKey = new Map();
  for (const r of rows) {
    byKey.set(r.key, r);
    if (r.alt) byKey.set(r.alt, r);
  }
  const out = new Map();
  for (const b of own) {
    const row = b.keys.map((k) => byKey.get(k)).find(Boolean);
    if (row) out.set(b.key, row);
  }
  return out;
}

// Your books with all their titles (as shelved, original and English from the brief: "Der kleine Prinz" is
// "The Little Prince" in the data set). books: [{ title, author, stars }], otherTitles(book) → [titles]
export function ownBooks(books, otherTitles = () => []) {
  const out = new Map();
  for (const b of books) {
    if (!b.title || !b.author) continue;
    const key = candidateKey(b.title, b.author);
    const keys = [b.title, ...otherTitles(b)].filter(Boolean).map((t) => candidateKey(t, b.author));
    const old = out.get(key);
    out.set(key, { key, title: b.title, stars: Math.max(b.stars || 0, old ? old.stars : 0), keys: [...new Set(keys)] });
  }
  return [...out.values()];
}

const similarOf = (row) => {
  try { return JSON.parse(row.similar || "[]"); } catch { return []; }
};

// The neighbours of your liked books (4 or 5 stars), summed up: a book that the readers of several of your books liked
// counts more, five stars weigh more than four. Your own books (by their goodbooks key) are left out.
// → { neighbour key: { score, because: [your titles, best first] } }
export function readersFrom(own, matches) {
  const mine = new Set([...matches.values()].map((r) => r.key));
  const out = {};
  for (const b of own) {
    const row = matches.get(b.key);
    if (!row || !(b.stars >= LIKED)) continue;
    const weight = b.stars - LIKED + 1;   // 4 ★ → 1, 5 ★ → 2
    for (const [key, score] of similarOf(row)) {
      if (mine.has(key)) continue;
      const entry = out[key] || (out[key] = { score: 0, because: [] });
      entry.score += weight * score;
      entry.because.push([b.title, weight * score]);
    }
  }
  for (const entry of Object.values(out)) {
    entry.score = Math.round(entry.score * 10000) / 10000;
    entry.because = entry.because.sort((a, b) => b[1] - a[1]).slice(0, BECAUSE).map(([title]) => title);
  }
  return out;
}

// One profile → { readers (see readersFrom, for the stock), books: { your key: { as: goodbooks key, near: [[key, score]] } }
// (for the lane and its time-travel test in Python, which only takes the books read before a day), liked, matched }
export async function readersOf(db, own) {
  const empty = { readers: {}, books: {}, liked: own.filter((b) => b.stars >= LIKED).length, matched: 0 };
  if (!own.length) return empty;
  let matches;
  try {
    matches = await matchRows(db, own);
  } catch {
    return empty;   // table not loaded yet
  }
  const books = {};
  for (const [key, row] of matches) books[key] = { as: row.key, near: similarOf(row) };
  return { ...empty, readers: readersFrom(own, matches), books, matched: own.filter((b) => b.stars >= LIKED && matches.has(b.key)).length };
}

async function inCatalog(db, keys) {
  const known = new Set();
  for (let i = 0; i < keys.length; i += 90) {
    const part = keys.slice(i, i + 90);
    const { results } = await db.prepare(`SELECT key FROM catalog WHERE key IN (${part.map(() => "?").join(",")})`).bind(...part).all();
    for (const r of results || []) known.add(r.key);
  }
  return known;
}

async function stock(db, rows, source, now) {
  if (!rows.length) return 0;
  const known = await inCatalog(db, rows.map((r) => r.key));
  const fresh = rows.filter((r) => !known.has(r.key));
  if (fresh.length) {
    await db.batch(fresh.map((r) => db.prepare("INSERT OR IGNORE INTO catalog (key, title, author, year, source, created) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(r.key, r.title, r.author, r.year || 0, source, now)));
  }
  // marked also when the book was in the stock already: it is not offered again
  for (let i = 0; i < rows.length; i += 90) {
    const part = rows.slice(i, i + 90).map((r) => r.key);
    await db.prepare(`UPDATE goodbooks SET stocked = 1 WHERE key IN (${part.map(() => "?").join(",")})`).bind(...part).run();
  }
  return fresh.length;
}

// readers: the readersOf() results of all profiles. → { added, popular, open } or { missing: true } without the table
export async function addGoodbooksStock(db, readers, { now = Date.now(), max = NEIGHBOURS_PER_NIGHT, popular = POPULAR_PER_NIGHT } = {}) {
  const loaded = await db.prepare("SELECT 1 AS x FROM goodbooks LIMIT 1").first().catch(() => null);
  if (!loaded) return { missing: true };
  await ensureTables(db);
  const total = {};
  for (const r of readers) for (const [key, { score }] of Object.entries(r)) total[key] = (total[key] || 0) + score;
  const wanted = Object.keys(total).sort((a, b) => total[b] - total[a]);
  const rows = (await rowsBy(db, "key", wanted, "key, title, author, year, stocked")).filter((r) => !r.stocked);
  rows.sort((a, b) => total[b.key] - total[a.key]);
  const added = await stock(db, rows.slice(0, max), NEIGHBOURS_SOURCE, now);
  const { results } = await db.prepare("SELECT key, title, author, year FROM goodbooks WHERE stocked = 0 ORDER BY ratings DESC LIMIT ?").bind(popular).all();
  const popularAdded = await stock(db, results || [], POPULAR_SOURCE, now);
  return { added, popular: popularAdded, open: Math.max(0, rows.length - max) };
}
