// The Goodreads "Updates" widget (since 4.14): what a person did on Goodreads lately (the newest 10 updates).
// Unlike the shelf widgets it is a page in an iframe, so the browser cannot read it: the server fetches it.
// Goodreads shows only the newest updates, so the server remembers every entry it saw (table goodreads_updates).
//
// What the app takes from it (ui/goodreads_updates.js into the own synced settings; for the other profiles
// stats/profile_books.js when their books are prepared):
//   "is currently reading" → start day, "finished reading" / "rated a book" → read day,
//   "is on page X of Y" / "X% done" → reading progress (your own captra entry of that day wins).
// What the server does with it (here): "A liked B's status update/review" between two captra people
// becomes a captra like on B's book, once, when the entry is first seen.
//
// Fetched for every profile with a Goodreads id when a device opens the app or presses "Aktualisieren",
// at most every REFRESH_MINUTES per profile. If Goodreads does not answer the server, the error is stored and
// shown in the settings; nothing else changes. The tables are created on first use.

import { titleKey } from "../public/js/data/books.js";
import { decodeEntities, stripTags } from "../public/js/data/text.js";
import { PROFILES_KEY } from "./permissions.js";
import { addReaction } from "./reactions.js";
import { readEntry } from "./store.js";
import { ensureTables as ensureWidgetTables } from "./widget_books.js";

export const REFRESH_MINUTES = 30;
export const FORCE_MINUTES = 5;        // "Aktualisieren"
export const MAX_FETCHES = 8;          // Goodreads requests per call (Cloudflare allows ~50 subrequests)
export const KEEP = 300;               // entries kept per profile
export const NUM_UPDATES = 10;         // the most the widget shows
export const widgetUrl = (id) => `https://www.goodreads.com/widgets/user_update_widget?num_updates=${NUM_UPDATES}&user=${id}`;

export const TABLES = [
  `CREATE TABLE IF NOT EXISTS goodreads_updates (
    profile  TEXT    NOT NULL,
    id       TEXT    NOT NULL,
    day      TEXT    NOT NULL,
    data     TEXT    NOT NULL,
    created  INTEGER NOT NULL,
    PRIMARY KEY (profile, id))`,
  `CREATE TABLE IF NOT EXISTS goodreads_update_checks (
    profile  TEXT    PRIMARY KEY,
    checked  INTEGER NOT NULL,
    ok       INTEGER NOT NULL,
    error    TEXT    NOT NULL DEFAULT '')`,
];

