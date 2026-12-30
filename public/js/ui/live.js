// "Gerade lese ich" live from Goodreads and covers from Goodreads, via the official grid widget.
//
// goodreads_widget.js loads the widget in the browser, stats/live_shelf.js reads it.
// This file only loads, stores and displays:
//   - when the app opens and when you come back to it, at most every 30 minutes
//   - the result stays stored in the browser, so it is there without internet too
//   - if something goes wrong (no internet, Goodreads changed its page), the last state simply stays
//   - once a day the app also fetches the shelves "read" and "to-read", only for the covers
//
// The app also remembers when a book first appeared on "currently-reading"
// (settings.started_seen). That is a real start date for the forecast, also for
// books you started after your data copy.

import { READING, titleKey } from "../data/books.js";
import { addDays, today } from "../data/dates.js";
import { applyStartDates } from "../stats/corrections.js";
import { withEdits, withoutHidden } from "../stats/own_books.js";
import * as liveShelf from "../stats/live_shelf.js";
import { reportShelf } from "./friends.js";
import { loadShelf } from "./goodreads_widget.js";
import * as log from "./log.js";
import { COVERS_KEY, LIVE_KEY, currentProfile, loadJson, remove, saveJson } from "./storage.js";
import { saveSettings, settings, state } from "./state.js";

const READ_BOOKS = 30;          // check this many most recently read books for whether they are in the export already
const READ_BOOKS_NO_EXPORT = 100;   // without an export the read shelf is the book list (the custom widget's maximum)
const SHELF_HOURS = 24;         // the shelves below at most once a day
const SHELVES = { dnf: "did-not-finish", toRead: "to-read", favorites: "favorites" };
const SHELF_BOOKS = 100;        // newest books per shelf (custom widget maximum)
const MIN_MINUTES = 30;         // do not ask Goodreads more often
const COVER_HOURS = 24;         // cover shelves at most once a day
const COVER_SHELVES = ["read", "to-read"];
const COVER_BOOKS = 200;        // this many books per shelf (newest first)
const INFO_PER_REFRESH = 5;     // look up at most this many books per fetch
const RETRY_DAYS = 2;           // nothing found? Ask again after this many days
const KEEP_STARTS_DAYS = 3 * 365;   // how long seen start dates are kept
const INFO_VERSION = 9;         // 9: no author guessed from the title alone (series must fit); 3: Hardcover first, with author; 4: German titles listed under the English one; 5: the hit with the most readers; 6: no summaries; 7: author from other sources; 8: pages of your language's edition

const covers = { profile: null, map: {} };   // in memory, so not every cover reads localStorage
let busy = false;                            // do not fetch twice at the same time

// The stored live shelf: { fetched: ms, items: [...] (reading now), read: [...] (recently read) }
export function saved() {
  const data = loadJson(LIVE_KEY);
  return data && Array.isArray(data.items) ? data : null;
}

// Books you finished on Goodreads count as read right away (stats/live_shelf.finished).
// Called by book_data.rebuild(), so it applies to all pages.
export function applyFinished(books) {
  carryOverSettings(books);
  const data = saved();
  // books your Goodreads updates call finished count even before the widget "read" shows them (it lags behind),
  // and so do books that just left "currently-reading" (stats/live_shelf.trackLeft)
  const read = data ? liveShelf.withFeedFinished(data.read || [], liveShelf.withLeft(settings.gr_finished, settings.reading_left),
    settings.live_read_seen, data.items) : [];
  if (!settings.goodreads_id || !read.length) {
    state.liveFinished = [];
    return books;
  }
  const result = liveShelf.finished(books, read, settings.live_read_seen, today(), settings.live_info);
  state.liveFinished = result.finished;
  rememberNew(result.finished);
  return result.books;
}

// "did-not-finish", "to-read" and "favorites" (stats/live_shelf.withLiveShelves), fetched by refreshShelves()
export function applyShelves(books) {
  const data = saved();
  return settings.goodreads_id && data && data.shelves ? liveShelf.withLiveShelves(books, data.shelves) : books;
}

