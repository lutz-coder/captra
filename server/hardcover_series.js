// Volumes of a series from Hardcover (number and title of every main volume), before the AI's list.
//
// The AI names the volumes of a series once (server/series_sizes.js), but it invents titles that sound right
// (German titles above all: a "Pippi" volume 2 that does not exist). Hardcover keeps the series as data
// (series → book_series with position), so its list counts first; the AI's stays as the fallback and still
// decides whether something is a real series at all ("b": [] for loose books).
//
// Searched with the series' name in the original language (as the AI and Goodreads name it) and the author;
// among the hits only series by the same author, the one whose name or volumes fit best. Volumes: integer
// positions 1, 2, 3 … without compilations and merged duplicates, the most read book per position.
// Remembered in the table series_hardcover (found 180 days, not found 60 days). Few series per engine run
// (Hardcover allows 60 requests a minute; a series takes 2–3).

import { hardcoverQuery } from "./hardcover.js";
import { sameTitle } from "./series_check.js";
import { seriesSizeKey } from "../public/js/stats/series.js";

export const SERIES_PER_RUN = 15;
const KEEP_FOUND_MS = 180 * 24 * 3600 * 1000;
const KEEP_NONE_MS = 60 * 24 * 3600 * 1000;
const PAUSE_MS = 1100;   // about one request a second

export const SERIES_SEARCH = `query SeriesSearch($q: String!) {
  search(query: $q, query_type: "Series", per_page: 5, page: 1) { results }
}`;
export const SERIES_BOOKS = `query SeriesBooks($id: Int!) {
  series(where: {id: {_eq: $id}}, limit: 1) {
    id name is_completed
    book_series(distinct_on: position, order_by: [{position: asc}, {book: {users_count: desc}}],
      where: {compilation: {_eq: false}, book: {canonical_id: {_is_null: true}}}) { position book { title } }
  }
}`;

const lastName = (author) => String(author || "").trim().split(/\s+/).pop().toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "");
const plainWords = (text) => String(text || "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "")
  .split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !["series", "reihe", "saga", "chronicles", "chroniken"].includes(w));

function hitsOf(data) {
  let results = data && data.search && data.search.results;
  if (typeof results === "string") {
    try { results = JSON.parse(results); } catch { results = null; }
  }
  return (results && Array.isArray(results.hits) ? results.hits : []).map((h) => (h && h.document) || {});
}

