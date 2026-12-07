// The other profiles ("Freund:innen"): their books, kept up to date in the background.
//
// Where the data comes from:
//   1. their books from the database (/api/books?profile=…), with a copy on this device for a fast start
//      (the same copy the app uses when you switch to that profile)
//   2. their settings and live shelf, which the sync brings to every device anyway (p:<profile>:goodreads_…)
//   3. their Goodreads shelves through the official widget (like your own live shelf, ui/live.js), at most
//      every FRIENDS_MINUTES and one after the other ("Aktualisieren" asks right away). What is there and not yet
//      in their export counts from the day this device first saw it. The very first look at a shelf only takes
//      note (no dates known yet).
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
const SEEN_KEY = "captra_friends_live";   // this device only: what it saw on the friends' shelves, and when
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
  const prepared = prepareBooks({ exportBooks: data.books || [], gdpr: data.gdpr || null, settings, live, today: today() });
  const { current } = prepared;
  // their newest stars and reviews from the Goodreads widget win over their export (for "Du und …" too)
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
  return Object.values(seen.items).filter((x) => x.date).map((x) => {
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

// The three shelves of a friend through the Goodreads widget (only with a Goodreads id in their settings)
async function fetchShelves(profile, force = false) {
  const settings = profileSettings(entries(profile), profile);
  const user = settings.goodreads_id;
  if (!user) return false;
  const all = json(SEEN_KEY, {});
  const mine = all[profile] || { fetched: 0, items: {} };
  if (!force && Date.now() - mine.fetched < FRIENDS_MINUTES * 60 * 1000) return false;
  const first = !mine.fetched;
  const day = today();
  let changed = false;
  let rated = false;   // new or changed stars: their books are prepared again
  const stillThere = new Set();
  for (const [shelf, kind, sort] of SHELVES) {
    // "read" through the Custom Widget: with their stars and review
    const custom = shelf === "read";
    const html = await loadShelf(user, shelf, custom ? RATED_BOOKS : WIDGET_BOOKS, sort, { custom });
    if (!html.includes(custom ? "gr_custom" : "gr_grid")) continue;   // unknown format: keep the old state
    liveShelf.parseWidget(html).forEach((item, position) => {
      const key = `${kind}|${item.reviewId}`;
      stillThere.add(key);
      // "read" shows RATED_BOOKS for the stars, newest first. Only the newest WIDGET_BOOKS can be freshly finished:
      // a book further down only appears because the list got longer (4.6: 10 → 30), so it gets no date.
      const recent = !custom || position < WIDGET_BOOKS;
      const old = mine.items[key];
      if (old && !recent) old.date = "";   // repairs books dated by mistake since 4.6
      if (old) {
        // stars and review may come or change later
        if (custom && (old.rating !== item.rating || old.review !== item.review)) {
          Object.assign(old, { rating: item.rating, review: item.review, author: item.author, fullTitle: item.title });
          rated = true;
        }
        return;
      }
      // the very first look: no date (it may have been there for months)
      if (custom && item.rating != null) rated = true;
      mine.items[key] = { kind, reviewId: item.reviewId, title: item.shortTitle || item.title, cover: item.cover, date: first || !recent ? "" : day,
        ...(custom ? { rating: item.rating, review: item.review, author: item.author, fullTitle: item.title } : {}) };
      if (!first && recent) changed = true;
    });
  }
  // forget what is no longer on the shelves (the export has it by now, or it moved to another shelf)
  for (const key of Object.keys(mine.items)) if (!stillThere.has(key)) delete mine.items[key];
  mine.fetched = Date.now();
  all[profile] = mine;
  saveLocal(SEEN_KEY, JSON.stringify(all));
  if (rated || changed) loaded.delete(profile);
  return changed || rated;
}