const ready = new WeakSet();
export async function ensureTables(db) {
  if (ready.has(db)) return;
  for (const sql of TABLES) await db.prepare(sql).run();
  ready.add(db);
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

// Tags become spaces so words from neighbouring elements do not run together
const plain = (html) => decodeEntities(stripTags(String(html || "").replace(/<[^<>]*>/g, " "))).replace(/\s+/g, " ").trim();
const pad = (n) => String(n).padStart(2, "0");

// "December 08" has no year: the latest such day that is not after tomorrow (time zones)
export function dayOf(text, today) {
  const m = /^([A-Za-z]+)\s+(\d{1,2})(?:,\s*(\d{4}))?$/.exec(String(text || "").trim());
  if (!m) return "";
  const month = MONTHS.indexOf(m[1].toLowerCase());
  if (month < 0) return "";
  if (m[3]) return `${m[3]}-${pad(month + 1)}-${pad(Number(m[2]))}`;
  const limit = new Date(Date.parse(today) + 864e5).toISOString().slice(0, 10);
  let year = Number(today.slice(0, 4));
  let day = `${year}-${pad(month + 1)}-${pad(Number(m[2]))}`;
  if (day > limit) day = `${year - 1}-${pad(month + 1)}-${pad(Number(m[2]))}`;
  return day;
}

// Stars as the widget draws them: five spans "readOnlyStar full | threeQuarter | half | quarter | empty"
function starsOf(html) {
  const value = { full: 1, threeQuarter: 0.75, half: 0.5, quarter: 0.25, empty: 0 };
  let stars = 0;
  let found = false;
  for (const m of html.matchAll(/readOnlyStar (full|threeQuarter|half|quarter|empty)\b/g)) {
    found = true;
    stars += value[m[1]];
  }
  return found && stars > 0 ? stars : null;
}

// The first book link with text: { bookId, title }
function bookOf(html) {
  for (const m of html.matchAll(/<a\b[^>]*href="(?:https?:\/\/www\.goodreads\.com)?\/book\/show\/(\d+)[^"]*"[^>]*>([^<]+)<\/a>/g)) {
    const title = decodeEntities(m[2]).trim().replace(/:$/, "");
    if (title) return { bookId: m[1], title };
  }
  return { bookId: "", title: "" };
}

function authorOf(html) {
  const a = /class="authorName"[^>]*>([^<]+)</.exec(html);
  if (a) return decodeEntities(a[1]).trim();
  const alt = /alt="[^"]* by ([^"]+)"/.exec(html);
  return alt ? decodeEntities(alt[1]).trim() : "";
}

// What a status says. → { kind, page?, pages?, percent? } or null
function statusOf(text) {
  let m = /is on page (\d+) of (\d+)/.exec(text);
  if (m) return { kind: "page", page: Number(m[1]), pages: Number(m[2]) };
  m = /(\d{1,3})% done/.exec(text);
  if (m) return { kind: "percent", percent: Math.min(100, Number(m[1])) };
  if (/finished reading/.test(text)) return { kind: "finished" };
  if (/is currently reading|started reading/.test(text)) return { kind: "started" };
  if (/wants to read/.test(text)) return { kind: "added" };
  if (/rated a book|reviewed/.test(text)) return { kind: "rated" };
  return null;
}

const LIKED = /<strong>\s*<a[^>]*href="\/user\/show\/(\d+)[^"]*"[^>]*>[^<]*<\/a>\s*<\/strong>\s*liked\s*<a[^>]*href="\/(user_status\/show|read_statuses|review\/show)\/(\d+)"[^>]*>([^<]*)<\/a>/;

// The widget's HTML → entries, newest first:
//   { id, day, who (Goodreads id of the person it is about), kind: page|percent|started|finished|rated|added,
//     bookId, title, author, page, pages, percent, rating, reviewId, review,
//     likedBy (Goodreads id of who liked it, for liked updates of others), ownerName }
// user: the widget's own Goodreads id. Entries the parser does not understand are left out.
export function parseUpdates(html, user, today) {
  const out = [];
  let day = "";
  for (const block of String(html || "").split(/<div class="update\b[^"]*"/).slice(1)) {
    const header = /^[^<]*>\s*<p>([^<]+)<\/p>/.exec(block);
    if (header) day = dayOf(decodeEntities(header[1]), today) || day;
    const liked = LIKED.exec(block);
    let entry;
    if (liked) {
      const after = block.split(/updateBodyAfterImage/)[1] || "";
      const owner = /\/user\/show\/(\d+)/.exec(after);
      const review = liked[2] === "review/show";
      const status = review ? { kind: "finished" } : statusOf(plain(after));
      if (!status) continue;
      const { bookId, title } = bookOf(review ? block : after);
      const name = /^(.+?)[’']s\b/.exec(decodeEntities(liked[4]).trim());
      entry = {
        id: `like:${liked[2].split("/")[0]}:${liked[3]}`, day, who: owner ? owner[1] : "", ownerName: name ? name[1] : "",
        likedBy: liked[1], ...status, bookId, title, author: authorOf(review ? block : after),
        reviewId: review ? liked[3] : "",
      };
    } else {
      const status = statusOf(plain(block.split(/<a class="bookTitle"/)[0]));
      if (!status) continue;
      const { bookId, title } = bookOf(block);
      if (!bookId) continue;
      const reviewId = (/freeTextContainerreview(\d+)/.exec(block) || /reviewTextContainer(\d+)/.exec(block) || [])[1] || "";
      const text = /freeTextContainerreview\d+"[^>]*>([\s\S]*?)<\/span>/.exec(block);
      const value = status.kind === "page" ? status.page : status.kind === "percent" ? status.percent : "";
      entry = {
        id: `${status.kind}:${bookId}:${day}${value === "" ? "" : `:${value}`}`, day, who: String(user), ...status, bookId, title,
        author: authorOf(block), rating: status.kind === "rated" ? starsOf(block) : null, reviewId,
        review: text ? plain(text[1].replace(/<br\s*\/?>/gi, "\n")) : "",
      };
    }
    if (entry.day && entry.title) out.push(entry);
  }
  return out;
}

// The target of a captra reaction for a Goodreads event (stats/reactions.js targetOf)
export function targetFor(entry) {
  const kind = entry.kind === "added" ? "added" : ["finished", "rated"].includes(entry.kind) ? "finished" : "started";
  return `${kind}|${titleKey(entry.title)}`;
}

// Every profile with a Goodreads id: [{ profile, name, goodreadsId }]
export async function goodreadsProfiles(db) {
  let rows = [];
  try { rows = JSON.parse((await readEntry(db, PROFILES_KEY)) || "[]"); } catch { rows = []; }
  const out = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || !/^[a-z0-9-]{1,60}$/.test(String(row.id || ""))) continue;
    let settings = {};
    try { settings = JSON.parse((await readEntry(db, `p:${row.id}:goodreads_settings`)) || "{}") || {}; } catch { settings = {}; }
    const id = String(settings.goodreads_id || "");
    if (/^\d+$/.test(id)) out.push({ profile: row.id, name: String(row.name || ""), goodreadsId: id });
  }
  return out;
}

// → { profile: [entries newest first] }, { profile: { checked, ok, error } }
export async function readUpdates(db) {
  await ensureTables(db);
  const { results } = await db.prepare("SELECT profile, data FROM goodreads_updates ORDER BY day DESC, created DESC").all();
  const updates = {};
  for (const r of results || []) {
    try { (updates[r.profile] ||= []).push(JSON.parse(r.data)); } catch { /* skip */ }
  }
  const checks = {};
  for (const r of (await db.prepare("SELECT profile, checked, ok, error FROM goodreads_update_checks").all()).results || []) {
    checks[r.profile] = { checked: r.checked, ok: Boolean(r.ok), error: r.error || "" };
  }
  return { updates, checks };
}

