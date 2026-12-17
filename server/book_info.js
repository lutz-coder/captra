// Page count and author for books not yet in the Goodreads export.
//
// The Goodreads widget only knows title and cover. So "Gerade lese ich" can estimate a pace for a freshly
// started book too, the server asks Hardcover (with the key, it also knows German titles like
// "Kafka am Strand"), then Open Library, then Google Books. If none of them knows the book, the app shows
// no page count rather than a guessed one.
// As soon as the book is in the export, the data from there counts.
// Results stay in the database for 30 days (table book_lookup), so not every opening asks again.
import { googleQueryUrl, lastName, searchTitle } from "./cover_sources.js";
import { HARDCOVER_SEARCH, hardcoverQuery, matchHardcover } from "./hardcover.js";
import { SERIES_SEARCH } from "./hardcover_series.js";
import { goodreadsSeries } from "../public/js/data/books.js";
import { sameBook } from "./blurb.js";

const TIMEOUT_MS = 6000;
const KEEP_MS = 30 * 24 * 3600 * 1000;          // remember a found page count
const KEEP_MISSING_MS = 2 * 24 * 3600 * 1000;   // remember "nothing found" only briefly, then search again
const MISSING_SINCE = Date.UTC(2026, 11, 6, 1);   // "nothing found" from before 4.1.4 (no alternative titles yet) counts no more

export function openlibraryInfoUrl(title, author) {
  const query = new URLSearchParams({
    title: searchTitle(title), author: lastName(author), limit: "10",
    fields: "title,number_of_pages_median,author_name,edition_count,first_publish_year",
  });
  return `https://openlibrary.org/search.json?${query}`;
}

// Summaries and study guides of a book carry its title but are not the book: "Kafka am Strand" by "der Querleser",
// 56 pages, 2020. Their page count and author must never stand in for the novel.
const NOT_THE_BOOK = /zusammenfassung|summary|analyse|analysis|interpretation|lektürehilfe|lernhilfe|inhaltsangabe|erläuterung|study ?guide|querleser|sparknotes|cliffs ?notes|conversation starters|workbook|trivia|quiz|study aids/i;
export function notTheBook(...parts) {
  return parts.flat().some((p) => NOT_THE_BOOK.test(String(p || "")));
}

// Titles made comparable (lower case, no punctuation)
const plain = (text) => String(text || "").toLocaleLowerCase("de").normalize("NFC").replace(/[^\p{L}\p{N}]/gu, "");

// Not simply the first result: for "Pippi Langstrumpf" the first was an edition where
// someone else was entered as the first author. Now: the title must match, and among the matching ones
// the work with the most editions counts (almost always the original by the well-known author).
// Plus the year of first publication: with it the app recognises translations (stats/recommend.js knownWork).
export function infoFromOpenlibrary(data, title = "") {
  const wanted = plain(searchTitle(title));
  const docs = ((data && data.docs) || []).filter((d) => !notTheBook(d.title, d.author_name));
  const fits = (d) => { const t = plain(d.title); return Boolean(t) && (t === wanted || t.startsWith(wanted) || wanted.startsWith(t)); };
  const matching = wanted ? docs.filter(fits) : [];
  const ranked = [...(matching.length ? matching : docs)].sort((a, b) => (b.edition_count || 0) - (a.edition_count || 0));
  const first = (d) => (d.author_name || [])[0] || "";
  const best = ranked.find((d) => d.number_of_pages_median > 0 || first(d)) || null;
  if (!best) return null;
  // Page count: from the best work, otherwise from another matching work by the same person
  const withPages = [best, ...ranked.filter((d) => first(d) === first(best))].find((d) => d.number_of_pages_median > 0);
  if (!withPages) return null;
  return { pages: withPages.number_of_pages_median, author: first(best), year: best.first_publish_year || null };
}

