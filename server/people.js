// "Leute wie du": books other readers put into their reading lists together with your
// favourite books.
//
// Source: the public lists on Open Library (openlibrary.org/people/…/lists). Someone who puts e.g.
// "Normal People" into a small list of their own usually adds similar books.
// Only list contents are used (which books stand together), no names or ratings.
//
// Steps for each favourite book (at most FAVOURITES_PER_CALL per call):
//   1. find the work on Open Library (/works/OL…W)
//   2. the lists it is in (/works/OL…W/lists.json). Only smaller lists (MIN_SEEDS to
//      MAX_SEEDS books): huge collection lists ("all books I own") say nothing.
//   3. the content of at most LISTS_PER_BOOK lists (…/seeds.json)
// Then count which books appear in several lists, and look up the best with ONE search at Open
// Library (author, year, pages, ISBN). They go into the pool (table rec_pool),
// source "Leute wie du: <favourite book>". The app then fetches the book DNA as always.
//
// The lists on Open Library are almost all English. So the search uses the original title,
// which the app sends along (the engine knows it anyway, table book_facts); no AI requests for it.
// The found books keep their Open Library title; the German title comes with the book brief (server/briefs.js).
//
// Cloudflare allows at most 50 subrequests per call, hence the budget (REQUESTS).

import { normalTitle, sameBook } from "./blurb.js";
import { lastName } from "./cover_sources.js";
import { bookKey } from "./places.js";
import { cleanTitle } from "./pool.js";

const OL = "https://openlibrary.org";
const TIMEOUT_MS = 8000;
const REQUESTS = 36;
export const FAVOURITES_PER_CALL = 4;
const LISTS_PER_BOOK = 4;
const MIN_SEEDS = 3;
const MAX_SEEDS = 150;
const MAX_NEW = 15;
const FIELDS = "key,title,author_name,first_publish_year,number_of_pages_median,isbn,language,edition_count";

