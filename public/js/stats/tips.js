// Who recommended a book to you, and books recommended to a person (since 4.34). Pure calculations;
// data: settings.recommended_by, ui/tips.js, server/tips.js.
//
// settings.recommended_by = { book key (app_books.js bookAppKey): { id, name } }: id of the profile, "" for anyone
// else ("Mama", "Podcast") or the title of a book that led you there. Private: not in stats/public_settings.js, so the server never sends it to others.

import { isRead, titleKey } from "../data/books.js";
import { bookAppKey } from "./app_books.js";
import { ownCopy } from "./friends.js";

export const MAX_SOURCE = 120;
const plain = (text) => String(text || "").trim().toLowerCase();
const firstName = (name) => String(name || "").trim().split(/\s+/)[0];

// What you typed → { id, name }: a profile when the name fits exactly one (full or first name). Empty: null
export function sourceFrom(text, profiles) {
  const name = String(text || "").replace(/\s+/g, " ").trim().slice(0, MAX_SOURCE);
  if (!name) return null;
  const full = profiles.filter((p) => plain(p.name) === plain(name));
  const fits = full.length ? full : profiles.filter((p) => plain(firstName(p.name)) === plain(name));
  return fits.length === 1 ? { id: fits[0].id, name: fits[0].name } : { id: "", name };
}

// The name to show: of the profile as it is called today, "" when nobody is noted
export function sourceName(recommendedBy, book, profiles) {
  const entry = (recommendedBy || {})[bookAppKey(book)];
  if (!entry) return "";
  return (profiles.find((p) => entry.id && p.id === entry.id) || entry).name || "";
}

// The book of yours you typed in as the source (its full title, a read one first), otherwise null.
// shown: the title as the app shows it (German or English)
export function sourceBook(recommendedBy, book, books, shown = (b) => b.title) {
  const entry = (recommendedBy || {})[bookAppKey(book)];
  const key = entry && !entry.id ? titleKey(entry.name) : "";
  if (!key) return null;
  const fits = books.filter((b) => b.id !== book.id && (titleKey(b.title) === key || titleKey(shown(b)) === key));
  return fits.find(isRead) || fits[0] || null;
}

// → the new settings.recommended_by. source null: forget it
export function withSource(recommendedBy, book, source) {
  const next = { ...(recommendedBy || {}) };
  if (source) next[bookAppKey(book)] = source;
  else delete next[bookAppKey(book)];
  return next;
}

function localDay(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// Books you recommended that the person has read since: [{ tip, book }] (their copy with date and stars), newest first.
// booksOf(profile id) → { books, index } or null when they are not loaded
export function readSince(sent, booksOf) {
  const rows = [];
  for (const tip of sent) {
    const person = booksOf(tip.receiver);
    const book = person && ownCopy(tip, person.books, person.index);
    if (book && isRead(book) && book.dateRead && book.dateRead >= localDay(tip.created)) rows.push({ tip, book });
  }
  return rows.sort((a, b) => (a.book.dateRead < b.book.dateRead ? 1 : -1));
}