// Who a liked update belongs to: the Goodreads id in it, else the review (a book on their read shelf,
// server/widget_books.js), else the name (whole, or a first name only one person has). → profile or ""
async function ownerProfile(db, entry, people) {
  const byId = people.find((p) => entry.who && p.goodreadsId === entry.who);
  if (byId) return byId.profile;
  if (entry.reviewId) {
    await ensureWidgetTables(db);
    const row = await db.prepare("SELECT profile FROM widget_books WHERE review_id = ?1").bind(entry.reviewId).first();
    if (row) return row.profile;
  }
  const norm = (s) => String(s || "").trim().toLocaleLowerCase("de");
  const first = (s) => norm(s).split(/\s+/)[0];
  if (!entry.ownerName) return "";
  const whole = people.filter((p) => norm(p.name) === norm(entry.ownerName));
  const byName = whole.length ? whole : people.filter((p) => first(p.name) === first(entry.ownerName));
  return byName.length === 1 ? byName[0].profile : "";
}

// Stores new entries of one profile and turns new likes between captra people into captra likes.
// → { added, likes }
export async function storeUpdates(db, person, entries, people, now = Date.now()) {
  await ensureTables(db);
  const { results } = await db.prepare("SELECT id FROM goodreads_updates WHERE profile = ?1").bind(person.profile).all();
  const known = new Set((results || []).map((r) => r.id));
  const fresh = entries.filter((e) => !known.has(e.id));
  let likes = 0;
  for (const e of fresh) {
    if (!e.likedBy) continue;
    const owner = await ownerProfile(db, e, people);
    if (!owner || owner === person.profile) continue;
    await addReaction(db, { owner, target: targetFor(e), title: e.title.slice(0, 200), author: person.profile, kind: "like", text: "" }, now);
    likes += 1;
  }
  if (fresh.length) {
    await db.batch(fresh.map((e) => db.prepare("INSERT OR IGNORE INTO goodreads_updates (profile, id, day, data, created) VALUES (?1, ?2, ?3, ?4, ?5)")
      .bind(person.profile, e.id, e.day, JSON.stringify(e), now)));
    await db.prepare(`DELETE FROM goodreads_updates WHERE profile = ?1 AND id NOT IN
      (SELECT id FROM goodreads_updates WHERE profile = ?1 ORDER BY day DESC, created DESC LIMIT ?2)`).bind(person.profile, KEEP).run();
  }
  return { added: fresh.length, likes };
}

async function check(db, profile, ok, error, now) {
  await db.prepare("INSERT OR REPLACE INTO goodreads_update_checks (profile, checked, ok, error) VALUES (?1, ?2, ?3, ?4)")
    .bind(profile, now, ok ? 1 : 0, String(error || "").slice(0, 200)).run();
}

// Fetches the widget of every profile whose last look is older than the pause (own profile first).
// fetchHtml(url) → text (throws on failure). quiet (engine at night): a failure is only counted, the last look of the
// website stays in the checks (Goodreads may not answer the computers of GitHub). → { fetched, added, likes, errors }
export async function refreshUpdates(db, { fetchHtml, first = "", force = false, today, now = Date.now(), quiet = false }) {
  await ensureTables(db);
  const people = await goodreadsProfiles(db);
  const { checks } = await readUpdates(db);
  const pause = (force ? FORCE_MINUTES : REFRESH_MINUTES) * 60_000;
  const due = people.filter((p) => !checks[p.profile] || now - checks[p.profile].checked >= pause)
    .sort((a, b) => (b.profile === first) - (a.profile === first));
  const result = { fetched: 0, added: 0, likes: 0, errors: 0 };
  for (const person of due.slice(0, MAX_FETCHES)) {
    result.fetched += 1;
    let html;
    try {
      html = await fetchHtml(widgetUrl(person.goodreadsId));
    } catch (error) {
      result.errors += 1;
      if (!quiet) await check(db, person.profile, false, error.message, now);
      continue;
    }
    if (!/gr_reviews_widget|class="update/.test(html)) {
      result.errors += 1;
      if (!quiet) await check(db, person.profile, false, "unknown widget format", now);
      continue;
    }
    const stored = await storeUpdates(db, person, parseUpdates(html, person.goodreadsId, today), people, now);
    result.added += stored.added;
    result.likes += stored.likes;
    await check(db, person.profile, true, "", now);
  }
  return result;
}

// The real fetch (Cloudflare). Goodreads answers with the iframe page.
export async function fetchWidget(url, fetchFn = fetch) {
  const response = await fetchFn(url, { headers: { "User-Agent": "Mozilla/5.0 (compatible; captra)", Accept: "text/html" }, redirect: "follow" });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return await response.text();
}