async function getJson(url, fetchFn, budget) {
  if (budget.left <= 0) return null;
  budget.left--;
  try {
    const response = await fetchFn(url, { headers: { "User-Agent": "Lesestatistik/3.5 (privat)" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

// 1. The work for a favourite book: "/works/OL123W" or ""
export function workKeyFrom(data, title, author) {
  const docs = (data && data.docs) || [];
  const last = normalTitle(lastName(author));
  const doc = docs.find((d) => sameBook(d.title, d.author_name, title, author))
    || docs.find((d) => last && (d.author_name || []).some((a) => normalTitle(a).split(" ").includes(last)));
  return doc && typeof doc.key === "string" && doc.key.startsWith("/works/") ? doc.key : "";
}

// 2. Usable lists: not too small, not too big. Returns the addresses ("/people/x/lists/OL1L").
export function usableLists(data, max = LISTS_PER_BOOK) {
  const entries = (data && data.entries) || [];
  return entries.filter((l) => l && typeof l.url === "string" && l.seed_count >= MIN_SEEDS && l.seed_count <= MAX_SEEDS)
    .sort((a, b) => a.seed_count - b.seed_count)   // small, personal lists first
    .slice(0, max).map((l) => ({ url: l.url, size: l.seed_count }));
}

// 3. The works in a list ("/works/OL…W"). The app leaves out single editions (/books/…):
// they could only be matched to a work with many extra requests.
export function worksInList(data) {
  return ((data && data.entries) || []).map((e) => (e && typeof e.url === "string" ? e.url : ""))
    .filter((url) => /^\/works\/OL\d+W$/.test(url));
}

// Count: how often does a book stand in a list together with one of your favourite books?
// Small lists count more (1 / log2(size + 1)). skip: works that do not count (your favourites).
export function countTogether(lists, skip = new Set()) {
  const counts = new Map();
  for (const { works, size, favourite } of lists) {
    const weight = 1 / Math.log2(size + 1);
    for (const work of new Set(works)) {
      if (skip.has(work)) continue;
      const entry = counts.get(work) || { work, score: 0, lists: 0, with: new Map() };
      entry.score += weight;
      entry.lists += 1;
      entry.with.set(favourite, (entry.with.get(favourite) || 0) + 1);
      counts.set(work, entry);
    }
  }
  return [...counts.values()].map((e) => ({ work: e.work, score: e.score, lists: e.lists,
    with: [...e.with.entries()].sort((a, b) => b[1] - a[1])[0][0] }))
    .sort((a, b) => b.score - a.score || b.lists - a.lists);
}

// Answer of the combined search (key:(/works/A OR /works/B)) → books as in the pool
export function booksFromSearch(data, picked) {
  const byWork = new Map(picked.map((p) => [p.work, p]));
  const result = [];
  for (const doc of (data && data.docs) || []) {
    const p = byWork.get(doc.key);
    if (!p || !doc.title || !(doc.author_name || []).length) continue;
    const isbns = (doc.isbn || []).filter((i) => i.length === 13);
    const title = cleanTitle(doc.title);
    const author = doc.author_name[0];
    result.push({
      key: bookKey(title, author), title, author, year: doc.first_publish_year || 0, pages: doc.number_of_pages_median || 0,
      isbn: isbns.find((i) => i.startsWith("9783")) || isbns.find((i) => /^978[01]/.test(i)) || isbns[0] || "",
      langs: (doc.language || []).filter((l) => ["ger", "eng"].includes(l)).join(","),
      lists: p.lists, with: p.with, score: p.score,
    });
  }
  return result.sort((a, b) => b.score - a.score);
}

// Search titles for a favourite book: the original title first, then the German one
export function searchTitles(fav) {
  const str = (v) => (typeof v === "string" ? v.trim().slice(0, 200) : "");
  return [...new Set([str(fav.original), str(fav.title)].filter(Boolean))];
}

// favourites: [{ title, author, original? }] (the app picks them from your favourite books, different ones every time)
// exclude: ["title – author", …] simplified: what you already know
export async function peopleLikeYou(env, { favourites = [], exclude = [] }, { now = Date.now(), fetchFn = fetch } = {}) {
  const budget = { left: REQUESTS };
  const lists = [];
  const favouriteWorks = new Set();
  const used = [];
  const favs = favourites.slice(0, FAVOURITES_PER_CALL).map((f) => ({ ...f, searchAuthor: f.author, tries: searchTitles(f) }));
  for (const fav of favs) {
    let work = "";
    for (const title of fav.tries.slice(0, 2)) {   // original, then German
      const found = await getJson(`${OL}/search.json?${new URLSearchParams({ title, author: fav.searchAuthor, limit: "5", fields: "key,title,author_name" })}`, fetchFn, budget);
      work = workKeyFrom(found, title, fav.searchAuthor);
      if (work) break;
    }
    if (!work) continue;
    favouriteWorks.add(work);
    const listData = await getJson(`${OL}${work}/lists.json?limit=50`, fetchFn, budget);
    const usable = usableLists(listData);
    if (usable.length) used.push(fav.title);
    for (const list of usable) {
      const seeds = await getJson(`${OL}${list.url}/seeds.json`, fetchFn, budget);
      const works = worksInList(seeds);
      if (works.length) lists.push({ works, size: works.length, favourite: fav.title });
    }
    if (budget.left < 4) break;
  }
  const counted = countTogether(lists, favouriteWorks);
  // in at least two lists, otherwise (if there are too few) also once
  const strong = counted.filter((c) => c.lists >= 2);
  const picked = (strong.length >= 5 ? strong : counted).slice(0, 40);
  let books = [];
  if (picked.length && budget.left > 0) {
    const q = `key:(${picked.map((p) => p.work).join(" OR ")})`;
    const data = await getJson(`${OL}/search.json?${new URLSearchParams({ q, limit: String(picked.length), fields: FIELDS })}`, fetchFn, budget);
    books = booksFromSearch(data, picked);
  }
  const known = new Set(exclude.map((e) => normalTitle(e)));
  const isKnown = (b) => known.has(normalTitle(`${b.title} – ${b.author}`)) || known.has(normalTitle(b.title));
  // drop what you already know (the app checks more closely afterwards, translations too)
  books = books.filter((b) => !isKnown(b)).slice(0, MAX_NEW);
  if (books.length) {
    await env.DB.batch(books.map((b) => env.DB.prepare(
      "INSERT OR IGNORE INTO rec_pool (key, title, author, year, pages, isbn, langs, source, added) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).bind(b.key, b.title, b.author, b.year, b.pages, b.isbn, b.langs, `Leute wie du: ${b.with}`.slice(0, 200), now)));
  }
  return {
    books: books.map((b) => ({ key: b.key, title: b.title, author: b.author, year: b.year || null, pages: b.pages || null, isbn: b.isbn,
      langs: b.langs, source: `Leute wie du: ${b.with}`.slice(0, 200), added: now, lists: b.lists })),
    favourites: used, lists: lists.length, requests: REQUESTS - budget.left,
    searched: favs.map((f) => f.tries[0]),
  };
}
