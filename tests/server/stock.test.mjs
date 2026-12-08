// Book stock (pool): topics, Hardcover, trending, Open Library.
import assert from "node:assert/strict";
import { test } from "node:test";
import { cachedHardcover, communityTags, hardcoverLibrary, hardcoverTrending, matchHardcover } from "../../server/hardcover.js";
import { candidateKey } from "../../public/js/stats/recommend.js";
import { run, summary } from "../../engine/compute.mjs";
import { importBooks } from "../../server/books.js";
import { makeBook } from "../../public/js/data/books.js";
import { fakeD1 } from "./fake_d1.mjs";
import { ask, forgetGeminiModel } from "../../server/llm.js";
import { bookKey } from "../../server/places.js";
import { missingBriefs, parseBrief, readBriefs, briefRound, BRIEFS_PER_CALL, BRIEFS_PER_CALL_SMALL } from "../../server/briefs.js";
import { isClassicSource, nextThemes, parseCatalog, readCatalog, seedCatalog, TOPICS, trendingBooks, workKey, OPENLIBRARY_SOURCE, openlibraryTrending,
  readTrending, isTrending, NEW_POPULAR_SOURCE } from "../../server/works.js";
import { workOf } from "../../engine/python_input.mjs";

const jsonAnswer = (data) => ({ ok: true, status: 200, json: async () => data });

const axes = [3, 2, 4, 4, 2, 1, 1, 4];

const briefAnswer = (n, t, extra = {}) => ({ n, t, k: 1, o: `${t} (Original)`, en: `${t} EN`, de: t, j: 2001, g: 1960, r: "", b: 0, a: axes,
  s: ["familie", "gibt-es-nicht"], h: "us", l: ["US", "XX1", "GB", "IE"], z: "word ".repeat(40).trim(), ...extra });

async function filledDbWithBriefs() {
  const db = fakeD1();
  const books = [];
  for (let i = 0; i < 30; i++) {
    books.push(makeBook({ id: String(i + 1), title: `Buch ${i}`, author: `Autorin Nr${i}`, shelf: "read", rating: (i % 5) + 1, pages: 300,
      dateRead: `2024-${String((i % 12) + 1).padStart(2, "0")}-10` }));
  }
  await importBooks(db, "person-1-a1b2", books, { file: "export.csv", today: "2026-12-01" });
  return db;
}

// No internet in the tests: otherwise Open Library trending (4.1.1) adds real books to the catalog on GitHub
const offline = async () => new Response("", { status: 503 });

const trending = { works: [
  { title: "Kafka on the Shore", author_name: ["Haruki Murakami"], first_publish_year: 2002 },
  { title: "James", author_name: ["Percival Everett"], first_publish_year: 2024 },
  { title: "James", author_name: ["Percival Everett"], first_publish_year: 2024 },
  { title: "Study Guide: James", author_name: ["SuperSummary"] },
  { title: "Ohne Autor" },
] };

test("trending: ids of the last 30 days, errors without a crash", async () => {
  let vars = null;
  const ok = await hardcoverTrending({ HARDCOVER_TOKEN: "x" }, async (url, init) => {
    vars = JSON.parse(init.body).variables;
    return jsonAnswer({ data: { books_trending: { ids: [5, "6", 0, -1] } } });
  }, Date.parse("2026-11-30T12:00:00Z"));
  assert.deepEqual(ok.ids, [5, 6]);
  assert.deepEqual(vars, { from: "2026-10-31", to: "2026-11-30" });
  const broken = await hardcoverTrending({ HARDCOVER_TOKEN: "x" }, async () => ({ ok: false, status: 500 }));
  assert.deepEqual(broken.ids, []);
  assert.match(broken.error, /500/);
});

test("stock: topics in turn, reading the AI list, Hardcover most read, recognising classics", async () => {
  const db = fakeD1();
  const books = parseCatalog('[{"o":"Madame Bovary","de":"Madame Bovary","a":"Gustave Flaubert","j":1857},{"o":"Il nome della rosa","de":"Der Name der Rose","a":"Umberto Eco","j":1980},{"o":"","a":"x"}]');
  assert.deepEqual(books.map((b) => b.title), ["Madame Bovary", "Der Name der Rose"]);
  assert.equal(books[1].original, "Il nome della rosa");
  const chatFn = async () => ({ text: '[{"o":"Il nome della rosa","de":"Der Name der Rose","a":"Umberto Eco","j":1980}]' });
  const fetchFn = async (url, init) => {
    const body = JSON.parse(init.body);
    if (body.query.includes("books_trending")) return { ok: true, json: async () => ({ data: { books_trending: { ids: [1, 2] } } }) };
    return { ok: true, json: async () => ({ data: { books: [
      { id: 1, title: "Neues Buch", rating: 4.2, ratings_count: 300, users_count: 900, release_year: 2026, contributions: [{ author: { name: "Neue Autorin" } }] },
      { id: 2, title: "Kaum bekannt", rating: 4.9, ratings_count: 3, release_year: 2026, contributions: [{ author: { name: "Y" } }] },
    ] } }) };
  };
  const report = await seedCatalog({ DB: db, GEMINI_API_KEY: "x", HARDCOVER_TOKEN: "t" }, { chatFn, fetchFn, now: Date.parse("2026-12-02") });
  assert.equal(report.themes.length, 2);
  assert.equal(report.themes[0].added, 1);
  assert.equal(report.themes[1].added, 0, "schon im Vorrat");
  assert.equal(report.hardcover.added, 1, "nur mit genug Bewertungen");
  const catalog = await readCatalog(db);
  assert.equal(catalog.length, 2);
  assert.equal(catalog.find((b) => b.title === "Neues Buch").source, "Vorrat: Neu und viel gelesen (Hardcover)");
  const hc = JSON.parse((await db.prepare("SELECT data FROM hardcover_books WHERE key = ?").bind(workKey("Neues Buch", "Neue Autorin")).first()).data);
  assert.equal(hc.rating, 4.2, "Hardcover-Daten gleich gemerkt (spart die Suche)");
  const next = await nextThemes(db, 2);
  assert.deepEqual(next.map((t) => t[0]), [TOPICS[2][0], TOPICS[3][0]], "reihum");
  assert.ok(isClassicSource(`Vorrat: ${TOPICS[0][0]}`));
  assert.ok(!isClassicSource("Vorrat: Neu und viel gelesen (Hardcover)"));
  assert.equal(trendingBooks({ books: [{ id: 1, title: "A", rating: 4, ratings_count: 50, release_year: 2019, contributions: [{ author: { name: "B" } }] }] }, 2026)[0].source,
    "Vorrat: Gerade viel gelesen (Hardcover)");
});

