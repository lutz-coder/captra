// The other profiles ("Freund:innen"): their books, kept up to date in the background.
//
// Where the data comes from:
//   1. their books from the database (/api/books?profile=…), with a copy on this device for a fast start
//      (the same copy the app uses when you switch to that profile)
//   2. their settings and live shelf, which the sync brings to every device anyway (p:<profile>:goodreads_…)
//   3. their Goodreads shelves through the official widget (like your own live shelf, ui/live.js), at most
//      every FRIENDS_MINUTES and one after the other ("Aktualisieren" asks right away). Since 4.10 a source of
//      their book data on the server (server/widget_books.js, /api/widget): every device reports what it sees,
//      the server decides what is new. What is there and not yet in their export counts from the day a device
//      first saw it; the very first look at a shelf only takes note (no dates known yet).
// Stars and reviews: whichever is newer, this file's own look (3.) or the live shelf the app stored when someone
// opened that profile (2., ui/live.js). So both show the same stars.
// The calculations (feed, comparison, who read a book) are in stats/friends.js.

import { READ, READING, TO_READ, makeBook } from "../data/books.js";
import { today } from "../data/dates.js";
import { byAuthorAll } from "../stats/friends.js";
import * as liveShelf from "../stats/live_shelf.js";
import { LIVE_KEY, SETTINGS_KEY, liveData, prepareBooks, profileSettings } from "../stats/profile_books.js";
import { loadShelf } from "./goodreads_widget.js";
import * as log from "./log.js";
import { PROFILES_KEY, currentProfile, loadGlobal, saveLocal } from "./storage.js";
import { request } from "./sync.js";

const FRIENDS_MINUTES = 60;    // ask Goodreads for a friend's shelves at most this often
const CHECK_MINUTES = 10;      // ask the server for newer books at most this often
const WIDGET_BOOKS = 10;       // newest books per shelf
const RATED_BOOKS = 30;        // "read": this many, for their newest stars (the export may be older)
const SEEN_KEY = "captra_friends_live";   // copy of the widget books from the server (server/widget_books.js), per profile
const SHELVES = [["currently-reading", "started", "date_added"], ["read", "finished", "date_read"], ["to-read", "added", "date_added"]];

const cacheKey = (profile) => `lesestatistik_cache:${profile}`;
const loaded = new Map();      // profile → { data, books, current, index }
let lastCheck = 0;
let running = null;

function json(key, fallback) {
  try {
    const value = JSON.parse(loadGlobal(key) || "null");
    return value ?? fallback;
  } catch {
    return fallback;
  }
}

// All other profiles: [{ id, name, photo }]
export function others() {
  const me = currentProfile();
  const rows = json(PROFILES_KEY, []);
  return Array.isArray(rows) ? rows.filter((r) => r && r.id && r.id !== me) : [];
}

// Synced entries of a profile in the form stats/profile_books.js reads ({ key: { v } })
function entries(profile) {
  const result = {};
  for (const name of [SETTINGS_KEY, LIVE_KEY]) {
    const key = `p:${profile}:${name}`;
    const v = loadGlobal(key);
    if (v !== null) result[key] = { v };
  }
  return result;
}

// Their newest stars and reviews: [{ reviewId, title, shortTitle, rating, review, author }]
// From this device's look at their shelf (SEEN_KEY) and from their stored live shelf (ui/live.js, when
// someone opened their profile): the newer look wins.
export function ratedItems(profile, live = liveData(entries(profile), profile)) {
  return liveShelf.newestRated(json(SEEN_KEY, {})[profile], live);
}

function prepare(profile, data) {
  const e = entries(profile);
  const settings = profileSettings(e, profile);
  const live = liveData(e, profile);
  const widget = (json(SEEN_KEY, {})[profile] || {}).items || null;
  const prepared = prepareBooks({ exportBooks: data.books || [], gdpr: data.gdpr || null, settings, live, widget, today: today() });
  const { current } = prepared;
  // their newest stars and reviews from the Goodreads widget win over their export (for "Lesevergleich" too)
  const books = liveShelf.withLiveRatings(prepared.books, ratedItems(profile, live));
  loaded.set(profile, { data, books, current, settings, index: byAuthorAll(books) });
}

// Right away, from the copies on this device: [{ profile: { id, name, photo }, books, current, index, settings }]
export function friends() {
  const list = [];
  for (const p of others()) {
    if (!loaded.has(p.id)) {
      const data = json(cacheKey(p.id), null);
      if (data && Array.isArray(data.books)) prepare(p.id, data);
    }
    const f = loaded.get(p.id);
    if (f && f.books.length) list.push({ profile: p, ...f });
  }
  return list;
}

