// Page count and author for books not yet in the Goodreads export.
//
// The Goodreads widget only knows title and cover. So "Gerade lese ich" can estimate a pace for a freshly
// started book too, the server asks Hardcover (with the key, it also knows German titles like
// "Kafka am Strand"), then Open Library, then Google Books. If none of them knows the book, the app shows
// no page count rather than a guessed one.
// As soon as the book is in the export, the data from there counts.
// Results stay in the database for 30 days (table book_lookup), so not every opening asks again.
import { googleQueryUrl, lastName, searchTitle } from "./cover_sources.js";
import { searchHardcover } from "./hardcover.js";

const TIMEOUT_MS = 6000;
const KEEP_MS = 30 * 24 * 3600 * 1000;          // remember a found page count
const KEEP_MISSING_MS = 2 * 24 * 3600 * 1000;   // remember "nothing found" only briefly, then search again

export function openlibraryInfoUrl(title, author) {
  const query = new URLSearchParams({
    title: searchTitle(title), author: lastName(author), limit: "10",
    fields: "title,number_of_pages_median,author_name,edition_count,first_publish_year",
  });
  return `https://openlibrary.org/search.json?${query}`;
}

// Titles made comparable (lower case, no punctuation)
const plain = (text) => String(text || "").toLocaleLowerCase("de").normalize("NFC").replace(/[^\p{L}\p{N}]/gu, "");

// Not simply the first result: for "Pippi Langstrumpf" the first was an edition where
// someone else was entered as the first author. Now: the title must match, and among the matching ones
// the work with the most editions counts (almost always the original by the well-known author).
// Plus the year of first publication: with it the app recognises translations (stats/recommend.js knownWork).
export function infoFromOpenlibrary(data, title = "") {
  const wanted = plain(searchTitle(title));
  const docs = (data && data.docs) || [];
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
  const items = ((data && data.items) || []).map((i) => i.volumeInfo || {}).filter((v) => v.pageCount > 0);
  const best = items.find((v) => wanted && plain(v.title).startsWith(wanted)) || items[0];
  return best ? { pages: best.pageCount, author: (best.authors || [])[0] || "", year: null } : null;
}

// Hardcover: the matching book with the most ratings (also without author), its page count
async function fromHardcover(env, title, author, fetchFn) {
  if (!env || !env.HARDCOVER_TOKEN) return null;
  try {
    const found = await searchHardcover(env, searchTitle(title), author, fetchFn);
    return found && found.pages > 0 ? { pages: found.pages, author: "", year: found.year || null } : null;
  } catch {
    return null;
  }
}

export async function findInfo(title, author, fetchFn = fetch, env = {}) {
  const hardcover = await fromHardcover(env, title, author, fetchFn);
  if (hardcover) return hardcover;
  const sources = [
    [openlibraryInfoUrl(title, author), infoFromOpenlibrary],
    [googleQueryUrl("", title, author), infoFromGoogle],
  ];
  for (const [url, read] of sources) {
    try {
      const response = await fetchFn(url, {
        headers: { "User-Agent": "Captra (private reading app)" },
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
  const key = `${searchTitle(title).toLowerCase()}|${lastName(author).toLowerCase()}`;
  const row = await db.prepare("SELECT pages, author, year, checked FROM book_lookup WHERE key = ?").bind(key).first();
  if (row && now - row.checked < (row.pages ? KEEP_MS : KEEP_MISSING_MS)) {
    return row.pages ? { pages: row.pages, author: row.author, year: row.year || null } : null;
  }
  const found = await findInfo(title, author, fetchFn, env);
  await db.prepare("INSERT OR REPLACE INTO book_lookup (key, pages, author, year, checked) VALUES (?, ?, ?, ?, ?)")
    .bind(key, found ? found.pages : 0, found ? found.author : "", found && found.year ? found.year : 0, now).run();
  return found;
}
