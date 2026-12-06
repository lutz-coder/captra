// A profile's books, prepared exactly as the app prepares them (ui/book_data.js rebuild, ui/live.js,
// ui/forecasts.js), plus books from the live shelf that are not in the export yet.

import { READING, titleKey, withoutEdition } from "../public/js/data/books.js";
import { applyAppBooks } from "../public/js/stats/app_books.js";
import { applyReadDates } from "../public/js/stats/corrections.js";
import { apply as applyGdpr } from "../public/js/stats/gdpr.js";
import * as liveShelf from "../public/js/stats/live_shelf.js";
import { candidateKey } from "../public/js/stats/recommend.js";
import { withFirstYear } from "../public/js/stats/series.js";
import { DEFAULTS } from "../public/js/ui/state.js";

const SETTINGS_KEY = "goodreads_settings";   // as in public/js/ui/storage.js
const LIVE_KEY = "goodreads_live";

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
