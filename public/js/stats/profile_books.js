// A profile's books, prepared exactly as the app prepares them (ui/book_data.js rebuild, ui/live.js,
// ui/forecasts.js). Used by the engine (engine/profile_books.mjs) and in the browser for the other profiles
// (ui/friends.js: "Freund:innen" on the overview, "Du und …", who read a book).
//   entries: synced entries { key: { v } } as the server stores them (in the browser: from localStorage)

import { READING, withoutEdition } from "../data/books.js";
import { oneEditionPerWork } from "../data/editions.js";
import { applyAppBooks } from "./app_books.js";
import { applyReadDates, applyStartDates } from "./corrections.js";
import { apply as applyGdpr } from "./gdpr.js";
import * as liveShelf from "./live_shelf.js";
import { applyUpdates } from "./goodreads_updates.js";
import { withEdits, withoutHidden } from "./own_books.js";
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
  } catch { /* broken: defaults */ }
  return settings;
}

export function liveData(entries, profile) {
  try {
    const data = JSON.parse((entries[`p:${profile}:${LIVE_KEY}`] || {}).v || "null");
    return data && Array.isArray(data.items) ? data : null;
  } catch { return null; }
}

// The "read" shelf from the widget source (server/widget_books.js), newest first, as liveShelf.finished() wants it:
// → { read: [...], seen: { reviewId: day or "" } }
export function widgetRead(widget) {
  const items = Object.values(widget || {}).filter((x) => x && x.kind === "finished" && !x.gone)
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  return {
    read: items.map((x) => ({ reviewId: x.reviewId, title: x.fullTitle || x.title, shortTitle: x.title, author: x.author || "",
      rating: x.rating ?? null, review: x.review || "", cover: x.cover || "" })),
    seen: Object.fromEntries(items.map((x) => [x.reviewId, x.date || ""])),
  };
}

// The shelf "currently-reading" from the widget source (server/widget_books.js), newest first:
// [{ reviewId, title, shortTitle, cover }]
const startedItems = (widget) => Object.values(widget || {}).filter((x) => x && x.kind === "started" && !x.gone)
  .sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
export const widgetReading = (widget) => startedItems(widget)
  .map((x) => ({ reviewId: x.reviewId, title: x.fullTitle || x.title, shortTitle: x.title, author: x.author || "", cover: x.cover || "" }));

// Two looks at the same Goodreads shelf: the stored live shelf (only that person's own devices refresh it, when they
// open captra) and the widget source on the server (every device refreshes it). The newer look wins. A look is cut off
// after its newest books, so what only the older one has below a full list stays.
const WIDGET_FULL = 10;   // books per shelf a friend's device asks for (ui/friends.js WIDGET_BOOKS)
function newerLook(live, liveAt, shared, sharedAt) {
  if (!live || !live.length) return shared;
  if (!shared.length && !(sharedAt > liveAt)) return live;
  if (!(sharedAt > liveAt)) return live;
  const ids = new Set(shared.map((x) => String(x.reviewId)));
  return shared.length < WIDGET_FULL ? shared : [...shared, ...live.filter((x) => !ids.has(String(x.reviewId)))];
}

// widget: the books the widgets showed (server/widget_books.js readWidget, one profile), a source like live
// checked: when each of these shelves was last looked at { started: ms, finished: ms } (readChecks)
// updates: the profile's stored Goodreads updates (server/goodreads_updates.js), taken over like on their own device
//          (settings is changed here: pass a copy)
// → { books, current }
export function prepareBooks({ exportBooks, gdpr, settings, live, widget = null, checked = {}, updates = null, today }) {
  let books = oneEditionPerWork(applyGdpr(exportBooks, gdpr));   // two editions of one book = one book (data/editions.js)
  const shared = widgetRead(widget);
  const liveAt = (live && live.fetched) || 0;
  const readItems = newerLook(live && live.read, liveAt, shared.read, checked.finished || 0);
  const readingItems = newerLook(live && live.items, liveAt, widgetReading(widget), checked.started || 0);
  if (updates && updates.length) applyUpdates(settings, updates, readItems);
  // start dates: yours from the book page, otherwise the ones the app has seen itself (ui/live.js applyStarts)
  books = applyStartDates(books, settings.start_dates, settings.started_seen);
  books = applyReadDates(books, settings.read_dates);
  // finished on Goodreads but not in the export yet (ui/live.js applyFinished)
  // The widget source and the own device's live shelf say the same; the device's own first-seen days win.
  const seen = { ...shared.seen, ...(settings.live_read_seen || {}) };
  // books the Goodreads updates call finished, before the widget "read" shows them (ui/live.js applyFinished)
  const read = liveShelf.withFeedFinished(readItems, liveShelf.withLeft(settings.gr_finished, settings.reading_left), seen, readingItems);
  // also without an export (a profile with only the Goodreads link, since 4.14: those books have no date)
  if (settings.goodreads_id && read.length) {
    books = liveShelf.finished(books, read, seen, today, settings.live_info).books;
  }
  // "did-not-finish", "to-read", "favorites" (ui/live.js refreshShelves)
  if (settings.goodreads_id && live && live.shelves) books = liveShelf.withLiveShelves(books, live.shelves);
  books = applyAppBooks(books, settings.app_books);   // entries made in the app win over Goodreads (as in ui/book_data.js)
  books = liveShelf.withKnownAuthors(books, settings.live_info);
  const all = books;
  // deleted books and your corrections last, as in ui/book_data.js
  const yours = (list) => withEdits(withoutHidden(list, settings.hidden_books, all).map(withFirstYear), settings.book_edits, all);
  books = yours(books).map(withoutEdition);
  // what you are reading now (ui/forecasts.js currentBooks)
  let current = books.filter((b) => b.shelf === READING);
  if (settings.goodreads_id && (live || checked.started)) {
    const started = Object.fromEntries(startedItems(widget).filter((x) => x.date).map((x) => [x.reviewId, x.date]));
    const merged = liveShelf.merge(books, readingItems, { ...started, ...(settings.live_seen || {}) }, today, settings.live_info);
    current = yours(applyStartDates(merged.reading, settings.start_dates));
  }
  return { books, current };
}
