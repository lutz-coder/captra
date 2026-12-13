// Works and book stock.
//
// Work: a book regardless of language and edition. "Ein wenig Leben" and "A Little Life" are the same work.
// Key of the work = original title|last name (simplified as for the suggestions). The titles in all languages
// are in the table werke (server/briefs.js fills it). With it the engine recognises a book also in
// another language, e.g. when a friend read a book in English and you know it in German.
//
// Book stock (the app should simply know many more books): every night books are added that can be
// suggested, with brief, book DNA and Hardcover. So new profiles hardly need any lookups,
// and the lanes (engine/python/wege.py) have enough choice. Where from:
//   - THEMEN: the AI names books for a topic (classics, prize winners, non-fiction …), two topics per night,
//     in turn. That way classics outside the Goodreads list come in too.
//   - Hardcover: what is read a lot there right now (brand-new books too), with rating, without an extra search.
//   - Open Library: what its readers looked up and shelved most this month (trending, no key, one request per
//     night). The New York Times closed its Books API in December 2026, so there are no bestseller lists.
// Your friends' books are not needed here: they are already in their profiles.
// The old pool (rec_pool) stays as it is.

import { candidateKey } from "../public/js/stats/recommend.js";
import { hardcoverQuery, hardcoverTrending } from "./hardcover.js";
import { ask, hasAi } from "./llm.js";

export const workKey = (title, author) => candidateKey(title, author);
export const lastNameKey = (author) => candidateKey("x", author).split("|")[1];

export const TOPICS_PER_NIGHT = 2;
export const PER_TOPIC = 30;
const HARDCOVER_NEW = 40;   // this many much-read books from Hardcover per night
export const OPENLIBRARY_SOURCE = "Vorrat: Gerade gefragt (Open Library)";
export const NEW_POPULAR_SOURCE = "Vorrat: Neu und beliebt (Hardcover)";
export const MOST_READ_SOURCE = "Vorrat: Meistgelesen (Hardcover)";
const OPENLIBRARY_NEW = 40;   // at most this many new books from Open Library per night

// [name, description for the AI, classic?]
export const TOPICS = [
  ["Klassiker 19. Jahrhundert", "Klassiker der Weltliteratur aus dem 19. Jahrhundert, die man gelesen haben sollte", true],
  ["Klassiker der Moderne", "Klassiker der Weltliteratur von 1900 bis 1950", true],
  ["Klassiker 1950–1990", "wichtige Romane von 1950 bis 1990, die als moderne Klassiker gelten", true],
  ["Moderne Klassiker seit 1990", "Romane seit 1990, die schon heute als Klassiker gelten", true],
  ["Deutschsprachige Klassiker", "deutschsprachige Klassiker (Romane, Erzählungen, Dramen), die man gelesen haben sollte", true],
  ["Ältere Klassiker", "Klassiker vor 1800 (Antike, Mittelalter, Renaissance, Aufklärung), die heute noch gut lesbar sind", true],
  ["Nobelpreis", "das bekannteste und zugänglichste Werk von Literaturnobelpreisträger:innen", true],
  ["Kinder- und Jugendbuchklassiker", "Kinder- und Jugendbuchklassiker, die auch Erwachsene gern lesen", true],
  ["Sachbuch-Klassiker", "Sachbuch-Klassiker über Gesellschaft, Politik, Philosophie und Geschichte, die man kennen sollte", true],
  ["Feministische Klassiker", "Klassiker feministischer Literatur (Romane und Sachbücher)", true],
  ["Science-Fiction-Klassiker", "Science-Fiction-Klassiker und Gewinner von Hugo- oder Nebula-Award", true],
  ["Fantasy-Klassiker", "Fantasy-Klassiker und moderne Fantasy, die man kennen sollte", true],
  ["Krimi-Klassiker", "Krimi- und Thriller-Klassiker", true],
  ["Graphic Novels", "Graphic Novels und Comics, die man gelesen haben sollte", true],
  ["Theaterstücke", "Dramen und Theaterstücke, die man gelesen haben sollte", true],
  ["Booker Prize", "Gewinner:innen und Finalist:innen des Booker Prize der letzten 30 Jahre", false],
  ["International Booker", "übersetzte Weltliteratur: Gewinner:innen und Finalist:innen des International Booker Prize", false],
  ["Pulitzer", "Gewinner:innen des Pulitzer-Preises für Fiction der letzten 40 Jahre", false],
  ["Deutscher Buchpreis", "Gewinner:innen und Shortlist des Deutschen Buchpreises und des Preises der Leipziger Buchmesse", false],
  ["Lateinamerika", "wichtige Romane aus Lateinamerika", false],
  ["Afrika", "wichtige Bücher aus Afrika und der afrikanischen Diaspora", false],
  ["Asien", "wichtige Bücher aus Asien (Japan, Korea, China, Indien und mehr)", false],
  ["Osteuropa", "wichtige Bücher aus Osteuropa und Russland", false],
  ["Queere Literatur", "queere Literatur, die man kennen sollte", false],
  ["Natur und Wissenschaft", "erfolgreiche, gut lesbare Sachbücher über Natur und Wissenschaft", false],
  ["Neu und gelobt", "Romane und Sachbücher der letzten zwei Jahre, die bei Kritik und Leser:innen besonders gut ankamen", false],
];

