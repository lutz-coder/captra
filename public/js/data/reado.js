// Reads the data file of the reading app Reado (JSON from "request your data" in the app) and turns it into
// the same two things the Goodreads files give: a list of books (data/books.js) and a reading-data packet like
// the Goodreads data copy (data/gdpr.js: sessions with start and end, progress).
//
// Only library.books and newJournal are read. Everything else in the file (account, e-mail, followers,
// search history …) is not touched and never leaves the browser.
//
// What we learned from a real file (2026-12, 243 books):
//   - finishedOn is often the day the book was entered, not the day it was finished: books entered later
//     carry the entry day (e.g. 2026-04-27 for books read in September 2025). The journal's "complete"
//     entry has the real day, so it wins; finishedOn and completions are the fallback.
//   - Books entered in one go as "already read" (e.g. 113 on the day the account was made) all carry that day
//     as finishedOn. Many books "finished" on the very day they were entered, without a journal entry, are such a
//     backlog: their real day is unknown, so they count as read without a date (like Goodreads books without one).
//   - Start dates are only in the journal ("start"), startedOn is always empty.
//   - Most journal progress entries are made up by Reado itself (spread: true, spread evenly over the days at
//     noon). Only entries with spread: false are real, so only these become progress.
//   - rating is 0–50 (45 = 4.5 stars), most books have none.
//   - format (audio, ebook, softcover, hardcover) is what was entered; it only pre-sets "Buch oder Hörbuch?"
//     (stats/formats.js) and can be changed there.

import { DNF, READ, READING, TO_READ, makeBook } from "./books.js";

export const ID_PREFIX = "reado:";

const SHELVES = { completed: READ, reading: READING, wishlist: TO_READ, stack: TO_READ, abandoned: DNF };
// Reado format → "binding" (shown like the Goodreads edition; stats/formats.js reads "Hörbuch" as audio)
// from this many books "finished on the day they were entered" on one day, that day is a backlog entry
export const BACKLOG_MIN = 10;
const BINDINGS = { audio: "Hörbuch", ebook: "E-Book", softcover: "Taschenbuch", hardcover: "Hardcover" };

// true if the text is a Reado data file (cheap check before parsing everything)
export function isReadoFile(text) {
  return typeof text === "string" && /^\s*\{/.test(text) && text.includes('"newJournal"') && text.includes('"library"');
}

// text: the whole JSON file. Returns { books, gdpr } or throws an Error with an understandable text.
export function parseReado(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("Das ist keine Reado-Datei (kein gültiges JSON).");
  }
  const items = data && data.library && Array.isArray(data.library.books) ? data.library.books : null;
  if (!items) throw new Error("In der Datei fehlen die Bücher (library.books). Ist das die Datei von Reado?");

  const journal = byLookup(Array.isArray(data.newJournal) ? data.newJournal : []);
  const books = [];
  const sessions = [];
  const progress = [];
  for (const item of items) {
    if (!item || typeof item !== "object" || !item.title) continue;
    const entries = journal.get(item.primaryLookupId) || [];
    const own = readSessions(entries);
    const shelf = SHELVES[item.status] || TO_READ;
    const finishedOn = shelf === READ ? lastFinish(own) || validDay(item.finishedOn) || lastCompletion(item) : null;
    const title = String(item.title).trim();
    books.push(makeBook({
      id: ID_PREFIX + (item.primaryLookupId || item.id),
      title,
      author: Array.isArray(item.authors) ? String(item.authors[0] || "").trim() : "",
      rating: Number.isFinite(item.rating) && item.rating > 0 ? Math.round(item.rating / 5) / 2 : null,
      pages: positive(item.customPageCount) || positive(item.pageCount),
      year: null,
      dateRead: finishedOn,
      dateAdded: dayOf(item.createdAt),
      shelf,
      isbn: isbnOf(item),
      binding: BINDINGS[item.format] || "",
      readCount: shelf === READ ? Math.max(1, (item.completions || []).length, own.filter((s) => s.end).length) : 0,
      pos: books.length,
    }));
    for (const s of own) sessions.push({ title, start: s.start, end: s.end, state: s.end ? "COMPLETED" : "READING" });
    for (const e of entries) {
      if (e.type === "progress" && e.spread === false && positive(e.pages)) progress.push({ title, at: moment(e.at), page: e.pages });
    }
  }
  dropBacklogDays(books, new Set(sessions.filter((s) => s.end).map((s) => s.title)));
  progress.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  const days = [...sessions.map((s) => s.end || s.start), ...progress.map((p) => p.at.slice(0, 10))].filter(Boolean);
  const until = days.length ? days.reduce((a, b) => (a > b ? a : b)) : "";
  return { books, gdpr: { until, sessions, progress } };
}

// Read date = day of entry for many books at once, none of them in the journal: a backlog, the dates are unknown.
function dropBacklogDays(books, inJournal) {
  const guessed = books.filter((b) => b.dateRead && b.dateRead === b.dateAdded && !inJournal.has(b.title));
  const perDay = new Map();
  for (const b of guessed) perDay.set(b.dateRead, (perDay.get(b.dateRead) || 0) + 1);
  for (const b of guessed) if (perDay.get(b.dateRead) >= BACKLOG_MIN) b.dateRead = null;
}

// Journal entries per book, oldest first
function byLookup(journal) {
  const index = new Map();
  for (const e of journal) {
    if (!e || !e.lookupId || !Number.isFinite(e.at)) continue;
    if (!index.has(e.lookupId)) index.set(e.lookupId, []);
    index.get(e.lookupId).push(e);
  }
  for (const list of index.values()) list.sort((a, b) => a.at - b.at);
  return index;
}

// Reading sessions from the journal: every "start" opens one, the next "complete" ends it.
// A "complete" without a start (book entered as read) is a session with only an end.
function readSessions(entries) {
  const result = [];
  let open = null;
  for (const e of entries) {
    if (e.type === "start") {
      if (open) result.push(open);   // started again without finishing: the old one stays open
      open = { start: localDay(e), end: null };
    } else if (e.type === "complete") {
      result.push({ start: open ? open.start : null, end: localDay(e) });
      open = null;
    }
  }
  if (open) result.push(open);
  return result.filter((s) => !s.start || !s.end || s.start <= s.end);
}

function lastFinish(own) {
  const ends = own.map((s) => s.end).filter(Boolean);
  return ends.length ? ends[ends.length - 1] : null;
}

function lastCompletion(item) {
  const days = (item.completions || []).map((c) => validDay(c && c.completedDate)).filter(Boolean).sort();
  return days.length ? days[days.length - 1] : null;
}

// Day in the reader's own time zone: timezoneOffset is in minutes like in JavaScript (-120 = UTC+2)
function localDay(e) {
  const offset = Number.isFinite(e.timezoneOffset) ? e.timezoneOffset : 0;
  return new Date(e.at - offset * 60_000).toISOString().slice(0, 10);
}

// UTC moment as the Goodreads data copy has it (stats/gdpr.js localDay turns it into the German day)
const moment = (ms) => new Date(ms).toISOString().slice(0, 19);

const dayOf = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : null);
const validDay = (value) => (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null);
const positive = (value) => (Number.isFinite(value) && value > 0 ? Math.round(value) : null);

function isbnOf(item) {
  const isbn = (item.identifiers || []).find((i) => i && i.kind === "isbn" && /^[\dX]{10,13}$/i.test(i.value || ""));
  return isbn ? isbn.value : "";
}
