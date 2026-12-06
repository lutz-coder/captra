// Hardcover: average rating and number of readers for books in the suggestion pool.
//
// Hardcover is a book community with an open API (GraphQL, api.hardcover.app).
// The key is a Cloudflare secret HARDCOVER_TOKEN on the server, never in the app.
// Hardcover's rules: other users' data (single people's ratings, their lists) is off limits.
// So the app asks ONLY for book data: average, number of ratings, readers, year,
// pages, ISBN. It shows them labelled "Hardcover". Requests only from the server, never from the browser.
//
// Hardcover's limits: 60 requests per minute, a request may take at most a few seconds.
// So at most PER_CALL books per call; what is missing the app fetches next time.
// Everything is remembered in the table hardcover_books (found: 60 days, not found: 14 days).

import { sameBook } from "./blurb.js";

const API = "https://api.hardcover.app/v1/graphql";
const TIMEOUT_MS = 6000;
export const PER_CALL = 10;
const FEW_RATINGS = 50;   // fewer ratings for the original title: also search with the German title
const KEEP_MS = 60 * 24 * 3600 * 1000;
const RETRY_MS = 14 * 24 * 3600 * 1000;

export const HARDCOVER_SEARCH = `query Search($q: String!) {
  search(query: $q, query_type: "Book", per_page: 5, page: 1) { results }
}`;
const ME = "query Me { me { id } }";

// The key as Hardcover wants it: "Bearer eyJ…" (on the Hardcover page it sometimes already
// has "Bearer " in front, sometimes not)
export function authHeader(token) {
  const clean = String(token || "").trim();
  if (!clean) return "";
  return /^bearer\s/i.test(clean) ? `Bearer ${clean.replace(/^bearer\s+/i, "")}` : `Bearer ${clean}`;
}

