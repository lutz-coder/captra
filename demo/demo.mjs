// The demo profile: about 160 well-known books with an invented reading history over the last 2½ years.
// Rebuilt every night (scripts/demo_reset.mjs, .github/workflows/demo.yml), so whatever visitors change is gone
// the next morning. The dates are counted back from "today", so the demo always looks current.
// Page counts and average ratings in books.tsv are rounded public figures, good enough for a demo.

import { readFileSync } from "node:fs";

import { importBooks } from "../server/books.js";
import { titleKey } from "../public/js/data/books.js";
import { writeEntries } from "../server/store.js";

export const DEMO_PROFILE = "demo";
const DAY = 24 * 60 * 60 * 1000;

// The same "random" numbers every time (mulberry32)
function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function readList(file = new URL("./books.tsv", import.meta.url)) {
  const [head, ...lines] = readFileSync(file, "utf8").trim().split("\n");
  const columns = head.split("\t");
  return lines.map((line) => Object.fromEntries(line.split("\t").map((v, i) => [columns[i], v])));
}

const REVIEWS = [
  "Konnte es kaum weglegen. Das Ende hat mich noch Tage beschäftigt.",
  "Sprachlich wunderschön, in der Mitte etwas lang.",
  "Hatte mehr erwartet, die Figuren blieben mir fremd.",
  "Eins der besten Bücher des Jahres für mich.",
  "Gut zum Abschalten, nicht mehr und nicht weniger.",
  "Hat mich überrascht. Ganz anders, als der Klappentext klingt.",
];

const day = (ms) => new Date(ms).toISOString().slice(0, 10);

// → books in the form the app sends to /api/books/import (js/data/books.js)
export function demoBooks(list, today = new Date()) {
  const now = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const rand = random(20261205);
  const order = list.map((b, i) => ({ b, i, r: rand() })).sort((x, y) => x.r - y.r);
  const reading = order.slice(0, 3);
  const toRead = order.slice(3, 23);
  const dnf = order.slice(23, 27);
  const read = order.slice(27);
  const books = [];
  const base = ({ b, i }) => ({
    id: `demo-${i + 1}`, title: b.title, author: b.author, year: Number(b.year), pages: Number(b.pages),
    avgRating: Number(b.avg), isbn: "", review: "", readCount: 0, rating: 0,
    binding: rand() < 0.18 ? "Audible Audio" : rand() < 0.5 ? "Paperback" : "Hardcover",
  });
  read.forEach((item, n) => {
    const daysAgo = Math.round(((n + 0.5) / read.length) * 900 + (rand() - 0.5) * 10) + 2;
    const finished = now - daysAgo * DAY;
    const rating = Math.max(1, Math.min(5, Math.round(item.b.avg - 0.9 + rand() * 1.6)));
    books.push({
      ...base(item), shelf: "read", rating, dateRead: day(finished), dateAdded: day(finished - Math.round(10 + rand() * 300) * DAY),
      readCount: rand() < 0.06 ? 2 : 1, review: rand() < 0.08 ? REVIEWS[Math.floor(rand() * REVIEWS.length)] : "",
    });
  });
  reading.forEach((item, n) => books.push({ ...base(item), shelf: "currently-reading", dateAdded: day(now - (3 + n * 6) * DAY) }));
  toRead.forEach((item) => books.push({ ...base(item), shelf: "to-read", dateAdded: day(now - Math.round(rand() * 600) * DAY) }));
  dnf.forEach((item) => books.push({ ...base(item), shelf: "did-not-finish", dateAdded: day(now - Math.round(30 + rand() * 500) * DAY) }));
  return books.map((b, pos) => ({ ...b, pos }));
}

// Tables with what visitors can change. Lookup caches (covers, book briefs …) and the engine's results stay.
const DEMO_GOAL = 52;

const VISITOR_TABLES = ["books", "reading_sessions", "reading_progress", "book_updates", "exports", "entries"];

// Settings of the demo: a reading goal (so the goal ring is filled), start dates for the books being read (so
// "Currently reading" shows since when and where you should be by now) and one entered reading state.
export function demoSettings(books, today = new Date()) {
  const reading = books.filter((b) => b.shelf === "currently-reading");
  const started_seen = Object.fromEntries(reading.map((b) => [titleKey(b.title), b.dateAdded]));
  const own_progress = {};
  const first = reading.find((b) => b.pages);
  if (first) {
    const yesterday = day(today.getTime() - DAY);
    own_progress[titleKey(first.title)] = [[yesterday, Math.round(first.pages * 0.4), "page"]];
  }
  return { goal: DEMO_GOAL, goal_year: today.getFullYear(), started_seen, own_progress };
}

export async function resetDemo(db, { today = new Date(), list = readList() } = {}) {
  await db.batch(VISITOR_TABLES.map((table) => db.prepare(`DELETE FROM ${table}`)));
  const books = demoBooks(list, today);
  await importBooks(db, DEMO_PROFILE, books, { file: "demo.csv", now: today.getTime(), today: day(today.getTime()) });
  const t = today.getTime();
  await writeEntries(db, [
    { key: "lesestatistik_profiles", value: JSON.stringify([{ id: DEMO_PROFILE, name: "Demo", last_used: day(t), emails: [] }]), t },
    // a reading goal, so the goal ring on the overview is filled (a book a week)
    { key: `p:${DEMO_PROFILE}:goodreads_settings`, value: JSON.stringify(demoSettings(books, today)), t },
  ], t);
  return books.length;
}