export function infoFromGoogle(data, title = "") {
  const wanted = plain(searchTitle(title));
  const items = ((data && data.items) || []).map((i) => i.volumeInfo || {})
    .filter((v) => v.pageCount > 0 && !notTheBook(v.title, v.subtitle, v.authors, v.categories));
  const best = items.find((v) => wanted && plain(v.title) === wanted) || items.find((v) => wanted && plain(v.title).startsWith(wanted)) || items[0];
  return best ? { pages: best.pageCount, author: (best.authors || [])[0] || "", year: null } : null;
}

// Hardcover: all hits that are this book (same title, or the German title among the alternative titles), each with
// page count, readers and author. "Kafka am Strand" had a German entry with 56 pages; the English one with
// hundreds of readers knows better. So the caller takes the hit with the most readers over all titles.
async function fromHardcover(env, title, author, fetchFn) {
  if (!env || !env.HARDCOVER_TOKEN) return [];
  try {
    const wanted = searchTitle(title);
    const data = await hardcoverQuery(env, HARDCOVER_SEARCH, { q: `${wanted} ${author}`.slice(0, 200) }, fetchFn);
    return sameBookHits(data, wanted, author).map((d) => ({
      pages: Math.round(Number(d.pages) || 0),
      readers: Math.max(Math.round(Number(d.users_count) || 0), Math.round(Number(d.ratings_count) || 0)),
      author: (d.author_names || [])[0] || "",
      title: d.title || "",
      year: Math.round(Number(d.release_year) || 0) || null,
    })).filter((h) => h.pages > 0);
  } catch {
    return [];
  }
}

function hitDocs(data) {
  let results = data && data.search && data.search.results;
  if (typeof results === "string") {
    try { results = JSON.parse(results); } catch { results = null; }
  }
  return (results && Array.isArray(results.hits) ? results.hits : []).map((h) => (h && h.document) || {});
}

// Which hits are this book: the title matches, or (Hardcover lists most books under their English title,
// "Kafka on the Shore") the German one is among the alternative titles. If neither: the only hit by this author
// (the search looked for title and author together). → Hardcover documents
export function sameBookHits(data, title, author) {
  const docs = hitDocs(data).filter((d) => !notTheBook(d.title, d.author_names));
  const named = docs.filter((d) => sameBook(d.title, d.author_names || [], title, author)
    || (Array.isArray(d.alternative_titles) ? d.alternative_titles : []).some((t) => sameBook(t, d.author_names || [], title, author)));
  if (named.length) return named;
  const byAuthor = author ? docs.filter((d) => sameBook(d.title, d.author_names || [], d.title, author)) : [];
  return byAuthor.length === 1 ? byAuthor : [];
}

const seriesName = (name) => plain(String(name || "").replace(/\s(?:&|and|und)\s/gi, " "));

// The author of a series by its name (Hardcover series search): only when every series of exactly that name
// has the same author, otherwise "" (no guess)
export async function seriesAuthor(env, name, fetchFn = fetch) {
  if (!env || !env.HARDCOVER_TOKEN || !seriesName(name)) return "";
  try {
    const data = await hardcoverQuery(env, SERIES_SEARCH, { q: name.slice(0, 200) }, fetchFn);
    const authors = new Set(hitDocs(data).filter((d) => seriesName(d.name) === seriesName(name))
      .map((d) => String(d.author_name || (d.author && d.author.name) || "").trim()));
    return authors.size === 1 ? [...authors][0] : "";
  } catch {
    return "";
  }
}

// Without an author a title alone can name another book: "Himmel und Hölle" is also a story collection by Alice
// Munro. Hits under the same title by different people with about as many readers: unclear.
function unclearAuthor(hits) {
  const named = hits.filter((h) => h.author);
  const first = named[0];
  const rival = first && named.find((h) => lastName(h.author).toLowerCase() !== lastName(first.author).toLowerCase());
  return Boolean(rival && rival.readers * 2 > first.readers);
}

