// Books from the Goodreads widgets, as one more source of each person's book data (since 4.10), next to the
// export and the GDPR copy. Every device that loads someone's widget (their own or a friend's) reports the list
// here; the server decides what is new, so all devices agree and a new phone does not start from zero.
//
// The widget has no read date. date = the day a device first saw the book on that shelf ("" = not fresh: it was
// there at the first look, or it stands below books seen earlier; stats/friends.js seenShelf). The app and the
// engine use it like the date of the own live shelf (stats/profile_books.js prepareBooks): it counts as read date
// until an export knows the book.
// The tables are created on first use, so an existing database needs no manual step.

import { markGone, seenShelf } from "../public/js/stats/friends.js";

export const KINDS = { "currently-reading": "started", read: "finished", "to-read": "added" };
export const MAX_ITEMS = 100;      // books per shelf and report
export const MAX_GONE = 200;       // books that left the shelves, kept per person so they are not new when they come back
export const RECENT = 10;          // only the newest this many of the "read" list can be fresh (ui/friends.js WIDGET_BOOKS)
const PROFILE = /^[a-z0-9-]{1,60}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export const TABLES = [
  `CREATE TABLE IF NOT EXISTS widget_books (
    profile    TEXT    NOT NULL,
    kind       TEXT    NOT NULL,
    review_id  TEXT    NOT NULL,
    data       TEXT    NOT NULL,
    updated    INTEGER NOT NULL,
    PRIMARY KEY (profile, kind, review_id))`,
  `CREATE TABLE IF NOT EXISTS widget_shelves (
    profile    TEXT    NOT NULL,
    kind       TEXT    NOT NULL,
    checked    INTEGER NOT NULL,
    PRIMARY KEY (profile, kind))`,
];

const ready = new WeakSet();
export async function ensureTables(db) {
  if (ready.has(db)) return;
  for (const sql of TABLES) await db.prepare(sql).run();
  ready.add(db);
}

const clean = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

// One parsed widget item from the app → only what we keep, checked
export function cleanItem(item) {
  const reviewId = clean(item && item.reviewId, 30);
  if (!/^\d+$/.test(reviewId)) return null;
  const rating = Number(item.rating);
  const date = DAY.test(String(item.date || "")) ? item.date : "";
  return {
    reviewId, title: clean(item.title, 300), shortTitle: clean(item.shortTitle, 300), author: clean(item.author, 200),
    cover: /^https:\/\//.test(String(item.cover || "")) ? clean(item.cover, 400) : "",
    rating: Number.isFinite(rating) && rating > 0 && rating <= 5 ? rating : null, review: clean(item.review, 2000), date,
  };
}

// → { profile: { "<kind>|<reviewId>": item } } (all profiles, or one)
export async function readWidget(db, profile = null) {
  await ensureTables(db);
  const { results } = profile
    ? await db.prepare("SELECT profile, kind, review_id, data FROM widget_books WHERE profile = ?1").bind(profile).all()
    : await db.prepare("SELECT profile, kind, review_id, data FROM widget_books").all();
  const all = {};
  for (const r of results || []) {
    let item;
    try { item = JSON.parse(r.data); } catch { continue; }
    (all[r.profile] ||= {})[`${r.kind}|${r.review_id}`] = item;
  }
  return all;
}

// When each shelf was last reported: → { profile: { started: ms, finished: ms, added: ms } }
export async function readChecks(db) {
  await ensureTables(db);
  const checks = {};
  for (const r of (await db.prepare("SELECT profile, kind, checked FROM widget_shelves").all()).results || []) {
    (checks[r.profile] ||= {})[r.kind] = r.checked;
  }
  return checks;
}

// A device reports one shelf as the widget shows it now (newest first).
// day: the device's today (its time zone); the server's day ± 1 is accepted, otherwise the server's day.
// → { items } = all books of that profile (every shelf), or { error }
export async function reportShelf(db, { profile, shelf, items, day }, now = Date.now()) {
  if (!PROFILE.test(String(profile || ""))) return { error: "Ungültiges Profil." };
  const kind = KINDS[shelf];
  if (!kind) return { error: "Unbekanntes Regal." };
  if (!Array.isArray(items)) return { error: "Keine Bücher." };
  const list = items.slice(0, MAX_ITEMS).map(cleanItem).filter(Boolean);
  const serverDay = new Date(now).toISOString().slice(0, 10);
  const near = (d) => DAY.test(String(d || "")) && Math.abs(Date.parse(d) - Date.parse(serverDay)) <= 864e5;
  const today = near(day) ? day : serverDay;
  await ensureTables(db);
  const stored = (await readWidget(db, profile))[profile] || {};
  const first = !(await db.prepare("SELECT 1 AS x FROM widget_shelves WHERE profile = ?1 AND kind = ?2").bind(profile, kind).first());
  const mine = Object.fromEntries(Object.entries(stored).filter(([, x]) => x.kind === kind));
  const { keys, changed } = seenShelf(mine, list, { kind, custom: shelf === "read", first, day: today, recentCount: RECENT });
  // the very first report of a shelf: a device that watched before 4.10 brings the days it saw (only fresh ones)
  if (first) for (const item of list) if (item.date && item.date <= today) mine[`${kind}|${item.reviewId}`].date = item.date;
  for (const [i, item] of list.entries()) Object.assign(mine[`${kind}|${item.reviewId}`], { position: i, author: item.author || mine[`${kind}|${item.reviewId}`].author || "" });
  markGone(mine, new Set(keys), now, MAX_GONE);
  const statements = [db.prepare("DELETE FROM widget_books WHERE profile = ?1 AND kind = ?2").bind(profile, kind)];
  for (const [key, item] of Object.entries(mine)) {
    statements.push(db.prepare("INSERT INTO widget_books (profile, kind, review_id, data, updated) VALUES (?1, ?2, ?3, ?4, ?5)")
      .bind(profile, kind, key.slice(kind.length + 1), JSON.stringify(item), now));
  }
  statements.push(db.prepare("INSERT OR REPLACE INTO widget_shelves (profile, kind, checked) VALUES (?1, ?2, ?3)").bind(profile, kind, now));
  await db.batch(statements);
  const others = Object.fromEntries(Object.entries(stored).filter(([, x]) => x.kind !== kind));
  return { items: { ...others, ...mine }, changed };
}
