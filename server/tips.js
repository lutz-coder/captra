// Books recommended to a person (since 4.34): "Empfehlen" in the book window. Who gets one sees it on the overview
// and in "Neuigkeiten" and answers "Will ich lesen" or "Nein danke" (ui/tips.js).
//
// Only to people who follow you, checked here with their settings. The one who recommended never learns the answer:
// listTips leaves it out. The same book goes to the same person once.
// The table is created on first use, so an existing database needs no manual step.

import { appKey } from "../public/js/stats/app_books.js";
import { followedIds, thereBefore } from "../public/js/stats/follow.js";
import { SETTINGS_KEY } from "../public/js/stats/public_settings.js";
import { PROFILES_KEY } from "./permissions.js";
import { readEntry } from "./store.js";

export const MAX_NOTE = 300;
export const MAX_PEOPLE = 20;
export const MAX_PER_DAY = 40;    // tips one person sends
export const MAX_LIST = 200;      // newest tips sent to the app, each way
export const ANSWERS = ["saved", "no"];

export const TABLES = [
  `CREATE TABLE IF NOT EXISTS book_tips (
    id       TEXT    PRIMARY KEY,
    sender   TEXT    NOT NULL,
    receiver TEXT    NOT NULL,
    book     TEXT    NOT NULL,
    title    TEXT    NOT NULL,
    author   TEXT    NOT NULL DEFAULT '',
    year     INTEGER NOT NULL DEFAULT 0,
    pages    INTEGER NOT NULL DEFAULT 0,
    isbn     TEXT    NOT NULL DEFAULT '',
    image    TEXT    NOT NULL DEFAULT '',
    note     TEXT    NOT NULL DEFAULT '',
    answer   TEXT    NOT NULL DEFAULT '',
    created  INTEGER NOT NULL)`,
  "CREATE INDEX IF NOT EXISTS book_tips_receiver ON book_tips (receiver, created)",
  "CREATE INDEX IF NOT EXISTS book_tips_sender ON book_tips (sender, created)",
  "CREATE UNIQUE INDEX IF NOT EXISTS book_tips_once ON book_tips (sender, receiver, book)",
];

const ready = new WeakSet();
export async function ensureTables(db) {
  if (ready.has(db)) return;
  for (const sql of TABLES) await db.prepare(sql).run();
  ready.add(db);
}

const clean = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const whole = (value) => (Number.isInteger(value) ? value : 0);

// Checks a new tip. → { book, to, note } or { error }
export function checkTip({ as, to, book, note }) {
  const people = [...new Set(Array.isArray(to) ? to.map(String) : [])].filter((id) => id !== as);
  if (!people.length || people.length > MAX_PEOPLE) return { error: "Niemand ausgewählt." };
  const title = clean(book && book.title, 300);
  if (!title) return { error: "Das Buch fehlt." };
  const image = clean(book.image, 500);
  const author = clean(book.author, 200);
  return { to: people, note: clean(note, MAX_NOTE), book: { key: appKey(title, author), title, author, year: whole(book.year), pages: whole(book.pages),
    isbn: clean(book.isbn, 20), image: /^https:\/\//.test(image) ? image : "" } };
}

const parse = (text, empty) => { try { return JSON.parse(text || "") || empty; } catch { return empty; } };

// The ids of the profiles that follow this one
export async function followersOf(db, profile) {
  const ids = parse(await readEntry(db, PROFILES_KEY), []).map((p) => p.id);
  const people = [];
  for (const id of ids) people.push({ id, following: parse(await readEntry(db, `p:${id}:${SETTINGS_KEY}`), {}).following ?? null });
  const before = thereBefore(people);
  return people.filter((p) => followedIds(p.following, ids, p.id, before).includes(profile)).map((p) => p.id);
}

// → how many were sent, or an error
export async function sendTips(db, sender, { to, book, note }, now = Date.now()) {
  await ensureTables(db);
  const followers = await followersOf(db, sender);
  if (!to.every((id) => followers.includes(id))) return { error: "Das geht nur bei Leuten, die dir folgen." };
  const { n } = await db.prepare("SELECT COUNT(*) AS n FROM book_tips WHERE sender = ?1 AND created > ?2").bind(sender, now - 864e5).first();
  if (n + to.length > MAX_PER_DAY) return { error: "Für heute sind es genug Empfehlungen." };
  await db.batch(to.map((receiver) => db.prepare(`INSERT OR IGNORE INTO book_tips (id, sender, receiver, book, title, author, year, pages, isbn, image, note, created)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)`)
    .bind(crypto.randomUUID(), sender, receiver, book.key, book.title, book.author, book.year, book.pages, book.isbn, book.image, note, now)));
  return { sent: to.length };
}

// → { received: with your answers, sent: without theirs }, newest first
export async function listTips(db, profile) {
  await ensureTables(db);
  const columns = "id, sender, receiver, book, title, author, year, pages, isbn, image, note, created";
  const received = await db.prepare(`SELECT ${columns}, answer FROM book_tips WHERE receiver = ?1 ORDER BY created DESC LIMIT ?2`).bind(profile, MAX_LIST).all();
  const sent = await db.prepare(`SELECT ${columns} FROM book_tips WHERE sender = ?1 ORDER BY created DESC LIMIT ?2`).bind(profile, MAX_LIST).all();
  return { received: received.results || [], sent: sent.results || [] };
}

// Only the person who got it answers. → true when there was such a tip
export async function answerTip(db, profile, id, answer) {
  await ensureTables(db);
  const row = await db.prepare("SELECT id FROM book_tips WHERE id = ?1 AND receiver = ?2").bind(String(id || ""), profile).first();
  if (!row) return false;
  await db.prepare("UPDATE book_tips SET answer = ?2 WHERE id = ?1").bind(row.id, answer).run();
  return true;
}
