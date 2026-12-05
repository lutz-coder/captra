// Search books (search, rate and add books in the app).
//
// Hardcover first (titles in every language, rating, cover); without a key or when Hardcover finds nothing,
// Open Library. No mirror database: the search is live; the app remembers only what you add
// (settings.app_books). Answer: [{ title, author, year, pages, isbn, image, rating, ratings, hcId, source }]

import { hardcoverQuery } from "./hardcover.js";

const SEARCH = `query Search($q: String!) {
  search(query: $q, query_type: "Book", per_page: 10, page: 1) { results }
}`;
const MAX = 8;
const number = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

export function fromHardcover(data) {
  let results = data && data.search && data.search.results;
  if (typeof results === "string") {
    try { results = JSON.parse(results); } catch { results = null; }
  }
  return (results && Array.isArray(results.hits) ? results.hits : []).map((h) => (h && h.document) || {})
    .filter((d) => d.title)
    .map((d) => {
      const isbns = (Array.isArray(d.isbns) ? d.isbns : []).map(String).filter((i) => i.length === 13);
      const image = d.image && typeof d.image.url === "string" && d.image.url.startsWith("https://") ? d.image.url : "";
      return {
        title: String(d.title).slice(0, 200), author: String((d.author_names || [])[0] || "").slice(0, 120),
        year: Math.round(number(d.release_year)) || null, pages: Math.round(number(d.pages)) || null,
        isbn: isbns.find((i) => i.startsWith("9783")) || isbns[0] || "", image,
        rating: Math.round(number(d.rating) * 100) / 100, ratings: Math.round(number(d.ratings_count)), hcId: Math.round(number(d.id)) || 0,
        source: "Hardcover",
      };
    })
    .sort((a, b) => b.ratings - a.ratings)   // well-known editions first (otherwise often small entries with 0 ratings)
    .slice(0, MAX);
}

export function fromOpenLibrary(data) {
  return ((data && data.docs) || []).filter((d) => d.title).slice(0, MAX).map((d) => {
    const isbns = (d.isbn || []).map(String).filter((i) => i.length === 13);
    return {
      title: String(d.title).slice(0, 200), author: String((d.author_name || [])[0] || "").slice(0, 120),
      year: d.first_publish_year || null, pages: d.number_of_pages_median || null,
      isbn: isbns.find((i) => i.startsWith("9783")) || isbns[0] || "",
      image: d.cover_i ? `https://covers.openlibrary.org/b/id/${d.cover_i}-M.jpg` : "",
      rating: 0, ratings: 0, hcId: 0, source: "Open Library",
    };
  });
}

export async function searchBooks(env, query, fetchFn = fetch) {
  const q = String(query || "").trim().slice(0, 150);
  if (q.length < 2) return { books: [] };
  let error = "";
  if (env.HARDCOVER_TOKEN) {
    try {
      const books = fromHardcover(await hardcoverQuery(env, SEARCH, { q }, fetchFn));
      if (books.length) return { books };
    } catch (e) {
      error = e.message;
    }
  }
  try {
    const url = `https://openlibrary.org/search.json?${new URLSearchParams({ q, limit: String(MAX), fields: "title,author_name,first_publish_year,isbn,cover_i,number_of_pages_median" })}`;
    const response = await fetchFn(url, { headers: { "User-Agent": "Lesestatistik (privat)" }, signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error(`Open Library antwortet mit ${response.status}`);
    return { books: fromOpenLibrary(await response.json()), ...(error ? { note: error } : {}) };
  } catch (e) {
    return { books: [], error: error || e.message };
  }
}
