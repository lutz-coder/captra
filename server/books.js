// Your books in the database: tables books, reading_sessions, reading_progress,
// book_stand and exports (see server/schema.sql).
//
// The browser reads the Goodreads CSV itself (js/data/csv.js) and sends the finished
// book list here. Here it is matched with what is already in the database.
//
// Why everything with json_each? The free Cloudflare database allows only a few queries per
// request (about 50). Instead of writing 400 single books, the whole list goes as one
// JSON text into ONE query, and SQLite unpacks it there itself.

// Columns of the table books and their names in the app (column → field of the book)
export const BOOK_FIELDS = {
  id: "id",
  pos: "pos",
  title: "title",
  author: "author",
  rating: "rating",
  avg_rating: "avgRating",
  pages: "pages",
  year: "year",
  date_read: "dateRead",
  date_added: "dateAdded",
  shelf: "shelf",
  isbn: "isbn",
  binding: "binding",
  review: "review",
  read_count: "readCount",
};
const TEXT_FIELDS = ["id", "title", "author", "shelf", "isbn", "binding", "review"];

export const MAX_BOOKS = 20_000;
const MAX_CSV = 1_900_000;   // a row may be at most 2 MB
const KEEP_EXPORTS = 2;      // so viele Exporte als Sicherung behalten

export function checkProfile(profile) {
  return typeof profile === "string" && /^[a-z0-9-]{1,60}$/.test(profile);
}

// Turn a book from the browser into a clean row (wrong types are dropped).
export function cleanBook(book, pos) {
  const row = { pos };
  for (const [column, field] of Object.entries(BOOK_FIELDS)) {
    if (column === "pos") continue;
    const value = book[field];
    if (TEXT_FIELDS.includes(column)) row[column] = typeof value === "string" ? value.slice(0, 20_000) : "";
    else if (column === "date_read" || column === "date_added") row[column] = /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
    else if (column === "read_count") row[column] = Number.isFinite(value) ? Math.round(value) : 0;
    else row[column] = Number.isFinite(value) ? value : null;
  }
  return row;
}

// Row from the database → book as the app knows it
export function rowToBook(row) {
  const book = {};
  for (const [column, field] of Object.entries(BOOK_FIELDS)) book[field] = row[column] ?? null;
  return book;
}

// What the new export changes compared with the database (only for display: "3 neue Bücher …").
export function compareBooks(oldRows, newRows) {
  const old = new Map(oldRows.map((row) => [row.id, row]));
  const ids = new Set(newRows.map((row) => row.id));
  const added = newRows.filter((row) => !old.has(row.id)).map((row) => row.title);
  const changed = newRows.filter((row) => {
    const before = old.get(row.id);
    return before && Object.keys(BOOK_FIELDS).some((column) => column !== "pos" && (before[column] ?? null) !== (row[column] ?? null));
  }).map((row) => row.title);
  const removed = oldRows.filter((row) => !ids.has(row.id)).map((row) => row.title);
  return { added, changed, removed };
}

const COLUMNS = Object.keys(BOOK_FIELDS);
const UPSERT = `
  INSERT INTO books (profile, ${COLUMNS.join(", ")}, first_import)
  SELECT ?1, ${COLUMNS.map((c) => `json_extract(value, '$.${c}')`).join(", ")}, ?3
  FROM json_each(?2) WHERE true
  ON CONFLICT (profile, id) DO UPDATE SET
  ${COLUMNS.filter((c) => c !== "id").map((c) => `${c} = excluded.${c}`).join(", ")}`;

// Neuer Export: abgleichen, Stand hochsetzen, CSV als Sicherung aufheben.
export async function importBooks(db, profile, books, { file = "", csv = "", now = Date.now(), today = "" } = {}) {
  const rows = books.map((book, i) => cleanBook(book, i)).filter((row) => row.id);
  const { results: oldRows } = await db.prepare(`SELECT ${COLUMNS.join(", ")} FROM books WHERE profile = ?1`).bind(profile).all();
  const summary = compareBooks(oldRows, rows);
  const json = JSON.stringify(rows);
  const statements = [
    db.prepare(UPSERT).bind(profile, json, today || new Date(now).toISOString().slice(0, 10)),
    db.prepare("DELETE FROM books WHERE profile = ?1 AND id NOT IN (SELECT json_extract(value, '$.id') FROM json_each(?2))").bind(profile, json),
    db.prepare(`INSERT INTO book_updates (profile, updated, export_file, export_at, gdpr_until) VALUES (?1, ?2, ?3, ?2, '')
                ON CONFLICT (profile) DO UPDATE SET updated = ?2, export_file = ?3, export_at = ?2`).bind(profile, now, file.slice(0, 200)),
  ];
  if (csv && csv.length <= MAX_CSV) {
    statements.push(
      db.prepare("INSERT OR REPLACE INTO exports (profile, imported, file, csv) VALUES (?1, ?2, ?3, ?4)").bind(profile, now, file.slice(0, 200), csv),
      db.prepare(`DELETE FROM exports WHERE profile = ?1 AND imported NOT IN
                  (SELECT imported FROM exports WHERE profile = ?1 ORDER BY imported DESC LIMIT ${KEEP_EXPORTS})`).bind(profile),
    );
  }
  await db.batch(statements);   // all or nothing
  return { updated: now, count: rows.length, ...summary };
}

