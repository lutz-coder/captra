// State of the app: the loaded books and your settings.
//
// All pages read from here. Whoever changes something then calls saveSettings() (settings)
// or book_data.rebuild() (books) and router.renderCurrentPage().

import { isRead } from "../data/books.js";
import { daysInMonth, makeDate, today } from "../data/dates.js";
import { readBooks } from "../stats/common.js";
import { shelfCounts } from "../stats/overview.js";
import { SETTINGS_KEY, load, save } from "./storage.js";

// State while the app is open
export const state = {
  exportBooks: [],     // as in the database (last export)
  gdpr: null,          // your data copy: { until, sessions, progress } or null
  allBooks: [],        // like books, but before your deletions and corrections (stats/own_books.js)
  books: [],           // with all additions (data copy, added read dates, finished live)
  updated: 0,            // state of the books in the database (milliseconds), 0 = never imported
  exportFile: "",      // file name of the last export
  exportAt: 0,         // wann er importiert wurde
  booksError: "",      // books could not be loaded from the server
  page: "overview",
  view: "main",          // view of the page (ui/router.js VIEWS), e.g. "formats" for Verlauf = Buch & Hörbuch
  liveFinished: [],    // finished according to Goodreads, not yet in the export (ui/live.js)
  liveError: "",
};

// Settings – stored in the browser and synced with your devices.
// The names with underscores come from early versions and stay so nothing is lost.
export const DEFAULTS = {   // exported (the engine needs the same defaults)
  range: "all",          // "all", "last12", a year like "2026" or "custom"
  range_from: "",        // for "custom": "2025-05"
  range_to: "",          // for "custom": "2026-10"
  metric: "books",       // Verlauf: "books" or "pages"
  time_unit: "month",    // Verlauf: "month", "quarter", "year"
  by_format: "all",      // Verlauf: "all" (together), "split" (read/listened separately) or "language" (German/English)
  goal: 0,               // reading goal for the current year, 0 = not set
  goal_year: 0,          // for which year the goal applies
  goal_skipped: 0,       // year for which you chose "Ohne Ziel" (ui/goal_question.js)
  invite_news: false,    // the window about inviting people was shown (ui/invite_news.js)
  author_sort: "books",  // Autor:innen: "books", "pages", "rating"
  series_tab: "open",    // series: "open" (continue) or "done" (finished)
  recap_period: "",      // e.g. "month-2026-10" or "year-2025"
  read_dates: {},        // read months you added: {Book Id: "2026-05"}
  start_dates: {},       // start dates you entered on the book page: {titleKey: "2026-11-20"} (stats/corrections.js)
  reread_done: {},       // reread books you ticked off ("stimmt so"): {Book Id: true}
  formats: {},           // how read: {Book Id: "book" | "audio"}
  books_filter: "all",   // Buch oder Hörbuch? – list: "all", "open", a format or "review"
  books_year: "",        // Buch oder Hörbuch? – "" (all), "reading" or a year
  books_mode: "game",    // Buch oder Hörbuch? – "game" (sorting) or "list"
  mode: "auto",          // "auto" (like the system), "light" or "dark"
  goodreads_id: "",      // Goodreads user id for live "Gerade lese ich", "" = off
  live_seen: {},         // when a book first appeared on the live shelf: {review number: "2026-11-06"}
  live_read_seen: {},    // when a book first appeared on "read" (counts as the read date until the export)
  live_info: {},         // page count/author for books not yet in the export
  live_since: "",        // first day the app fetched the live shelf
  started_seen: {},      // real start dates from the live shelf: {titleKey: "2026-11-20"} (kept after finishing)
  forecast_method: null, // last chosen weighting of the forecast (stats/forecast.js), so it does not jump
  own_progress: {},      // reading progress you enter in the app: {titleKey: [["2026-11-25", 120, "page"], …]} (stats/own_progress.js)
  gr_progress: {},       // reading progress from your Goodreads updates: {titleKey: [["2026-12-08", 45, "percent", "goodreads"]]} (stats/goodreads_updates.js)
  gr_applied: [],        // Goodreads update entries already taken over (each only once)
  reading_left: {},      // books that just left "currently-reading", read until Goodreads says more (stats/live_shelf.trackLeft)
  gr_finished: {},       // books your Goodreads updates call finished, read right away: {reviewId: {day, title, …}} (stats/goodreads_updates.js)
  spotify_links: {},     // which book a Spotify playlist is, chosen by hand: {playlistId: titleKey, "" = no book} (stats/spotify_progress.js)
  spotify_best: {},      // highest Spotify percentage per playlist, it only rises: {playlistId: {key, day, pct}} (stats/spotify_progress.js updateBest)
  progress_unit: "page", // last used unit when entering: "page", "percent" or "fraction"
  progress_modes: {},     // per book (titleKey) the last used mode
  progress_bottoms: {},   // per book (titleKey) the denominator in fraction mode, e.g. 412
  places: {},            // countries you set yourself: {Book Id: {author: "DE", setting: ["IE"]}} (stats/places.js)
  map_kind: "author",    // map on "Erschienen": "author" (origin) or "setting"
  languages: {},         // language when you set it yourself: {Book Id: "de" | "en"} (otherwise automatic, stats/languages.js)
  author_genders: {},    // gender of an author when you set it yourself: {"Name": "w" | "m" | "d" | "x"} (otherwise Wikidata, stats/genders.js)
  // suggestions (ui/pages/recs.js)
  rec_moods: [],         // chosen moods, e.g. ["leicht", "feministisch"] (no longer used)
  rec_avoid: [],         // content warnings (from Hardcover) for which a book is not suggested
  rec_genres: [],        // genre rows on the suggestions (stats/recommend.js GENRES); empty = automatic
  rec_lang: "any",       // language of the suggestions (titles, covers, Spotify): "any", "de" or "en"
  rec_audio: false,      // suggestions: only books free as an audiobook album on Spotify
  taste_unit: "year",    // Rückblick "Geschmack über die Zeit" per "year" or "month"
  rec_feedback: {},      // what you said about a suggestion: {key: ["saved" | "later" | "never", day, title, author]}
  new_titles: {},        // widget book id → title key, so settings move to the export book (ui/live.js)
  rec_history: {},       // which books were suggested: {key: [day, percent, title, author]} (stats/hit_list.js)
  search_recent: [],    // your recent searches (ui/book_search.js), the same on all devices
  app_books: {},         // books you add in the app (stats/app_books.js), win over Goodreads
  hidden_books: {},      // books you deleted, restorable: {Book Id: {key, title, author, day}} (stats/own_books.js)
  book_edits: {},        // your corrections: {Book Id: {key, title, author, pages, year}} (stats/own_books.js)
  following: null,       // profiles you follow: {profile id: since when (ms)}, null = never chosen (stats/follow.js)
  about: "",             // the sentence on your profile page
  recommended_by: {},    // who recommended a book to you, private: {book key: {id, name}} (stats/tips.js)
  owned: {},             // books on "Will ich lesen" you have at home or not: {book key: "yes" | "no"} (stats/owned.js)
  tip: null,             // the book you recommend on your profile page (stats/profile_page.js makeTip), null = the best rated one
  estimate_log: {},      // estimate for books you start: {key: [day, percent, title, author, "v2"]} (stats/hit_list.js)
};