// Hand settings of widget books over to the real book as soon as it is in the export
// (stats/live_shelf.carryOver). For that rememberNew() remembers the title of every widget id.
const ID_SETTINGS = ["formats", "languages", "places", "read_dates", "book_edits"];
function carryOverSettings(books) {
  const titles = settings.new_titles || {};
  if (!Object.keys(titles).length) return;
  const maps = Object.fromEntries(ID_SETTINGS.map((name) => [name, settings[name]]));
  if (liveShelf.carryOver(maps, titles, books)) {
    settings.new_titles = titles;
    saveSettings();
  }
}

function rememberNew(books) {
  const titles = settings.new_titles || (settings.new_titles = {});
  for (const b of books) if (String(b.id).startsWith(liveShelf.NEW_PREFIX)) titles[b.id] = titleKey(b.title);
}

// Start dates: the ones you entered on the book page win, otherwise the ones the app saw itself
// (only where none is known), stats/corrections.js applyStartDates
export function applyStarts(books) {
  return applyStartDates(books, settings.start_dates, settings.started_seen);
}

// Match with the export, or null if there is no live shelf (yet).
// { reading, new, gone, fetched }
export function merged(books = state.books, day = today()) {
  const data = saved();
  if (!settings.goodreads_id || !data) return null;
  const result = liveShelf.merge(books, data.items, settings.live_seen, day, settings.live_info);
  // also books only in the widget get the start date you entered
  // (a deleted book is not in state.books, so the widget would bring it back as a new one: stats/own_books.js)
  const reading = withoutHidden(applyStartDates(result.reading, settings.start_dates), settings.hidden_books, state.allBooks);
  return { ...result, reading: withEdits(reading, settings.book_edits, state.allBooks), fetched: data.fetched };
}

// "heute 11:30" or "5.11., 18:02"
export function fetchedText(ms) {
  const when = new Date(ms);
  const now = new Date();
  const time = `${String(when.getHours()).padStart(2, "0")}:${String(when.getMinutes()).padStart(2, "0")}`;
  if (when.toDateString() === now.toDateString()) return `heute ${time}`;
  return `${when.getDate()}.${when.getMonth() + 1}., ${time}`;
}

// Fetches the shelves "currently-reading" and "read" (the newest). true if something changed.
// onChange is called before page counts are looked up (book_data then rebuilds).
export async function refresh(force = false, onChange = () => {}) {
  const user = settings.goodreads_id;
  if (!user || busy) return false;
  busy = true;
  try {
    return await doRefresh(user, force, onChange);
  } finally {
    busy = false;
  }
}

