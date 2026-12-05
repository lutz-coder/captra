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
//   - New York Times: the current bestseller lists (Books API, secret NYT_API_KEY; one request per night).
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
export const NYT_SOURCE = "Vorrat: NYT-Bestseller";
// Lists of the overview that fit (no children's books, no how-to/advice)
const NYT_LISTS = /^(combined-print-and-e-book-(fiction|nonfiction)|hardcover-(fiction|nonfiction)|trade-fiction-paperback|paperback-nonfiction|young-adult-hardcover|graphic-books-and-manga)$/;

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
];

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

async function insert(db, books, source, now) {
  if (!books.length) return 0;
  const before = (await db.prepare("SELECT COUNT(*) AS n FROM catalog").first()).n;
  await db.batch(books.map((b) => db.prepare("INSERT OR IGNORE INTO catalog (key, title, author, year, source, created) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(candidateKey(b.title, b.author), b.title, b.author, b.year || 0, b.source || source, now)));
  return (await db.prepare("SELECT COUNT(*) AS n FROM catalog").first()).n - before;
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
const TRENDING_BOOKS = `query Vorrat($ids: [Int!]) {
  books(where: {id: {_in: $ids}}) { id title slug rating ratings_count users_count release_year pages contributions { author { name } } }
}`;

export function trendingBooks(data, thisYear) {
  const number = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  return ((data && data.books) || []).map((b) => {
    const author = ((b.contributions || []).find((c) => c && c.author && c.author.name) || {}).author;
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

async function seedHardcover(env, { now, fetchFn }) {
  const db = env.DB;
  const { ids, error } = await hardcoverTrending(env, fetchFn, now);
  if (error) return { added: 0, error };
  const data = await hardcoverQuery(env, TRENDING_BOOKS, { ids: ids.slice(0, 200) }, fetchFn);
  const books = trendingBooks(data, new Date(now).getUTCFullYear());
  const { results } = await db.prepare("SELECT key FROM catalog").all();
  const have = new Set((results || []).map((r) => r.key));
  const fresh = books.filter((b) => !have.has(candidateKey(b.title, b.author))).slice(0, HARDCOVER_NEW);
  const added = await insert(db, fresh, "", now);
  // Remember the Hardcover data right away (key as in the search, server/hardcover.js)
  if (fresh.length) {
    await db.batch(fresh.map((b) => db.prepare("INSERT OR IGNORE INTO hardcover_books (key, data, checked) VALUES (?, ?, ?)")
      .bind(candidateKey(b.title, b.author), JSON.stringify(b.hc), now)));
  }
  return { added };
}

// NYT titles come in capitals ("THE WOMEN") → "The Women"
const SMALL_WORDS = new Set(["a", "an", "and", "as", "at", "but", "by", "for", "in", "of", "on", "or", "the", "to", "with"]);
export function titleCase(text) {
  return String(text || "").toLowerCase().split(/(\s+)/).map((word, i) => {
    if (/^\s+$/.test(word) || (i > 0 && SMALL_WORDS.has(word))) return word;
    return word.replace(/^(\W*)(\w)/, (_, before, letter) => before + letter.toUpperCase());
  }).join("");
}

// One request: all current lists with their top books → [{title, author, year: 0, source}]
export function nytBooks(data) {
  const books = [];
  for (const list of (data && data.results && data.results.lists) || []) {
    if (!NYT_LISTS.test(String(list.list_name_encoded || ""))) continue;
    for (const b of list.books || []) {
      const title = titleCase(b.title).trim();
      const author = String(b.author || "").split(/ and | with |, /)[0].trim();
      if (title && author) books.push({ title, author, year: 0, source: NYT_SOURCE });
    }
  }
  const seen = new Set();
  return books.filter((b) => { const k = candidateKey(b.title, b.author); return !seen.has(k) && seen.add(k); });
}

async function seedNyt(env, { now, fetchFn }) {
  const response = await fetchFn(`https://api.nytimes.com/svc/books/v3/lists/overview.json?api-key=${encodeURIComponent(env.NYT_API_KEY)}`,
    { headers: { accept: "application/json" } });
  if (!response.ok) return { named: 0, added: 0, error: `NYT antwortet mit ${response.status}` };
  const books = nytBooks(await response.json());
  return { named: books.length, added: await insert(env.DB, books, NYT_SOURCE, now) };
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
    } catch (error) {
      report.hardcover = { added: 0, error: error.message };
    }
  }
  if (env.NYT_API_KEY) {
    try {
      report.nyt = await seedNyt(env, { now, fetchFn });
    } catch (error) {
      report.nyt = { named: 0, added: 0, error: error.message };
    }
  }
  report.total = (await env.DB.prepare("SELECT COUNT(*) AS n FROM catalog").first()).n;
  return report;
}
