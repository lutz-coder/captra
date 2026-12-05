// Authors and ratings (page "Autor:innen").

import { isRead, shortTitle } from "../data/books.js";
import { MONTHS, monthOf, yearOf } from "../data/dates.js";
import { mean, round } from "./common.js";

// Your most read authors. by: "books" (count), "pages" (pages) or
// "rating" (average rating, only with at least 2 rated books).
export function topAuthors(books, by = "books", limit = 10) {
  const groups = new Map();
  for (const b of books) {
    if (isRead(b) && b.author) {
      if (!groups.has(b.author)) groups.set(b.author, []);
      groups.get(b.author).push(b);
    }
  }
  let rows = [...groups.entries()].map(([author, items]) => {
    const ratings = items.map((b) => b.rating).filter(Boolean);
    return {
      author,
      books: items.length,
      pages: items.reduce((n, b) => n + (b.pages || 0), 0),
      rating: ratings.length ? round(mean(ratings), 2) : null,
      rated: ratings.length,
      // the books themselves (for the covers in the list), most recently read first
      items: [...items].sort((a, b) => String(b.dateRead || "").localeCompare(String(a.dateRead || ""))),
    };
  });
  if (by === "rating") rows = rows.filter((r) => r.rated >= 2);
  rows.sort((a, b) => (b[by] - a[by]) || (b.books - a.books) || a.author.localeCompare(b.author, "de"));
  return rows.slice(0, limit);
}

export function authorFacts(books) {
  const counts = new Map();
  for (const b of books) if (isRead(b) && b.author) counts.set(b.author, (counts.get(b.author) || 0) + 1);
  const authors = counts.size;
  const single = [...counts.values()].filter((n) => n === 1).length;
  return { authors, oneBookShare: authors ? Math.round((100 * single) / authors) : 0 };
}

const stars = (rating) => Math.floor(rating + 0.5);   // Zwischenwerte gerundet, 3.5 → 4

// Number of read books with 1, 2, 3, 4 and 5 stars
export function ratingDistribution(books) {
  const counts = [0, 0, 0, 0, 0];
  for (const b of books) if (isRead(b) && b.rating) counts[stars(b.rating) - 1]++;
  return counts;
}

// The titles for each star level
export function ratingTitles(books) {
  const groups = [[], [], [], [], []];
  const rated = books.filter((b) => isRead(b) && b.rating).sort((a, b) => b.rating - a.rating);
  for (const b of rated) groups[stars(b.rating) - 1].push(shortTitle(b));
  return groups;
}

// "Strictness meter": your average rating per month (only months with ratings): [[month, average, count]]
export function ratingOverTime(books) {
  const groups = new Map();
  for (const b of books) {
    if (isRead(b) && b.dateRead && b.rating) {
      const key = b.dateRead.slice(0, 7);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(b.rating);
    }
  }
  return [...groups.keys()].sort().map((key) => {
    const ratings = groups.get(key);
    const date = key + "-01";
    return [`${MONTHS[monthOf(date) - 1]} ${String(yearOf(date)).slice(2)}`, round(mean(ratings), 2), ratings.length];
  });
}