// The series among the search hits: same author; then a shared name word or known volume titles among its books;
// the most read of those. hints: titles of volumes we know (the AI's list, your books' original titles).
export function pickSeries(data, name, author, hints = []) {
  const last = lastName(author);
  const wanted = new Set(plainWords(name));
  const scored = hitsOf(data)
    .filter((d) => d && (d.id || d.slug) && last && lastName(d.author_name || (d.author && d.author.name)).includes(last))
    .map((d) => {
      const byName = plainWords(d.name).some((w) => wanted.has(w)) ? 2 : 0;
      const books = Array.isArray(d.books) ? d.books.map((b) => (typeof b === "string" ? b : (b && b.title) || "")) : [];
      const byBooks = hints.filter((h) => books.some((b) => sameTitle(b, h))).length;
      return { d, score: byName + byBooks };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || (Number(b.d.readers_count) || 0) - (Number(a.d.readers_count) || 0));
  return scored.length ? scored[0].d : null;
}

// book_series rows → { total, finished, titles: [[title, ""], …] } or null (fewer than two main volumes)
export function volumesOf(series) {
  if (!series) return null;
  const byN = new Map();
  for (const row of Array.isArray(series.book_series) ? series.book_series : []) {
    const n = Number(row && row.position);
    const title = String((row && row.book && row.book.title) || "").trim().slice(0, 150);
    if (Number.isInteger(n) && n >= 1 && n <= 60 && title && !byN.has(n)) byN.set(n, title);
  }
  const total = Math.max(0, ...byN.keys());
  if (byN.size < 2 || byN.size < total / 2) return null;   // too many gaps: not a list to trust
  const titles = [];
  for (let n = 1; n <= total; n++) titles.push([byN.get(n) || "", ""]);
  return { total, finished: series.is_completed === null || series.is_completed === undefined ? null : Boolean(series.is_completed), titles, name: String(series.name || "") };
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// One series → { total, finished, titles, name } | { none: true }
export async function searchSeries(env, name, author, hints = [], { fetchFn = fetch, wait = pause } = {}) {
  let hit = null;
  for (const q of [name, `${name} ${author}`]) {
    hit = pickSeries(await hardcoverQuery(env, SERIES_SEARCH, { q: q.slice(0, 200) }, fetchFn), name, author, hints);
    await wait(PAUSE_MS);
    if (hit) break;
  }
  if (!hit || !Number(hit.id)) return { none: true };
  const data = await hardcoverQuery(env, SERIES_BOOKS, { id: Number(hit.id) }, fetchFn);
  await wait(PAUSE_MS);
  return volumesOf(Array.isArray(data.series) ? data.series[0] : null) || { none: true };
}

// The stored Hardcover lists of these series: { sizeKey: data }
export async function readSeriesHardcover(db, keys) {
  const found = {};
  for (let i = 0; i < keys.length; i += 50) {
    const part = keys.slice(i, i + 50);
    if (!part.length) continue;
    const { results } = await db.prepare(`SELECT key, data, checked FROM series_hardcover WHERE key IN (${part.map(() => "?").join(",")})`).bind(...part).all();
    for (const row of results || []) {
      try { found[row.key] = { ...JSON.parse(row.data), checked: row.checked }; } catch { /* broken row: asked again */ }
    }
  }
  return found;
}

// Engine step: ask Hardcover for up to max series without a (fresh) answer; series never asked before first.
// series: [{ name, author, hints? }] → { asked, found, pending, error? }
export async function hardcoverSeriesStep(env, series, { now = Date.now(), max = SERIES_PER_RUN, fetchFn = fetch, wait = pause } = {}) {
  const result = { asked: 0, found: 0, pending: 0 };
  if (!env.HARDCOVER_TOKEN || !series.length) return result;
  const items = [];
  const seen = new Set();
  for (const s of series) {
    const key = seriesSizeKey(s.name, s.author);
    if (!lastName(s.author) || !plainWords(s.name).length || seen.has(key)) continue;
    seen.add(key);
    items.push({ ...s, key });
  }
  const known = await readSeriesHardcover(env.DB, items.map((s) => s.key));
  const stale = (row) => now - row.checked >= (row.none ? KEEP_NONE_MS : KEEP_FOUND_MS);
  const todo = [...items.filter((s) => !known[s.key]), ...items.filter((s) => known[s.key] && stale(known[s.key]))];
  for (const s of todo.slice(0, max)) {
    let answer;
    try {
      answer = await searchSeries(env, s.name, s.author, s.hints || [], { fetchFn, wait });
    } catch (error) {
      result.error = error.message;
      break;
    }
    result.asked += 1;
    if (!answer.none) result.found += 1;
    await env.DB.prepare("INSERT OR REPLACE INTO series_hardcover (key, data, checked) VALUES (?, ?, ?)").bind(s.key, JSON.stringify(answer), now).run();
  }
  result.pending = Math.max(0, todo.length - result.asked);
  return result;
}

const sameVolume = (a, b) => Boolean(a && b) && sameTitle(a, b);

// AI list + Hardcover list → the list the app uses, with what disagrees (for the report).
// ai: { total, finished, titles: [[original, german], …] } (total 0 = no real series: stays so), hc: volumesOf().
// Each volume: [Hardcover title, German title, the AI's titles for this number if they differ]. The AI's German title
// stays where its original title is the same book as Hardcover's, or where both lists have the same number of
// volumes (then the numbers line up; Hardcover's titles are often English for a Swedish or German original).
// The extra titles help find your books by title.
export function mergeVolumes(ai, hc) {
  if (!hc || hc.none || !(hc.total >= 2)) return ai;
  if (ai && ai.total === 0) return ai;
  const aiTitles = (ai && Array.isArray(ai.titles) ? ai.titles : []);
  const aligned = Boolean(ai) && ai.total === hc.total;
  const titles = hc.titles.map(([title], i) => {
    const [o = "", d = ""] = aiTitles[i] || [];
    const same = sameVolume(o, title) || sameVolume(d, title);
    const extra = same ? [] : [o, d].filter(Boolean);
    return [title || o, same || aligned ? d : "", ...extra];
  });
  const merged = { total: hc.total, finished: hc.finished === null ? Boolean(ai && ai.finished) : hc.finished, titles, source: "hardcover" };
  const notes = [];
  if (ai && ai.total > 0 && ai.total !== hc.total) notes.push(`KI ${ai.total} Bände, Hardcover ${hc.total}`);
  if (ai && ai.total > 0) {
    const wrong = [];
    hc.titles.forEach(([title], i) => {
      const [o = "", d = ""] = aiTitles[i] || [];
      if (title && (o || d) && !sameVolume(o, title) && !sameVolume(d, title)) wrong.push(`Band ${i + 1} KI „${o || d}“, Hardcover „${title}“`);
    });
    if (wrong.length) notes.push(...wrong.slice(0, 2), ...(wrong.length > 2 ? [`${wrong.length - 2} weitere`] : []));
  }
  if (notes.length) merged.disagree = notes.join("; ");
  return merged;
}

// Series Hardcover names for books of yours (table hc_series, engine/python/lookup.py): { bookKey: { name, n } }
export async function readBookSeries(db, keys) {
  const found = {};
  for (let i = 0; i < keys.length; i += 80) {
    const part = keys.slice(i, i + 80);
    if (!part.length) continue;
    const { results } = await db.prepare(`SELECT key, name, n FROM hc_series WHERE name != '' AND key IN (${part.map(() => "?").join(",")})`).bind(...part).all();
    for (const row of results || []) found[row.key] = { name: row.name, n: Number(row.n) };
  }
  return found;
}