export const TABLES = [
  `CREATE TABLE IF NOT EXISTS catalog (
    key      TEXT    PRIMARY KEY,
    title    TEXT    NOT NULL,
    author   TEXT    NOT NULL,
    year     INTEGER NOT NULL,
    source   TEXT    NOT NULL,
    created INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS catalog_topics (
    topic   TEXT    PRIMARY KEY,
    asked INTEGER NOT NULL)`,
  // what Hardcover and Open Library named as read a lot, and when last: "k:<catalog key>" or "hc:<Hardcover id>"
  `CREATE TABLE IF NOT EXISTS catalog_trending (
    id   TEXT    PRIMARY KEY,
    seen INTEGER NOT NULL)`,
];

export const TRENDING_DAYS = 30;   // a book counts as "read a lot right now" this many days after it was last named

export async function ensureTables(db) {
  for (const sql of TABLES) await db.prepare(sql).run();
}

export const sourceTopic = (name) => `Vorrat: ${name}`;
export const isClassicSource = (source) => TOPICS.some(([name, , classic]) => classic && source === sourceTopic(name));

export function catalogPrompt(description, exclude = []) {
  return [
    { role: "system", content: "Du bist eine erfahrene Buchhändlerin mit sehr breitem Literaturwissen. Du nennst nur Bücher, die es wirklich gibt. Du antwortest nur mit JSON." },
    { role: "user", content: `Nenne ${PER_TOPIC} Bücher: ${description}.
Mische bekannte und weniger bekannte, verschiedene Länder, höchstens zwei Bücher pro Autor:in.
${exclude.length ? `Diese stehen schon auf der Liste, nenne andere: ${exclude.join("; ")}\n` : ""}
Antworte nur mit einem JSON-Array: [{"o": "Originaltitel", "de": "deutscher Titel oder \\"\\"", "a": "Vor- und Nachname in lateinischer Schrift", "j": Jahr der Erstausgabe}]` },
  ];
}

// Tolerant parsing: cut-off answers are read object by
// object, and spelled-out keys count too (title/original/author/year, Titel/Autor/Jahr).
const pick = (x, keys) => { for (const k of keys) if (x && x[k] !== undefined && x[k] !== null) return x[k]; return undefined; };
function catalogItems(raw) {
  const start = raw.indexOf("[");
  const end = raw.lastIndexOf("]");
  if (start >= 0 && end > start) {
    try {
      const items = JSON.parse(raw.slice(start, end + 1));
      if (Array.isArray(items)) return items;
    } catch { /* further down object by object */ }
  }
  // single {...} without nested brackets (answer cut off or with text in between)
  return (raw.match(/\{[^{}]*\}/g) || []).map((part) => { try { return JSON.parse(part); } catch { return null; } }).filter(Boolean);
}