// titles: other titles of the same work (original, English) from the table works; they are asked first.
// Over all of them the Hardcover hit with the most readers counts.
// Without an author, a Goodreads title that names its series takes the series' author; if the series does not
// tell it, nothing is guessed.
export async function findInfo(title, author, fetchFn = fetch, env = {}, titles = []) {
  const series = author ? null : goodreadsSeries(title);
  if (series) {
    author = await seriesAuthor(env, series.name, fetchFn);
    if (!author) return null;
  }
  const hits = [];
  for (const other of [...titles, title]) hits.push(...await fromHardcover(env, other, author, fetchFn));
  hits.sort((a, b) => b.readers - a.readers);
  if (!author && unclearAuthor(hits)) return null;
  // Pages of the edition in the language you read: an entry under exactly your title ("Kafka am Strand", 606 pages)
  // beats the English one with the most readers (467), unless it is far shorter (an excerpt or a part).
  const wanted = plain(searchTitle(title));
  const own = hits.find((h) => plain(h.title) === wanted);
  const best = own && hits[0] && own.pages >= hits[0].pages * 0.6 ? { ...hits[0], pages: own.pages, author: hits[0].author || own.author } : hits[0];
  // German entries on Hardcover often have no author ("Kafka am Strand", 606 pages): then the author comes from
  // another hit for the book, otherwise from Open Library or Google, the pages stay those of the best hit.
  const known = author || (best && (best.author || (hits.find((h) => h.author) || {}).author)) || "";
  if (best && known) return { pages: best.pages, author: known, year: best.year };
  const other = await fromOthers(title, author, fetchFn);
  if (best) return { pages: best.pages, author: (other && other.author) || "", year: best.year || (other && other.year) || null };
  return other;
}

async function fromOthers(title, author, fetchFn) {
  const sources = [
    [openlibraryInfoUrl(title, author), infoFromOpenlibrary],
    [googleQueryUrl("", title, author), infoFromGoogle],
  ];
  for (const [url, read] of sources) {
    try {
      const response = await fetchFn(url, {
        headers: { "User-Agent": "captra (private reading app)" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) continue;
      const found = read(await response.json(), title);
      if (found) return found;
    } catch (error) {
      continue;
    }
  }
  return null;
}

// With memory: look in the database first, otherwise search and remember (also "nothing found"),
// in the table book_lookup (with year). The older table bookinfo had stored some wrong
// authors and is no longer used.
export async function cachedInfo(db, title, author, now = Date.now(), fetchFn = fetch, env = {}) {
  // "v9": results from before 4.24 count no more (before: the English edition's pages for German titles, a Hardcover
  // hit without author, a summary by "der Querleser" for Kafka am Strand; then an author guessed from the title alone)
  const key = `v9|${searchTitle(title).toLowerCase()}|${lastName(author).toLowerCase()}`;
  const row = await db.prepare("SELECT pages, author, year, checked FROM book_lookup WHERE key = ?").bind(key).first();
  if (row && now - row.checked < (row.pages ? KEEP_MS : KEEP_MISSING_MS) && (row.pages || row.checked >= MISSING_SINCE)) {
    return row.pages ? { pages: row.pages, author: row.author, year: row.year || null } : null;
  }
  const found = await findInfo(title, author, fetchFn, env, await workTitles(db, title, author));
  await db.prepare("INSERT OR REPLACE INTO book_lookup (key, pages, author, year, checked) VALUES (?, ?, ?, ?, ?)")
    .bind(key, found ? found.pages : 0, found ? found.author : "", found && found.year ? found.year : 0, now).run();
  return found;
}

// The same book under its other titles (original, English), from the briefs of the engine (table works).
// Lookups ask with the original or English title first: German titles often find nothing or the wrong book.
export async function workTitles(db, title, author) {
  const wanted = searchTitle(title).toLowerCase();
  let rows = [];
  try {
    ({ results: rows = [] } = await db.prepare("SELECT original, title_en, title_de, author FROM works WHERE lower(title_de) = ?1 "
      + "OR lower(title_en) = ?1 OR lower(original) = ?1 LIMIT 10").bind(wanted).all());
  } catch {
    return [];   // no table works yet
  }
  const name = lastName(author).toLowerCase();
  const row = rows.find((r) => !name || String(r.author || "").toLowerCase().includes(name));
  if (!row) return [];
  return [...new Set([row.original, row.title_en].filter((t) => t && t.toLowerCase() !== wanted))];
}