// Data copy (GDPR): replaces all reading sessions and progress of the profile.
export async function importGdpr(db, profile, data, now = Date.now()) {
  const sessions = (Array.isArray(data.sessions) ? data.sessions : []).map((s) => ({
    title: String(s.title || "").slice(0, 1000), start: day(s.start), end: day(s.end), state: String(s.state || "").slice(0, 40),
  })).filter((s) => s.title);
  const progress = (Array.isArray(data.progress) ? data.progress : []).map((p) => ({
    title: String(p.title || "").slice(0, 1000), at: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(p.at) ? p.at : "",
    percent: Number.isFinite(p.percent) ? p.percent : null, page: Number.isFinite(p.page) ? Math.round(p.page) : null,
  })).filter((p) => p.title && p.at && (p.percent !== null || p.page !== null));
  const until = day(data.until);
  await db.batch([
    db.prepare("DELETE FROM reading_sessions WHERE profile = ?1").bind(profile),
    db.prepare("DELETE FROM reading_progress WHERE profile = ?1").bind(profile),
    db.prepare(`INSERT INTO reading_sessions (profile, title, started, finished, state)
                SELECT ?1, json_extract(value, '$.title'), json_extract(value, '$.start'), json_extract(value, '$.end'), json_extract(value, '$.state')
                FROM json_each(?2)`).bind(profile, JSON.stringify(sessions)),
    db.prepare(`INSERT INTO reading_progress (profile, title, at, percent, page)
                SELECT ?1, json_extract(value, '$.title'), json_extract(value, '$.at'), json_extract(value, '$.percent'), json_extract(value, '$.page')
                FROM json_each(?2)`).bind(profile, JSON.stringify(progress)),
    db.prepare(`INSERT INTO book_updates (profile, updated, export_file, export_at, gdpr_until) VALUES (?1, ?2, '', 0, ?3)
                ON CONFLICT (profile) DO UPDATE SET updated = ?2, gdpr_until = ?3`).bind(profile, now, until),
  ]);
  return { updated: now, sessions: sessions.length, progress: progress.length };
}

function day(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : "";
}

// Everything for a profile, as the app needs it.
export async function readAll(db, profile) {
  const [updated, books, sessions, progress] = await Promise.all([
    db.prepare("SELECT updated, export_file, export_at, gdpr_until FROM book_updates WHERE profile = ?1").bind(profile).first(),
    db.prepare(`SELECT ${COLUMNS.join(", ")} FROM books WHERE profile = ?1 ORDER BY pos`).bind(profile).all(),
    db.prepare("SELECT title, started, finished, state FROM reading_sessions WHERE profile = ?1").bind(profile).all(),
    db.prepare("SELECT title, at, percent, page FROM reading_progress WHERE profile = ?1 ORDER BY at").bind(profile).all(),
  ]);
  return {
    updated: updated ? updated.updated : 0,
    exportFile: updated ? updated.export_file : "",
    exportAt: updated ? updated.export_at : 0,
    books: books.results.map(rowToBook),
    gdpr: updated && updated.gdpr_until ? {
      until: updated.gdpr_until,
      sessions: sessions.results.map((s) => ({ title: s.title, start: s.started, end: s.finished, state: s.state })),
      progress: progress.results.map((p) => {
        const entry = { title: p.title, at: p.at };
        if (p.percent !== null) entry.percent = p.percent;
        else entry.page = p.page;
        return entry;
      }),
    } : null,
  };
}

// Only the state (small): has anything changed since the last fetch?
export async function readUpdated(db, profile) {
  const row = await db.prepare("SELECT updated FROM book_updates WHERE profile = ?1").bind(profile).first();
  return row ? row.updated : 0;
}

// Remove the books or data copy of a profile (buttons under Daten & Import, delete profile).
export async function clear(db, profile, what, now = Date.now()) {
  const statements = [];
  if (what === "books" || what === "all") {
    statements.push(db.prepare("DELETE FROM books WHERE profile = ?1").bind(profile));
    statements.push(db.prepare("UPDATE book_updates SET export_file = '', export_at = 0 WHERE profile = ?1").bind(profile));
  }
  if (what === "gdpr" || what === "all") {
    statements.push(db.prepare("DELETE FROM reading_sessions WHERE profile = ?1").bind(profile));
    statements.push(db.prepare("DELETE FROM reading_progress WHERE profile = ?1").bind(profile));
    statements.push(db.prepare("UPDATE book_updates SET gdpr_until = '' WHERE profile = ?1").bind(profile));
  }
  if (what === "all") {
    statements.push(db.prepare("DELETE FROM exports WHERE profile = ?1").bind(profile));
    statements.push(db.prepare("DELETE FROM book_updates WHERE profile = ?1").bind(profile));
    statements.push(db.prepare("DELETE FROM book_tips WHERE sender = ?1 OR receiver = ?1").bind(profile));
    statements.push(db.prepare("DELETE FROM day_places WHERE profile = ?1").bind(profile));   // where you opened the app (server/day_places.js)
  } else {
    statements.push(db.prepare("UPDATE book_updates SET updated = ?2 WHERE profile = ?1").bind(profile, now));
  }
  await db.batch(statements);
  return { updated: what === "all" ? 0 : now };
}

// The kept exports (without content) and one of them for download.
export async function listExports(db, profile) {
  const { results } = await db.prepare("SELECT imported, file, length(csv) AS size FROM exports WHERE profile = ?1 ORDER BY imported DESC").bind(profile).all();
  return results;
}

export async function readExport(db, profile, imported) {
  return db.prepare("SELECT file, csv FROM exports WHERE profile = ?1 AND imported = ?2").bind(profile, imported).first();
}