async function doRefresh(user, force, onChange) {
  const old = saved();
  const now = Date.now();
  // Goodreads only every MIN_MINUTES; missing page counts are still looked up (after a new version, too)
  if (!force && old && now - old.fetched < MIN_MINUTES * 60 * 1000) return fillInfo(onChange);
  let html;
  try {
    html = await loadShelf(user, "currently-reading");
  } catch (error) {
    log.warning(`Live-Regal nicht geladen: ${error.message}`);
    state.liveError = "Goodreads war gerade nicht erreichbar, du siehst den letzten Stand.";
    return false;
  }
  const items = liveShelf.parseWidget(html);
  if (!items.length && !html.includes("gr_grid")) {
    // The widget looks different than expected: rather keep the old state than empty everything
    log.warning("Live-Regal: Widget hat ein unbekanntes Format");
    state.liveError = "Das Goodreads-Widget sieht anders aus als erwartet, du siehst den letzten Stand.";
    return false;
  }
  // recently read: newly finished books count right away, with stars and review
  let read = (old && old.read) || [];
  try {
    // the Custom Widget: with your stars and review, so new ratings count before the next export
    const count = state.exportBooks.length ? READ_BOOKS : READ_BOOKS_NO_EXPORT;
    const readHtml = await loadShelf(user, "read", count, "date_read", { custom: true });
    if (readHtml.includes("gr_custom")) read = liveShelf.parseWidget(readHtml);
  } catch (error) {
    log.warning(`Regal read nicht geladen: ${error.message}`);
  }
  state.liveError = "";
  const shelves = await refreshShelves(user, old, force);
  saveJson(LIVE_KEY, { fetched: now, items, read, ...(shelves ? { shelves } : {}) });
  // without an export, the very first look shows books read long ago: no read date for them (only later ones are fresh)
  if (!settings.live_since && !state.exportBooks.length) {
    for (const item of read) if (!(item.reviewId in settings.live_read_seen)) settings.live_read_seen[item.reviewId] = "";
  }
  // the widget is a source of your book data on the server too (server/widget_books.js), like for the others
  const known = Object.fromEntries(Object.entries(settings.live_read_seen || {}).map(([id, date]) => [`finished|${id}`, { date }]));
  reportShelf(currentProfile(), "currently-reading", items).then(() => reportShelf(currentProfile(), "read", read, known, "finished"));
  const day = today();
  // first fetch: for older profiles the earliest day the app has already remembered
  if (!settings.live_since) settings.live_since = [day, ...Object.values(settings.live_seen)].sort()[0];
  const result = liveShelf.merge(state.books, items, settings.live_seen, day);   // adds new books to live_seen
  rememberNew([...result.new, ...state.liveFinished]);
  rememberStarts(items);
  liveShelf.trackLeft(settings.reading_left || (settings.reading_left = {}),
    { before: old ? old.items : [], items, read, shelves: shelves || {}, firstSeen: settings.live_read_seen, today: day });
  forgetOld(items, read);
  saveSettings();
  let changed = !old || JSON.stringify(old.items) !== JSON.stringify(items) || JSON.stringify(old.read) !== JSON.stringify(read)
    || JSON.stringify(old.shelves || null) !== JSON.stringify(shelves || null);
  if (changed) {
    log.info(`Live-Regal: ${items.length} Bücher gerade dran`);
    onChange();
    if (state.liveFinished.length) log.info(`Neu beendet laut Goodreads: ${state.liveFinished.map((b) => b.title).join(", ")}`);
  }
  if (await refreshCovers(items, force)) changed = true;
  if (await fillInfo(onChange)) changed = true;
  return changed;
}

// "did-not-finish", "to-read", "favorites" once a day (only title, author, stars: the list is synced).
// A shelf that fails keeps its last state. → { fetched, dnf, toRead, favorites } or null (none yet)
async function refreshShelves(user, old, force) {
  const before = (old && old.shelves) || null;
  if (!force && before && Date.now() - before.fetched < SHELF_HOURS * 3600 * 1000) return before;
  const shelves = { ...(before || {}), fetched: Date.now() };
  for (const [name, shelf] of Object.entries(SHELVES)) {
    try {
      const html = await loadShelf(user, shelf, SHELF_BOOKS, "date_added", { custom: true });
      if (!html.includes("gr_custom") && !html.includes("gr_grid")) continue;
      shelves[name] = liveShelf.parseWidget(html).map(({ reviewId, title, shortTitle, author, rating }) => ({ reviewId, title, shortTitle, author: author || "", rating: rating ?? null }));
    } catch (error) {
      log.warning(`Regal ${shelf} nicht geladen: ${error.message}`);
    }
  }
  return shelves;
}

// A book the app sees on the shelf only after its very first fetch was started on that
// day (or shortly before): a real start date. What was already there at the first fetch
// may have been there for a long time – for those the start date from the data copy stays.
function rememberStarts(items) {
  const seen = settings.started_seen || (settings.started_seen = {});
  for (const item of items) {
    const day = settings.live_seen[item.reviewId];
    const key = titleKey(item.title);
    if (day && day > settings.live_since && !seen[key]) seen[key] = day;
  }
  const oldest = addDays(today(), -KEEP_STARTS_DAYS);
  for (const [key, day] of Object.entries(seen)) if (day < oldest) delete seen[key];
}

