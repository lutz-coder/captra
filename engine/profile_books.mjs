// A profile's books for the engine: prepared like in the app (public/js/stats/profile_books.js), plus books
// from the live shelf that are not in the export yet.

import { titleKey } from "../public/js/data/books.js";
import { candidateKey } from "../public/js/stats/recommend.js";

export { liveData, prepareBooks, profileSettings } from "../public/js/stats/profile_books.js";

// Books on the live shelf (Goodreads widget) that are not in the export yet. The widget knows no author: it comes
// from the page count lookup of the app (settings.live_info). Without an author they wait for the next run.
export function liveBooks(raw) {
  const books = [];
  for (const r of raw) {
    if (!r.live || !Array.isArray(r.live.items)) continue;
    const known = new Set(r.data.books.map((b) => titleKey(b.title)));
    const info = r.settings.live_info || {};
    for (const item of r.live.items) {
      const title = item.shortTitle || item.title;
      const author = (info[titleKey(item.title)] || {}).author || "";
      if (title && author && !known.has(titleKey(title)) && !known.has(titleKey(item.title))) books.push({ title, author });
    }
  }
  return books;
}

// Author for books without one, from other entries with the same title (only if unambiguous)
export function fillMissingAuthors(books, sources) {
  const byTitle = new Map();
  for (const b of sources) {
    if (!b || !b.title || !String(b.author || "").trim()) continue;
    const t = titleKey(b.title);
    if (t.length < 3) continue;
    if (!byTitle.has(t)) byTitle.set(t, new Map());
    byTitle.get(t).set(candidateKey("x", b.author).split("|")[1], b.author);
  }
  let filled = 0;
  for (const b of books) {
    if (!b || !b.title || String(b.author || "").trim()) continue;
    const found = byTitle.get(titleKey(b.title));
    if (!found || found.size !== 1) continue;
    b.author = [...found.values()][0];
    filled += 1;
  }
  return filled;
}