export async function hardcoverQuery(env, query, variables = {}, fetchFn = fetch) {
  const auth = authHeader(env.HARDCOVER_TOKEN);
  if (!auth) throw new Error("Kein Hardcover-Schlüssel hinterlegt.");
  const response = await fetchFn(API, {
    method: "POST",
    headers: { "Content-Type": "application/json", authorization: auth, "User-Agent": "Lesestatistik/3.5 (privat)" },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Hardcover antwortet mit ${response.status}`);
  const data = await response.json();
  if (data.errors && data.errors.length) throw new Error(`Hardcover: ${String(data.errors[0].message || "Fehler").slice(0, 120)}`);
  return data.data || {};
}

// The matching book from the search. Hardcover delivers the hits as a Typesense result:
// results = { hits: [{ document: { title, author_names, rating, ratings_count, users_count, … } }] }
export function matchHardcover(data, title, author) {
  let results = data && data.search && data.search.results;
  if (typeof results === "string") {
    try { results = JSON.parse(results); } catch { results = null; }
  }
  const hits = (results && Array.isArray(results.hits) ? results.hits : []).map((h) => (h && h.document) || {});
  // Among several matching hits the one with the most ratings ("Die drei Musketiere"
  // ended up at a German entry with 3 ratings instead of the book with 664)
  const doc = hits.filter((d) => sameBook(d.title, d.author_names || d.contributions || [], title, author))
    .sort((a, b) => (Number(b.ratings_count) || 0) - (Number(a.ratings_count) || 0))[0];
  if (!doc) return null;
  const number = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const isbns = (Array.isArray(doc.isbns) ? doc.isbns : []).filter((i) => String(i).length === 13);
  return {
    rating: Math.round(number(doc.rating) * 100) / 100,
    ratings: Math.round(number(doc.ratings_count)),
    readers: Math.round(number(doc.users_count)),
    year: Math.round(number(doc.release_year)),
    pages: Math.round(number(doc.pages)),
    isbn: String(isbns.find((i) => String(i).startsWith("9783")) || isbns[0] || ""),
    slug: typeof doc.slug === "string" ? doc.slug.slice(0, 120) : "",
    image: doc.image && typeof doc.image.url === "string" && doc.image.url.startsWith("https://") ? doc.image.url : "",   // for the cover
    // Hardcover id (for "trending") and what readers entered there
    id: Math.round(number(doc.id)) || 0,
    ...communityTags(doc),
  };
}

// Moods, genres and content warnings that readers enter on Hardcover. In the search they come
// as lists (moods, genres, content_warnings), in the library as cached_tags ({ Mood: [{ tag, count }], … }).
const words = (list, max = 10) => (Array.isArray(list) ? list : []).map((t) => (t && typeof t === "object" ? t.tag : t))
  .filter((t) => typeof t === "string" && t.trim()).map((t) => t.trim().slice(0, 60)).slice(0, max);
export function communityTags(doc) {
  const cached = doc && doc.cached_tags && typeof doc.cached_tags === "object" ? doc.cached_tags : {};
  return {
    moods: words(doc.moods || cached.Mood),
    genres: words(doc.genres || cached.Genre),
    warnings: words(doc.content_warnings || cached["Content Warning"]),
  };
}

export async function searchHardcover(env, title, author, fetchFn = fetch) {
  const data = await hardcoverQuery(env, HARDCOVER_SEARCH, { q: `${title} ${author}`.slice(0, 200) }, fetchFn);
  return matchHardcover(data, title, author);
}

// Does the key work? For the display on the page Vorschläge.
export async function hardcoverStatus(env, fetchFn = fetch) {
  if (!env.HARDCOVER_TOKEN) return { configured: false, ok: false, message: "Kein Hardcover-Schlüssel hinterlegt (Cloudflare-Secret HARDCOVER_TOKEN)." };
  try {
    await hardcoverQuery(env, ME, {}, fetchFn);
    return { configured: true, ok: true, message: "Hardcover ist verbunden." };
  } catch (error) {
    return { configured: true, ok: false, message: error.message };
  }
}

// books: [{ key, title, author, original? }] → { info: { key: {...} | null }, pending: number }
// If Hardcover does not find the (mostly German) title, the server searches with the original title (from the AI,
// server/series_check.js). "Not found" is remembered as { none: true, withOriginal }: if the original title
// arrived only later, it searches again right away instead of after 14 days. At most PER_CALL requests per call.
export async function cachedHardcover(env, books, { now = Date.now(), fetchFn = fetch } = {}) {
  const info = {};
  const seriesOnly = [];   // titles that are only the name of a series on Hardcover (Python marks reihe: true)
  if (!books.length) return { info, pending: 0, seriesOnly };
  const keys = books.map((b) => b.key);
  const known = new Map();
  for (let i = 0; i < keys.length; i += 80) {
    const part = keys.slice(i, i + 80);
    const { results } = await env.DB.prepare(`SELECT key, data, checked FROM hardcover_books WHERE key IN (${part.map(() => "?").join(",")})`).bind(...part).all();
    for (const row of results || []) known.set(row.key, row);
  }
  const todo = [];
  const hasOriginal = (b) => Boolean(b.original) && b.original.toLowerCase() !== b.title.toLowerCase();
  for (const b of books) {
    const row = known.get(b.key);
    const data = row ? JSON.parse(row.data) : null;
    const found = data && !data.none ? data : null;
    // not found, but by now the original title is known. Also found books
    // not yet searched with the original title (orig), once more.
    const missedOriginal = hasOriginal(b) && !(data && (data.withOriginal || data.orig));
    // Hits from before the Hardcover moods (no moods field) are searched again once
    const withoutTags = found && !Array.isArray(found.moods);
    const fresh = row && now - row.checked < (found ? KEEP_MS : RETRY_MS) && !missedOriginal && !withoutTags;
    if (row) info[b.key] = found;
    if (data && data.none && data.series) seriesOnly.push(b.key);
    if (!fresh) todo.push(b);
  }
  if (!env.HARDCOVER_TOKEN) return { info, pending: 0, unavailable: true, seriesOnly };
  const done = [];
  let calls = 0;
  for (const b of todo) {
    if (calls >= PER_CALL) break;
    try {
      // always with the original title first, the German title only when the original finds nothing
      // or only a small entry (then the hit with more ratings counts)
      const first = hasOriginal(b) ? b.original : b.title;
      calls += 1;
      let found = await searchHardcover(env, first, b.author, fetchFn);
      if (hasOriginal(b) && (!found || found.ratings < FEW_RATINGS) && calls < PER_CALL) {
        calls += 1;
        const other = await searchHardcover(env, b.title, b.author, fetchFn);
        if (other && (!found || other.ratings > found.ratings)) found = other;
      }
      if (found) found = { ...found, orig: hasOriginal(b) };
      info[b.key] = found;
      done.push([b.key, found || { none: true, withOriginal: hasOriginal(b) }]);
    } catch (error) {
      console.warn("Hardcover:", error.message);
      return { info, seriesOnly, pending: todo.length - done.length, error: error.message, ...(await save(env, done, now)) };
    }
  }
  await save(env, done, now);
  return { info, seriesOnly, pending: Math.max(0, todo.length - done.length) };
}

async function save(env, done, now) {
  if (done.length) {
    await env.DB.batch(done.map(([key, data]) => env.DB.prepare(
      "INSERT OR REPLACE INTO hardcover_books (key, data, checked) VALUES (?, ?, ?)",
    ).bind(key, JSON.stringify(data), now)));
  }
  return {};
}

// ============================================================
// Your own Hardcover library (if you imported your Goodreads list there)
// ============================================================
// With it the app knows the exact Hardcover entry for your books, without searching by title.
// Only your own data, with the read-only key. Paged, LIBRARY_PAGE books each.

export const LIBRARY_PAGE = 100;
const MAX_LIBRARY = 2000;
const BOOK_FIELDS = "id title slug rating ratings_count users_count release_year pages contributions { contribution author { name } }";
const LIBRARY = (withTags) => `query Library($offset: Int!) {
  me { user_books(limit: ${LIBRARY_PAGE}, offset: $offset, order_by: {id: asc}) {
    edition { isbn_13 isbn_10 title }
    book { ${BOOK_FIELDS}${withTags ? " cached_tags" : ""} }
  } }
}`;

function libraryEntry(item) {
  const book = (item && item.book) || {};
  const edition = (item && item.edition) || {};
  const number = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  // writers first (contribution empty or "Author"), illustrators and translators after them
  const list = (Array.isArray(book.contributions) ? book.contributions : []).filter((c) => c && c.author && c.author.name);
  const writer = (c) => !c.contribution || /^author$/i.test(String(c.contribution).trim());
  const authors = [...list.filter(writer), ...list.filter((c) => !writer(c))].map((c) => c.author.name);
  return {
    id: Math.round(number(book.id)), title: String(book.title || ""), author: authors[0] || "",
    edition: String(edition.title || ""), isbn: String(edition.isbn_13 || edition.isbn_10 || ""),
    rating: Math.round(number(book.rating) * 100) / 100, ratings: Math.round(number(book.ratings_count)),
    readers: Math.round(number(book.users_count)), year: Math.round(number(book.release_year)),
    pages: Math.round(number(book.pages)), slug: typeof book.slug === "string" ? book.slug.slice(0, 120) : "",
    ...communityTags(book),
  };
}

// → { books: [...], error? }. If the query with cached_tags fails (API different than expected),
// it goes on without.
export async function hardcoverLibrary(env, fetchFn = fetch) {
  const books = [];
  let withTags = true;
  for (let offset = 0; offset < MAX_LIBRARY; offset += LIBRARY_PAGE) {
    let data;
    try {
      data = await hardcoverQuery(env, LIBRARY(withTags), { offset }, fetchFn);
    } catch (error) {
      if (withTags && offset === 0) { withTags = false; offset -= LIBRARY_PAGE; continue; }
      return { books, error: error.message };
    }
    const me = Array.isArray(data.me) ? data.me[0] : data.me;
    const items = (me && me.user_books) || [];
    books.push(...items.map(libraryEntry).filter((b) => b.id));
    if (items.length < LIBRARY_PAGE) break;
  }
  return { books, tags: withTags };
}

// ============================================================
// What is read a lot on Hardcover right now (books_trending)
// ============================================================
const TRENDING = `query Trending($from: date!, $to: date!) {
  books_trending(from: $from, to: $to, limit: 200, offset: 0) { ids }
}`;

// → { ids: [Hardcover ids], error? } for the last 30 days
export async function hardcoverTrending(env, fetchFn = fetch, now = Date.now()) {
  const day = (ms) => new Date(ms).toISOString().slice(0, 10);
  try {
    const data = await hardcoverQuery(env, TRENDING, { from: day(now - 30 * 864e5), to: day(now) }, fetchFn);
    const ids = data.books_trending && Array.isArray(data.books_trending.ids) ? data.books_trending.ids : [];
    return { ids: ids.map(Number).filter((n) => n > 0).slice(0, 500) };
  } catch (error) {
    return { ids: [], error: error.message };
  }
}