// The widget knows no page count. For new books (reading now or just finished) the app asks
// the server (/api/bookinfo: Hardcover, Open Library, Google Books), so the pace can be estimated.
// Once the book is in the export, its data counts. true if something new arrived.
async function fillInfo(onChange) {
  const current = merged();
  // new books, and books in the export without a page count (often audiobooks: "Kafka am Strand")
  const reading = current ? current.reading.filter((b) => liveShelf.isNew(b) || !b.pages || (settings.live_info[titleKey(b.title)] || {}).pages) : [];
  const wanted = [...reading, ...state.liveFinished.filter((b) => liveShelf.isNew(b))]
    .filter((b) => !b.pages || (settings.live_info[titleKey(b.title)] || {}).v !== INFO_VERSION);
  const known = settings.live_info;
  const retryAfter = addDays(today(), -RETRY_DAYS);
  let added = false;
  for (const b of wanted.slice(0, INFO_PER_REFRESH)) {
    const key = titleKey(b.title);
    const entry = known[key];
    // already found or recently searched in vain. Version 2 of the stored results asks once more: before, some had
    // the wrong author (Pippi Langstrumpf), and the year was missing.
    if (entry && entry.v === INFO_VERSION && (entry.pages || (entry.checked || "") > retryAfter)) continue;
    let data = {};
    // the author only from a result of this version: an older one may be wrong ("der Querleser" for Kafka am Strand)
    // and would make the search miss the real book
    const author = !liveShelf.isNew(b) || (entry && entry.v === INFO_VERSION) ? b.author || "" : "";
    try {
      const response = await fetch(`api/bookinfo?${new URLSearchParams({ title: b.title, author })}`);
      data = response.ok ? await response.json() : {};
    } catch (error) {
      log.warning(`Seitenzahl für ${b.title} nicht gefunden: ${error.message}`);
      continue;
    }
    // a new search that finds nothing does not wipe what an earlier search of the same version found
    // (older versions may have taken a summary of the book: their values do not carry over)
    const keep = entry && entry.v === INFO_VERSION ? entry : {};
    known[key] = { pages: data.pages || keep.pages || 0, author: data.author || keep.author || "",
      year: data.year || keep.year || null, checked: today(), v: INFO_VERSION };
    added = true;
  }
  if (added) {
    saveSettings();
    onChange();
  }
  return added;
}

// ============================================================
// Covers from Goodreads
// ============================================================

function savedCovers() {
  const data = loadJson(COVERS_KEY);
  return data && data.covers && typeof data.covers === "object" ? data : null;
}

// Goodreads cover address for this title, or ""
export function coverFor(title) {
  const profile = currentProfile();
  if (covers.profile !== profile) {
    const data = settings.goodreads_id ? savedCovers() : null;
    covers.profile = profile;
    covers.map = (data && data.covers) || {};
  }
  return covers.map[titleKey(title)] || "";
}

// Fetches the covers from the shelves once a day. true if new ones arrived.
async function refreshCovers(readingItems, force) {
  const old = savedCovers();
  const now = Date.now();
  const map = { ...((old && old.covers) || {}) };
  const before = Object.keys(map).length;
  Object.assign(map, liveShelf.coverMap(readingItems));
  if (force || !old || now - old.fetched > COVER_HOURS * 3600 * 1000) {
    for (const shelf of COVER_SHELVES) {
      try {
        const html = await loadShelf(settings.goodreads_id, shelf, COVER_BOOKS);
        Object.assign(map, liveShelf.coverMap(liveShelf.parseWidget(html)));
      } catch (error) {
        log.warning(`Cover-Regal ${shelf} nicht geladen: ${error.message}`);
      }
    }
    saveJson(COVERS_KEY, { fetched: now, covers: map });
  } else if (Object.keys(map).length !== before) {
    saveJson(COVERS_KEY, { fetched: old.fetched, covers: map });
  }
  covers.profile = null;   // read again at the next cover
  return Object.keys(map).length !== before;
}

// Remember only books that are on the shelves right now (otherwise the list grows forever)
function forgetOld(items, read) {
  const shown = new Set([...items, ...read, ...Object.values(settings.reading_left || {})].map((i) => titleKey(i.title)));
  for (const key of Object.keys(settings.live_info)) if (!shown.has(key)) delete settings.live_info[key];
  for (const [name, shelf] of [["live_seen", items], ["live_read_seen", read]]) {
    const current = new Set(shelf.map((i) => i.reviewId));
    for (const id of Object.keys(settings[name])) if (!current.has(id)) delete settings[name][id];
  }
}

export function clear() {
  remove(LIVE_KEY, COVERS_KEY);
  covers.profile = null;
  settings.live_seen = {};
  settings.live_read_seen = {};
  settings.reading_left = {};
  settings.live_info = {};
  settings.live_since = "";
  state.liveError = "";
}