export function parseCatalog(text, thisYear = new Date().getFullYear()) {
  const str = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  return catalogItems(String(text || "")).map((x) => {
    const original = str(pick(x, ["o", "original", "original_title", "originaltitel", "title_original", "title", "titel"]), 200);
    const de = str(pick(x, ["de", "german", "deutsch", "title_de", "titel_de"]), 200);
    const author = str(pick(x, ["a", "author", "autor", "autorin"]), 120);
    const year = Math.round(Number(pick(x, ["j", "year", "jahr"])));
    // Display title: German if there is a German edition (the search later uses the original title)
    return { title: de || original, original, author, year: year && year <= thisYear ? year : 0 };
  }).filter((b) => b.title && b.author).slice(0, PER_TOPIC);
}

// Which topics are due today? Those not asked for the longest time (never asked ones first).
export async function nextThemes(db, count = TOPICS_PER_NIGHT) {
  const { results } = await db.prepare("SELECT topic, asked FROM catalog_topics").all();
  const asked = new Map((results || []).map((r) => [r.topic, r.asked]));
  return [...TOPICS].sort((a, b) => (asked.get(a[0]) || 0) - (asked.get(b[0]) || 0)).slice(0, count);
}

export async function readCatalog(db) {
  await ensureTables(db);
  const { results } = await db.prepare("SELECT key, title, author, year, source, created FROM catalog ORDER BY created").all();
  return (results || []).map((r) => ({ key: r.key, title: r.title, author: r.author, year: r.year || null, source: r.source, created: r.created }));
}

// Remember every book a trending list named tonight (not only the new ones): the lanes give their bonus only to
// books named in the last TRENDING_DAYS, also when the book came into the stock by another topic.
export async function markTrending(db, books, now) {
  const ids = new Set();
  for (const b of books) {
    ids.add(`k:${candidateKey(b.title, b.author)}`);
    if (b.hc && b.hc.id > 0) ids.add(`hc:${b.hc.id}`);
  }
  const list = [...ids];
  for (let i = 0; i < list.length; i += 100) {
    await db.batch(list.slice(i, i + 100).map((id) => db.prepare("INSERT OR REPLACE INTO catalog_trending (id, seen) VALUES (?, ?)").bind(id, now)));
  }
  return list.length;
}

// → { keys: Set(catalog keys), ids: Set(Hardcover ids) } named as trending in the last TRENDING_DAYS
export async function readTrending(db, now = Date.now()) {
  await ensureTables(db);
  const { results } = await db.prepare("SELECT id FROM catalog_trending WHERE seen >= ?").bind(now - TRENDING_DAYS * 864e5).all();
  const keys = new Set(), ids = new Set();
  for (const { id } of results || []) {
    if (id.startsWith("k:")) keys.add(id.slice(2));
    else if (id.startsWith("hc:")) ids.add(Number(id.slice(3)));
  }
  return { keys, ids };
}

// trending → (candidate) => true when it was named as read a lot lately (by key or by its Hardcover id)
export const isTrending = (trending) => (c) => Boolean(trending && (trending.keys.has(c.key)
  || (c.hc && c.hc.id > 0 && trending.ids.has(Number(c.hc.id)))));