export const settings = structuredClone(DEFAULTS);

export function saveSettings() {
  save(SETTINGS_KEY, JSON.stringify(settings));
}

// Load the settings of the current profile (missing values: default)
export function loadSettings() {
  for (const key of Object.keys(settings)) delete settings[key];
  Object.assign(settings, structuredClone(DEFAULTS));
  try {
    const data = JSON.parse(load(SETTINGS_KEY) || "{}");
    if (data && typeof data === "object") {
      for (const [key, value] of Object.entries(data)) if (key in DEFAULTS) settings[key] = value;
    }
  } catch { /* stored broken: defaults */ }
}

// ============================================================
// Zeitraum-Filter
// ============================================================

function monthStart(value) {
  const m = /^(\d{4})-(\d{2})$/.exec(value || "");
  return m ? makeDate(Number(m[1]), Number(m[2]), 1) : null;
}

function monthEndOf(value) {
  const m = /^(\d{4})-(\d{2})$/.exec(value || "");
  return m ? makeDate(Number(m[1]), Number(m[2]), daysInMonth(Number(m[1]), Number(m[2]))) : null;
}

// Turns the period setting into start and end date ([null, null] = everything)
export function currentRange(now = today()) {
  const choice = String(settings.range);
  if (choice === "last12") {
    const year = Number(now.slice(0, 4));
    const month = Number(now.slice(5, 7));
    return [month === 12 ? makeDate(year, 1, 1) : makeDate(year - 1, month + 1, 1), now];
  }
  if (choice === "custom") return [monthStart(settings.range_from), monthEndOf(settings.range_to)];
  if (/^\d{4}$/.test(choice)) return [makeDate(Number(choice), 1, 1), makeDate(Number(choice), 12, 31)];
  return [null, null];
}

export function filteredReadBooks() {
  const [start, end] = currentRange();
  return readBooks(state.books, start, end);
}

// Hint below the charts about what is (not) included
export function rangeNote() {
  if (settings.range === "all") {
    const missing = shelfCounts(state.books).readWithoutDate;
    return missing ? `${missing} gelesene Bücher haben kein Lesedatum und fehlen in den Diagrammen nach Lesedatum.` : "";
  }
  return "Nur Bücher mit Lesedatum im gewählten Zeitraum.";
}

export const readCount = () => state.books.filter(isRead).length;
