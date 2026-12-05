// Search in your own books and the list of recent searches.
// Pure calculation without a page, so it can be tested; displayed in ui/book_search.js.

import { appKey } from "./app_books.js";

const RECENT_MAX = 8;
const MINE_MAX = 30;

// lower case without accents, so "Muller" also finds "Müller"
const plain = (t) => String(t || "").toLocaleLowerCase("de").normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/ß/g, "ss");

export function findMine(books, q) {
  const words = plain(q).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const seen = new Set();
  return books.filter((b) => {
    const text = plain(`${b.title} ${b.author}`);
    if (!words.every((w) => text.includes(w))) return false;
    const k = appKey(b.title, b.author);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  }).slice(0, MINE_MAX);
}

// recent searches: newest first, without duplicates (case does not matter)
export function remember(list, q) {
  const t = String(q || "").trim();
  if (t.length < 2) return list || [];
  return [t, ...(list || []).filter((x) => x.toLowerCase() !== t.toLowerCase())].slice(0, RECENT_MAX);
}