async function insert(db, books, source, now) {
  if (!books.length) return 0;
  // the rows each insert added (meta.changes), not COUNT(*) before and after: that reads the whole catalog twice
  const results = await db.batch(books.map((b) => db.prepare("INSERT OR IGNORE INTO catalog (key, title, author, year, source, created) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(candidateKey(b.title, b.author), b.title, b.author, b.year || 0, b.source || source, now)));
  return (results || []).reduce((n, r) => n + (Number(r && r.meta && r.meta.changes) || 0), 0);
}

// Books for a topic from the AI. Original titles go straight into book_facts (then the Hardcover search knows them).
async function seedTheme(env, [name, description], { now, chatFn, fetchFn }) {
  const db = env.DB;
  const { results } = await db.prepare("SELECT title FROM catalog WHERE source = ? ORDER BY created DESC LIMIT 80").bind(sourceTopic(name)).all();
  const { text, provider } = await chatFn(env, catalogPrompt(description, (results || []).map((r) => r.title)), { fetchFn, temperature: 0.4, maxTokens: 3500 });
  const books = parseCatalog(text, new Date(now).getUTCFullYear());
  const added = await insert(db, books, sourceTopic(name), now);
  // Mark a topic as done only when the AI also named books (otherwise again tomorrow)
  if (books.length) await db.prepare("INSERT OR REPLACE INTO catalog_topics (topic, asked) VALUES (?, ?)").bind(name, now).run();
  const result = { name, named: books.length, added, provider: provider || "" };
  if (!books.length) result.error = `Antwort nicht verstanden: „${String(text || "").replace(/\s+/g, " ").slice(0, 120)}“`;
  return result;
}

// What is read a lot on Hardcover right now, with rating (saves the title search later)
const TRENDING_BOOKS = `query Stock($ids: [Int!]) {
  books(where: {id: {_in: $ids}}) { id title slug rating ratings_count users_count release_year pages contributions { contribution author { name } } }
}`;

// The writer, not the illustrator or translator ("Tress of the Emerald Sea" came as by Howard Lyon, the
// illustrator): Hardcover leaves contribution empty for authors and names the other roles.
export function mainAuthor(contributions) {
  const list = (Array.isArray(contributions) ? contributions : []).filter((c) => c && c.author && c.author.name);
  const writer = list.find((c) => !c.contribution || /^author$/i.test(String(c.contribution).trim()));
  return (writer || list[0] || {}).author || null;
}

export function trendingBooks(data, thisYear) {
  const number = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  return ((data && data.books) || []).map((b) => {
    const author = mainAuthor(b.contributions);
    const year = Math.round(number(b.release_year));
    return {
      title: String(b.title || "").trim(), author: author ? author.name : "", year: year <= thisYear ? year : 0,
      source: year >= thisYear - 1 ? "Vorrat: Neu und viel gelesen (Hardcover)" : "Vorrat: Gerade viel gelesen (Hardcover)",
      hc: { id: Math.round(number(b.id)), rating: Math.round(number(b.rating) * 100) / 100, ratings: Math.round(number(b.ratings_count)),
        readers: Math.round(number(b.users_count)), year, pages: Math.round(number(b.pages)), slug: String(b.slug || "").slice(0, 120),
        moods: [], warnings: [], orig: true },
    };
  }).filter((b) => b.title && b.author && b.hc.ratings >= 20);
}

// Once: stock entries may carry the illustrator as author (Tress of the Emerald Sea – Howard Lyon, it came from
// Open Library, not only from Hardcover). For every entry with a Hardcover id, ask Hardcover again by id and replace
// the entry with the writer. Done = topic AUTHORS_FIXED (4.6.1 only checked Hardcover's own entries).
const AUTHORS_FIXED = "_authors_checked_4.6.3";
export async function repairHardcoverAuthors(env, { now, fetchFn }) {
  const db = env.DB;
  if (await db.prepare("SELECT 1 AS x FROM catalog_topics WHERE topic = ?").bind(AUTHORS_FIXED).first()) return 0;
  const { results } = await db.prepare("SELECT c.key, c.title, c.author, c.year, c.source, c.created, h.data FROM catalog c "
    + "JOIN hardcover_books h ON h.key = c.key").all();
  const byId = new Map();
  for (const r of results || []) {
    let id = 0;
    try { id = Math.round(Number(JSON.parse(r.data).id) || 0); } catch { /* broken row */ }
    if (id > 0) byId.set(id, r);
  }
  const ids = [...byId.keys()];
  let fixed = 0;
  for (let i = 0; i < ids.length; i += 200) {
    const data = await hardcoverQuery(env, TRENDING_BOOKS, { ids: ids.slice(i, i + 200) }, fetchFn);
    for (const b of (data && data.books) || []) {
      const row = byId.get(Math.round(Number(b.id)));
      const writer = mainAuthor(b.contributions);
      if (!row || !writer || writer.name === row.author) continue;
      const key = candidateKey(row.title, writer.name);
      await db.batch([
        db.prepare("DELETE FROM catalog WHERE key = ?").bind(row.key),
        db.prepare("INSERT OR IGNORE INTO catalog (key, title, author, year, source, created) VALUES (?, ?, ?, ?, ?, ?)")
          .bind(key, row.title, writer.name, row.year || 0, row.source, row.created),
        db.prepare("INSERT OR IGNORE INTO hardcover_books (key, data, checked) VALUES (?, ?, ?)").bind(key, row.data, now),
      ]);
      fixed += 1;
    }
  }
  await db.prepare("INSERT OR REPLACE INTO catalog_topics (topic, asked) VALUES (?, ?)").bind(AUTHORS_FIXED, now).run();
  return fixed;
}

async function seedHardcover(env, { now, fetchFn }) {
  const db = env.DB;
  const { ids, error } = await hardcoverTrending(env, fetchFn, now);
  if (error) return { named: 0, added: 0, error };
  const data = await hardcoverQuery(env, TRENDING_BOOKS, { ids: ids.slice(0, 200) }, fetchFn);
  const books = trendingBooks(data, new Date(now).getUTCFullYear());
  await markTrending(db, books, now);
  return { named: books.length, added: await insertHardcover(db, books, HARDCOVER_NEW, now) };
}

// New books and Hardcover data together (saves the title search later)
async function insertHardcover(db, books, max, now) {
  const { results } = await db.prepare("SELECT key FROM catalog").all();
  const have = new Set((results || []).map((r) => r.key));
  const fresh = books.filter((b) => !have.has(candidateKey(b.title, b.author))).slice(0, max);
  const added = await insert(db, fresh, "", now);
  // Remember the Hardcover data right away (key as in the search, server/hardcover.js)
  if (fresh.length) {
    await db.batch(fresh.map((b) => db.prepare("INSERT OR IGNORE INTO hardcover_books (key, data, checked) VALUES (?, ?, ?)")
      .bind(candidateKey(b.title, b.author), JSON.stringify(b.hc), now)));
  }
  return added;
}

// The most read books of this and last year on Hardcover (so "Neu erschienen" has well-known new books, not
// mostly the new books of your friends). Official API, one request per night.
const NEW_POPULAR = `query NewPopular($from: Int!, $to: Int!) {
  books(where: {release_year: {_gte: $from, _lte: $to}, users_count: {_gte: 50}}, order_by: {users_count: desc}, limit: 100) {
    id title slug rating ratings_count users_count release_year pages contributions { contribution author { name } }
  }
}`;
const HARDCOVER_NEW_POPULAR = 40;   // at most this many new books per night

async function seedHardcoverNew(env, { now, fetchFn }) {
  const year = new Date(now).getUTCFullYear();
  const data = await hardcoverQuery(env, NEW_POPULAR, { from: year - 1, to: year }, fetchFn);
  const books = trendingBooks(data, year).map((b) => ({ ...b, source: NEW_POPULAR_SOURCE }));
  return { named: books.length, added: await insertHardcover(env.DB, books, HARDCOVER_NEW_POPULAR, now) };
}

// The most read books on Hardcover of all time, a page per night (MOST_READ_PER_NIGHT, by readers): "Gerade viel
// gelesen" only names the last 30 days and rarely brings anything new. Where the list stands is kept as the topic
// MOST_READ_TOPIC (asked = offset); at its end it starts again, then only books new to the list are added.
const MOST_READ = `query MostRead($offset: Int!, $limit: Int!) {
  books(where: {users_count: {_gte: 200}}, order_by: {users_count: desc}, limit: $limit, offset: $offset) {
    id title slug rating ratings_count users_count release_year pages contributions { contribution author { name } }
  }
}`;
export const MOST_READ_PER_NIGHT = 50;
export const MOST_READ_TOPIC = "_hardcover_most_read_offset";

export async function seedHardcoverMostRead(env, { now, fetchFn, perNight = MOST_READ_PER_NIGHT }) {
  const db = env.DB;
  const row = await db.prepare("SELECT asked FROM catalog_topics WHERE topic = ?").bind(MOST_READ_TOPIC).first();
  const offset = row ? Number(row.asked) || 0 : 0;
  const data = await hardcoverQuery(env, MOST_READ, { offset, limit: perNight }, fetchFn);
  const page = (data && Array.isArray(data.books)) ? data.books.length : 0;
  const books = trendingBooks(data, new Date(now).getUTCFullYear()).map((b) => ({ ...b, source: MOST_READ_SOURCE }));
  const added = await insertHardcover(db, books, perNight, now);
  const next = page < perNight ? 0 : offset + page;
  await db.prepare("INSERT OR REPLACE INTO catalog_topics (topic, asked) VALUES (?, ?)").bind(MOST_READ_TOPIC, next).run();
  return { named: books.length, added, from: offset + 1 };
}

// Open Library trending (/trending/monthly.json): { works: [{ title, author_name: [...], first_publish_year }] }
// → [{title, author, year, source}], each work once, without study guides and collections
export function openlibraryTrending(data, thisYear) {
  const books = [];
  for (const w of (data && Array.isArray(data.works) ? data.works : [])) {
    const title = String(w.title || "").trim();
    const author = String((Array.isArray(w.author_name) ? w.author_name[0] : "") || "").trim();
    const year = Math.round(Number(w.first_publish_year) || 0);
    if (!title || !author || /study guide|summary of|sparknotes|collection|anthology/i.test(title)) continue;
    books.push({ title, author, year: year > 0 && year <= thisYear ? year : 0, source: OPENLIBRARY_SOURCE });
  }
  const seen = new Set();
  return books.filter((b) => { const k = candidateKey(b.title, b.author); return !seen.has(k) && seen.add(k); });
}

async function seedOpenlibrary(env, { now, fetchFn }) {
  const response = await fetchFn("https://openlibrary.org/trending/monthly.json?limit=100",
    { headers: { accept: "application/json", "User-Agent": "captra (private reading app)" } });
  if (!response.ok) return { named: 0, added: 0, error: `Open Library antwortet mit ${response.status}` };
  const books = openlibraryTrending(await response.json(), new Date(now).getUTCFullYear());
  await markTrending(env.DB, books, now);
  const { results } = await env.DB.prepare("SELECT key FROM catalog").all();
  const have = new Set((results || []).map((r) => r.key));
  const fresh = books.filter((b) => !have.has(candidateKey(b.title, b.author))).slice(0, OPENLIBRARY_NEW);
  return { named: books.length, added: await insert(env.DB, fresh, OPENLIBRARY_SOURCE, now) };
}

// The nightly stock round. → { themes: [{name, named, added}], hardcover: {added, error?}, total }
export async function seedCatalog(env, { now = Date.now(), chatFn = ask, fetchFn = fetch, themes = TOPICS_PER_NIGHT } = {}) {
  await ensureTables(env.DB);
  const report = { themes: [], hardcover: null };
  if (hasAi(env)) {
    for (const theme of await nextThemes(env.DB, themes)) {
      try {
        report.themes.push(await seedTheme(env, theme, { now, chatFn, fetchFn }));
      } catch (error) {
        report.themes.push({ name: theme[0], named: 0, added: 0, error: error.message });
        break;   // the AI fails: do not try another topic
      }
    }
  }
  if (env.HARDCOVER_TOKEN) {
    try {
      report.hardcover = await seedHardcover(env, { now, fetchFn });
      report.hardcover.authorsFixed = await repairHardcoverAuthors(env, { now, fetchFn });
    } catch (error) {
      report.hardcover = { added: 0, error: error.message };
    }
    try {
      report.hardcoverNew = await seedHardcoverNew(env, { now, fetchFn });
    } catch (error) {
      report.hardcoverNew = { named: 0, added: 0, error: error.message };
    }
    try {
      report.hardcoverMostRead = await seedHardcoverMostRead(env, { now, fetchFn });
    } catch (error) {
      report.hardcoverMostRead = { named: 0, added: 0, error: error.message };
    }
  }
  try {
    report.openlibrary = await seedOpenlibrary(env, { now, fetchFn });
  } catch (error) {
    report.openlibrary = { named: 0, added: 0, error: error.message };
  }
  report.total = (await env.DB.prepare("SELECT COUNT(*) AS n FROM catalog").first()).n;
  return report;
}
