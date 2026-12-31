// Match your Hardcover library to your books.
//
// If you imported your Goodreads list on Hardcover once, Hardcover already knows for every book
// which entry is meant. The app fetches this list (server/hardcover.js hardcoverLibrary) and matches it to
// your books: first by the ISBN of your edition, then by the title of the edition (often German),
// then by the title on Hardcover and the original title, each with the author's last name.
// For books matched this way the app no longer searches Hardcover by title (no more mix-ups).

import { candidateKey } from "./recommend.js";

// books: your books, library: [{ id, title, edition, isbn, author, rating, ratings, … }]
// originalOf: book → original title or "" (stats/series.js). Returns: { candidateKey: entry }
export function matchLibrary(books, library, originalOf = () => "") {
  const byIsbn = new Map();
  const byKey = new Map();
  for (const entry of library) {
    if (entry.isbn) byIsbn.set(String(entry.isbn), entry);
    for (const title of [entry.edition, entry.title]) if (title && entry.author) byKey.set(candidateKey(title, entry.author), entry);
  }
  const result = {};
  for (const book of books) {
    if (!book.title || !book.author) continue;
    const key = candidateKey(book.title, book.author);
    const original = originalOf(book);
    const hit = (book.isbn && byIsbn.get(String(book.isbn))) || byKey.get(key)
      || (original ? byKey.get(candidateKey(original, book.author)) : null);
    if (hit) result[key] = hit;
  }
  return result;
}