// Books from the live shelves that this device saw and the export does not have yet: [{ kind, date, book }]
export function liveEvents(profile) {
  const seen = json(SEEN_KEY, {})[profile];
  if (!seen || !seen.items) return [];
  const rated = new Map(ratedItems(profile).map((x) => [x.reviewId, x]));
  return Object.values(seen.items).filter((x) => x.date && !x.gone).map((x) => {
    const r = (x.kind === "finished" && rated.get(x.reviewId)) || x;
    return {
      kind: x.kind, date: x.date,
      book: { ...makeBook({ id: `${liveShelf.NEW_PREFIX}${x.reviewId}`, title: x.title, author: r.author || x.author || "", shelf: { started: READING, finished: READ, added: TO_READ }[x.kind],
        rating: r.rating ?? null, review: r.review || "" }),
        image: x.cover || "" },
    };
  });
}

// In the background: newer books from the server, the friends' Goodreads shelves. onChange() when something new came.
// force ("Aktualisieren"): ask the server and Goodreads right away, without the waiting times.
export function refresh(onChange = () => {}, force = false) {
  if (running) return running;
  if (!force && Date.now() - lastCheck < CHECK_MINUTES * 60 * 1000) return Promise.resolve(false);
  lastCheck = Date.now();
  running = (async () => {
    let changed = false;
    for (const p of others()) {
      try {
        if (await fetchBooks(p.id)) changed = true;
      } catch (error) {
        log.warning(`Bücher von ${p.name || p.id} nicht geladen: ${error.message}`);
      }
    }
    try {
      if (await fetchWidgetBooks()) changed = true;
    } catch (error) {
      log.warning(`Widget-Bücher nicht geladen: ${error.message}`);
    }
    for (const p of others()) {
      try {
        if (await fetchShelves(p.id, force)) changed = true;
      } catch (error) {
        log.warning(`Goodreads-Regal von ${p.name || p.id} nicht geladen: ${error.message}`);
      }
    }
    if (changed) onChange();
    return changed;
  })().finally(() => { running = null; });
  return running;
}

async function fetchBooks(profile) {
  const old = json(cacheKey(profile), null);
  if (old && old.updated) {
    const { updated } = await request("GET", `api/books/updated?profile=${encodeURIComponent(profile)}`);
    if (updated === old.updated) {
      if (!loaded.has(profile)) prepare(profile, old);
      return false;
    }
  }
  const data = await request("GET", `api/books?profile=${encodeURIComponent(profile)}`);
  saveLocal(cacheKey(profile), JSON.stringify(data));
  prepare(profile, data);
  return true;
}

// The three shelves of a friend through the Goodreads widget. Since 4.10 the widget is a source of their book data
// on the server (server/widget_books.js): this device reports what it sees, the server decides what is new (the
// same for every device) and answers with all their widget books. This device keeps a copy (SEEN_KEY).
async function fetchShelves(profile, force = false) {
  const settings = profileSettings(entries(profile), profile);
  const user = settings.goodreads_id;
  if (!user) return false;
  const all = json(SEEN_KEY, {});
  const mine = all[profile] || { fetched: 0, items: {} };
  if (!force && Date.now() - mine.fetched < FRIENDS_MINUTES * 60 * 1000) return false;
  const before = JSON.stringify(mine.items);
  for (const [shelf, kind, sort] of SHELVES) {
    // "read" through the Custom Widget: with their stars and review
    const custom = shelf === "read";
    const html = await loadShelf(user, shelf, custom ? RATED_BOOKS : WIDGET_BOOKS, sort, { custom });
    if (!html.includes(custom ? "gr_custom" : "gr_grid")) continue;   // not loaded or unknown format: keep the old state
    const items = await reportShelf(profile, shelf, liveShelf.parseWidget(html), mine.items, kind);
    if (items) mine.items = items;
  }
  mine.fetched = Date.now();
  all[profile] = mine;
  saveLocal(SEEN_KEY, JSON.stringify(all));
  const changed = JSON.stringify(mine.items) !== before;
  if (changed) loaded.delete(profile);
  return changed;
}

// Reports one shelf (the days this device saw before 4.10 go along; the server only uses them the very first time)
// → all widget books of the profile, or null (offline: the old state stays)
export async function reportShelf(profile, shelf, list, known = {}, kind = "") {
  const items = list.map((item) => ({ ...item, date: (known[`${kind}|${item.reviewId}`] || {}).date || "" }));
  try {
    const result = await request("POST", "api/widget", { profile, shelf, items, day: today() });
    return result && result.items ? result.items : null;
  } catch (error) {
    log.warning(`Goodreads-Regal nicht gespeichert: ${error.message}`);
    return null;
  }
}

// What the other devices reported (all profiles at once): → true when something changed
async function fetchWidgetBooks() {
  const { books } = await request("GET", "api/widget");
  if (!books || typeof books !== "object") return false;
  const all = json(SEEN_KEY, {});
  let changed = false;
  for (const [profile, items] of Object.entries(books)) {
    const mine = all[profile] || { fetched: 0, items: {} };
    if (JSON.stringify(mine.items) === JSON.stringify(items)) continue;
    all[profile] = { ...mine, items };
    loaded.delete(profile);
    changed = true;
  }
  if (changed) saveLocal(SEEN_KEY, JSON.stringify(all));
  return changed;
}
