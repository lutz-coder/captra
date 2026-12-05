// Wish list ("to-read"): which books are waiting, oldest first.
// Used for the AI feedback (stats/ai.js: "Als Nächstes" suggests books from here).
// Note: this is only the Goodreads wish list. E-books or audiobooks you collected
// elsewhere are not in the export.

import { TO_READ } from "../data/books.js";
import { daysBetween } from "../data/dates.js";

export function waitingList(books, today) {
  return books.filter((b) => b.shelf === TO_READ)
    .map((b) => ({ book: b, days: b.dateAdded ? daysBetween(b.dateAdded, today) : null }))
    .sort((a, b) => (b.days ?? -1) - (a.days ?? -1));
}