test("stock: cut-off answers and spelled-out keys are still read", () => {
  const cut = '[{"o":"Middlemarch","de":"Middlemarch","a":"George Eliot","j":1871},{"title":"Moby-Dick","author":"Herman Melville","year":1851},{"o":"Effi Br';
  const books = parseCatalog(cut, 2026);
  assert.deepEqual(books.map((b) => b.title), ["Middlemarch", "Moby-Dick"]);
  assert.equal(books[1].year, 1851);
  assert.deepEqual(parseCatalog("Tut mir leid, kann ich nicht.", 2026), []);
});

test("Open Library: every work once, without study guides and without missing authors", () => {
  const books = openlibraryTrending(trending, 2026);
  assert.deepEqual(books.map((b) => b.title), ["Kafka on the Shore", "James"]);
  assert.equal(books[0].year, 2002);
  assert.ok(books.every((b) => b.source === OPENLIBRARY_SOURCE));
  assert.deepEqual(openlibraryTrending({}, 2026), []);
});

test("Open Library: one request per night, no key, errors go into the report", async () => {
  const db = fakeD1();
  const urls = [];
  const fetchFn = async (url) => { urls.push(url); return { ok: true, json: async () => trending }; };
  const report = await seedCatalog({ DB: db }, { fetchFn, now: Date.parse("2026-12-05") });
  assert.equal(urls.length, 1);
  assert.match(urls[0], /openlibrary\.org\/trending\/monthly\.json/);
  assert.deepEqual(report.openlibrary, { named: 2, added: 2 });
  assert.equal((await readCatalog(db)).filter((b) => b.source === OPENLIBRARY_SOURCE).length, 2);
  const again = await seedCatalog({ DB: db }, { fetchFn, now: Date.parse("2026-12-06") });
  assert.equal(again.openlibrary.added, 0, "schon im Vorrat");
  const failed = await seedCatalog({ DB: db }, { fetchFn: async () => ({ ok: false, status: 503 }), now: Date.now() });
  assert.equal(failed.openlibrary.error, "Open Library antwortet mit 503");
});

test("stock: trending is what the lists named in the last 30 days, new popular books from Hardcover", async () => {
  const db = fakeD1();
  const queries = [];
  const fetchFn = async (url, init) => {
    if (!init || !init.body) return { ok: true, json: async () => trending };   // Open Library
    const body = JSON.parse(init.body);
    queries.push(body);
    if (body.query.includes("books_trending")) return { ok: true, json: async () => ({ data: { books_trending: { ids: [7] } } }) };
    if (body.query.includes("NewPopular")) return { ok: true, json: async () => ({ data: { books: [
      { id: 8, title: "Neu und beliebt", rating: 4.1, ratings_count: 200, users_count: 5000, release_year: 2026, contributions: [{ author: { name: "C" } }] },
    ] } }) };
    return { ok: true, json: async () => ({ data: { books: [
      { id: 7, title: "Trendbuch", rating: 4, ratings_count: 100, users_count: 800, release_year: 2015, contributions: [{ author: { name: "T" } }] },
    ] } }) };
  };
  const day = Date.parse("2026-12-07");
  const report = await seedCatalog({ DB: db, HARDCOVER_TOKEN: "t" }, { fetchFn, now: day });
  assert.deepEqual([report.hardcover.named, report.hardcover.added], [1, 1]);
  assert.deepEqual(report.hardcoverNew, { named: 1, added: 1 });
  assert.deepEqual(queries.find((q) => q.query.includes("NewPopular")).variables, { from: 2025, to: 2026 });
  assert.equal((await readCatalog(db)).find((b) => b.title === "Neu und beliebt").source, NEW_POPULAR_SOURCE);
  const now = isTrending(await readTrending(db, day + 864e5));
  assert.ok(now({ key: workKey("Trendbuch", "T") }), "Hardcover trending");
  assert.ok(now({ key: "anders|geschrieben", hc: { id: 7 } }), "same book under another key, by Hardcover id");
  assert.ok(now({ key: workKey("James", "Percival Everett") }), "Open Library trending");
  assert.ok(!now({ key: workKey("Neu und beliebt", "C") }), "new and popular is not 'right now'");
  const later = isTrending(await readTrending(db, day + 31 * 864e5));
  assert.ok(!later({ key: workKey("Trendbuch", "T") }), "no longer named for 30 days");
});
