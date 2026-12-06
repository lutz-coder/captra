// A profile's books, prepared exactly as the app prepares them (ui/book_data.js rebuild, ui/live.js,
// ui/forecasts.js). Used by the engine (engine/profile_books.mjs) and in the browser for the other profiles
// (ui/friends.js: "Freund:innen" on the overview, "Du und …", who read a book).
//   entries: synced entries { key: { v } } as the server stores them (in the browser: from localStorage)

import { READING, titleKey, withoutEdition } from "../data/books.js";
import { applyAppBooks } from "./app_books.js";
import { applyReadDates } from "./corrections.js";
import { apply as applyGdpr } from "./gdpr.js";
import * as liveShelf from "./live_shelf.js";
import { withFirstYear } from "./series.js";
import { DEFAULTS } from "../ui/state.js";

export const SETTINGS_KEY = "goodreads_settings";   // as in public/js/ui/storage.js
export const LIVE_KEY = "goodreads_live";

export function profileSettings(entries, profile) {
  const settings = structuredClone(DEFAULTS);
  const raw = entries[`p:${profile}:${SETTINGS_KEY}`];
  try {
    const data = JSON.parse((raw && raw.v) || "{}");
    if (data && typeof data === "object") for (const [key, value] of Object.entries(data)) if (key in DEFAULTS) settings[key] = value;
  } catch { /* kaputt: Grundeinstellungen */ }
  return settings;
}

export function liveData(entries, profile) {
  try {
    const data = JSON.parse((entries[`p:${profile}:${LIVE_KEY}`] || {}).v || "null");
    return data && Array.isArray(data.items) ? data : null;
  } catch { return null; }
}

// → { books, current }
export function prepareBooks({ exportBooks, gdpr, settings, live, today }) {
  let books = applyGdpr(exportBooks, gdpr);
  // start dates the app has seen itself (ui/live.js applyStarts)
  const seen = settings.started_seen || {};
  if (Object.keys(seen).length) {
    books = books.map((b) => {
      if (b.dateStarted) return b;
      const start = seen[titleKey(b.title)];
      if (!start) return b;
      if (b.shelf === READING || (b.dateRead && start <= b.dateRead)) return { ...b, dateStarted: start };
      return b;
    });
  }
  books = applyReadDates(books, settings.read_dates);
  // finished on Goodreads but not in the export yet (ui/live.js applyFinished)
  if (books.length && settings.goodreads_id && live && (live.read || []).length) {
    books = liveShelf.finished(books, live.read, { ...(settings.live_read_seen || {}) }, today, settings.live_info).books;
  }
  books = applyAppBooks(books, settings.app_books);   // entries made in the app win over Goodreads (as in ui/book_data.js)
  books = books.map(withFirstYear).map(withoutEdition);
  // what you are reading now (ui/forecasts.js currentBooks)
  let current = books.filter((b) => b.shelf === READING);
  if (settings.goodreads_id && live) {
    const merged = liveShelf.merge(books, live.items, { ...(settings.live_seen || {}) }, today, settings.live_info);
    current = merged.reading.map(withFirstYear);
  }
  return { books, current };
}
