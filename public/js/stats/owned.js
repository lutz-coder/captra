// "Besitze ich" (since 4.34): which books on "Will ich lesen" are already at home. settings.owned = { book key: "yes" | "no" },
// by key and not by id, because a book keeps it when it comes back from Goodreads with another id.
// Only for books you want to read: a read one may have been borrowed.

import { TO_READ } from "../data/books.js";
import { bookAppKey } from "./app_books.js";

export const OWNED = { no: "Hab ich nicht", yes: "Hab ich" };

export const ownedOf = (book, owned) => { const value = (owned || {})[bookAppKey(book)]; return value in OWNED ? value : ""; };

// The same answer again takes it back → the new settings.owned
export function withOwned(owned, book, value) {
  const next = { ...(owned || {}) };
  if (next[bookAppKey(book)] === value) delete next[bookAppKey(book)];
  else next[bookAppKey(book)] = value;
  return next;
}

// The books to sort, the ones added last first
export const wantedBooks = (books) => books.filter((b) => b.shelf === TO_READ).sort((a, b) => (b.dateAdded || "").localeCompare(a.dateAdded || ""));
