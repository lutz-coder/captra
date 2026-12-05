// Tests (server): moods/content warnings from Hardcover, your Hardcover library,
// "trending", old hits without moods searched again.
import assert from "node:assert/strict";
import { test } from "node:test";

import { cachedHardcover, communityTags, hardcoverLibrary, hardcoverTrending, matchHardcover } from "../../server/hardcover.js";
import { candidateKey } from "../../public/js/stats/recommend.js";
import { run } from "../../engine/compute.mjs";
import { importBooks } from "../../server/books.js";
import { makeBook } from "../../public/js/data/books.js";
import { fakeD1 } from "./fake_d1.mjs";

const answer = (data) => ({ ok: true, status: 200, json: async () => data });

test("Stimmungen, Genres und Content Warnings aus der Suche und aus cached_tags", () => {
  assert.deepEqual(communityTags({ moods: ["dark", "", 3], genres: ["Fiction"], content_warnings: ["Death"] }),
    { moods: ["dark"], genres: ["Fiction"], warnings: ["Death"] });
  assert.deepEqual(communityTags({ cached_tags: { Mood: [{ tag: "funny", count: 9 }], "Content Warning": [{ tag: "Grief" }] } }),
    { moods: ["funny"], genres: [], warnings: ["Grief"] });
  const hit = matchHardcover({ search: { results: { hits: [{ document: { id: 7, title: "Circe", author_names: ["Madeline Miller"],
    rating: 4.2, ratings_count: 3000, moods: ["reflective"], content_warnings: ["Violence"] } }] } } }, "Circe", "Madeline Miller");
  assert.equal(hit.id, 7);
  assert.deepEqual(hit.moods, ["reflective"]);
  assert.deepEqual(hit.warnings, ["Violence"]);
});

test("Hardcover: alte Treffer ohne Stimmungen werden einmal neu gesucht", async () => {
  const env = { DB: fakeD1(), HARDCOVER_TOKEN: "x" };
  const now = Date.now();
  await env.DB.prepare("INSERT INTO hardcover_books (key, data, checked) VALUES (?, ?, ?)")
    .bind("circe|miller", JSON.stringify({ rating: 4.2, ratings: 3000, orig: false }), now).run();
  let calls = 0;
  const fetchFn = async () => {
    calls += 1;
    return answer({ data: { search: { results: { hits: [{ document: { title: "Circe", author_names: ["Madeline Miller"], rating: 4.2, ratings_count: 3000, moods: ["reflective"] } }] } } } });
  };
  const book = { key: "circe|miller", title: "Circe", author: "Madeline Miller" };
  const first = await cachedHardcover(env, [book], { fetchFn, now });
  assert.equal(calls, 1);
  assert.deepEqual(first.info["circe|miller"].moods, ["reflective"]);
  await cachedHardcover(env, [book], { fetchFn, now });
  assert.equal(calls, 1, "danach nicht mehr");
});

test("Hardcover-Bibliothek: seitenweise, ohne cached_tags weiter, wenn die Abfrage damit scheitert", async () => {
  const queries = [];
  const item = (id) => ({ edition: { isbn_13: "978" + id, title: `Ausgabe ${id}` },
    book: { id, title: `Buch ${id}`, rating: 4, ratings_count: 10, users_count: 20, contributions: [{ author: { name: "A B" } }] } });
  const fetchFn = async (url, init) => {
    const { query, variables } = JSON.parse(init.body);
    queries.push([query.includes("cached_tags"), variables.offset]);
    if (query.includes("cached_tags")) return answer({ errors: [{ message: "field 'cached_tags' not found" }] });
    const items = variables.offset === 0 ? Array.from({ length: 100 }, (_, i) => item(i + 1)) : [item(101)];
    return answer({ data: { me: [{ user_books: items }] } });
  };
  const result = await hardcoverLibrary({ HARDCOVER_TOKEN: "x" }, fetchFn);
  assert.equal(result.books.length, 101);
  assert.equal(result.tags, false);
  assert.deepEqual(queries, [[true, 0], [false, 0], [false, 100]]);
  assert.deepEqual(result.books[0], { id: 1, title: "Buch 1", author: "A B", edition: "Ausgabe 1", isbn: "9781", rating: 4, ratings: 10,
    readers: 20, year: 0, pages: 0, slug: "", moods: [], genres: [], warnings: [] });
});

test("Gerade beliebt: Nummern der letzten 30 Tage, Fehler ohne Absturz", async () => {
  let vars = null;
  const ok = await hardcoverTrending({ HARDCOVER_TOKEN: "x" }, async (url, init) => {
    vars = JSON.parse(init.body).variables;
    return answer({ data: { books_trending: { ids: [5, "6", 0, -1] } } });
  }, Date.parse("2026-11-30T12:00:00Z"));
  assert.deepEqual(ok.ids, [5, 6]);
  assert.deepEqual(vars, { from: "2026-10-31", to: "2026-11-30" });
  const broken = await hardcoverTrending({ HARDCOVER_TOKEN: "x" }, async () => ({ ok: false, status: 500 }));
  assert.deepEqual(broken.ids, []);
  assert.match(broken.error, /500/);
});

test("Rechenwerk (ab 3.15, vorher Nachtdienst): gleiche Schlüssel wie die App, lädt Reihen, DNA und Hardcover", async () => {
  const db = fakeD1();
  await importBooks(db, "p-1", [
    makeBook({ id: "1", title: "Circe (German Edition)", author: "Madeline Miller", shelf: "read", rating: 4, dateRead: "2026-01-01" }),
    makeBook({ id: "2", title: "Ein wenig Leben", author: "Hanya Yanagihara", shelf: "to-read" }),
  ], { today: "2026-01-01" });
  const searched = [];
  const fetchFn = async (url, init) => {
    const body = JSON.parse(init.body);
    if (body.variables && body.variables.q) {
      searched.push(body.variables.q);
      const title = body.variables.q.startsWith("A Little Life") ? "A Little Life" : body.variables.q.startsWith("Circe") ? "Circe" : "";
      const author = title === "Circe" ? "Madeline Miller" : "Hanya Yanagihara";
      return answer({ data: { search: { results: { hits: title ? [{ document: { title, author_names: [author], rating: 4.3, ratings_count: 900, moods: [] } }] : [] } } } });
    }
    return answer({});
  };
  const chatFn = async (env, messages) => {
    const prompt = messages.map((m) => m.content).join("\n");
    if (prompt.includes("Geburtsjahr")) {
      return { text: JSON.stringify([
        { n: 1, t: "Circe", o: "Circe", j: 2018, g: 1978, r: "", b: 0 },
        { n: 2, t: "Ein wenig Leben", o: "A Little Life", j: 2015, g: 1974, r: "", b: 0 },
      ]) };
    }
    return { text: "[]" };
  };
  const env = { DB: db, HARDCOVER_TOKEN: "x", GEMINI_API_KEY: "x" };
  const report = await run(env, { fetchFn, chatFn, today: "2026-11-30", log: () => {} });
  assert.equal(report.profiles["p-1"].books, 2);
  assert.deepEqual(searched.slice(0, 2), ["Circe Madeline Miller", "A Little Life Hanya Yanagihara"], "mit dem Originaltitel aus Schritt 1");
  const saved = await db.prepare("SELECT key FROM hardcover_books ORDER BY key").all();
  assert.ok(saved.results.some((r) => r.key === candidateKey("Circe", "Madeline Miller")));
  const row = await db.prepare("SELECT computed, report FROM engine_state WHERE profile = 'p-1'").first();
  assert.ok(row.computed > 0);
  assert.equal(JSON.parse(row.report).books, 2);
});

test("3.14.2: Bände pro Reihe mit Titeln, verrutschte Antworten fallen raus, gemerkt", async () => {
  const { cachedSizes, parseSizes, sizeKey, ASKED_BEFORE } = await import("../../server/series_sizes.js");
  const answer = JSON.stringify([
    { n: 1, r: "Sams", f: true, b: [{ o: "Eine Woche voller Samstage", d: "" }, { o: "Am Samstag kam das Sams zurück", d: "" }] },
    { n: 2, r: "Falsch", f: true, b: [{ o: "A" }, { o: "B" }] },
    { n: 3, r: "Voyages Extraordinaires", f: true, b: [] },
  ]);
  assert.deepEqual(parseSizes(answer, ["Sams", "Eragon", "Voyages Extraordinaires"]), {
    1: { total: 2, finished: true, titles: [["Eine Woche voller Samstage", ""], ["Am Samstag kam das Sams zurück", ""]] },
    3: { total: 0, finished: true, titles: [] },
  });
  const env = { DB: fakeD1(), GEMINI_API_KEY: "x" };
  let calls = 0;
  const chatFn = async () => { calls += 1; return { text: '[{"n":1,"r":"Eragon","f":true,"b":[{"o":"Eragon","d":"Eragon – Das Vermächtnis der Drachenreiter"},{"o":"Eldest","d":"Eragon – Der Auftrag des Ältesten"}]}]' }; };
  const first = await cachedSizes(env, [{ name: "Eragon", author: "Christopher Paolini" }], { chatFn, now: ASKED_BEFORE + 1 });
  assert.equal(first.sizes[sizeKey("Eragon", "Christopher Paolini")].total, 2);
  const again = await cachedSizes(env, [{ name: "Eragon", author: "Christopher Paolini" }], { chatFn, now: ASKED_BEFORE + 1 });
  assert.equal(calls, 1);
  assert.deepEqual(again.sizes[sizeKey("Eragon", "Christopher Paolini")].titles[1], ["Eldest", "Eragon – Der Auftrag des Ältesten"]);
});

test("3.14.4/3.14.6: Reihen ohne Antwort halten die Warteschlange nicht auf, werden gleich einzeln und dann (ab 3.18) nach 60 Tagen neu gefragt", async () => {
  const { cachedSizes, sizeKey, ASKED_BEFORE: T } = await import("../../server/series_sizes.js");
  const env = { DB: fakeD1(), GEMINI_API_KEY: "x" };
  const series = [{ name: "Sams", author: "Paul Maar" }, { name: "Eragon", author: "Christopher Paolini" }];
  const asked = [];
  let reply = "kaputt";
  const chatFn = async (e, messages) => { asked.push(messages[1].content.split("\n").filter((l) => /^\d+\. /.test(l))); return { text: reply }; };
  const first = await cachedSizes(env, series, { chatFn, now: T });
  assert.equal(first.sizes[sizeKey("Sams", "Paul Maar")].total, -1, "ohne Antwort als unbekannt gemerkt");
  assert.equal(first.pending, 2, "aus einer Sammel-Anfrage: gleich einzeln nachfragen");
  await cachedSizes(env, series, { chatFn, now: T + 1000 });
  assert.deepEqual(asked[1], ["1. Sams – Paul Maar"], "einzeln");
  const soon = await cachedSizes(env, series, { chatFn, now: T + 2000 });
  assert.deepEqual(asked[2], ["1. Eragon – Christopher Paolini"]);
  await cachedSizes(env, series, { chatFn, now: T + 3000 });
  assert.equal(asked.length, 3, "nach der Einzel-Frage Ruhe");
  await cachedSizes(env, series, { chatFn, now: T + 4 * 24 * 3600 * 1000 });
  assert.equal(asked.length, 3, "ab 3.18 auch nach 4 Tagen noch Ruhe");
  reply = '[{"n":1,"r":"Sams","f":true,"b":[{"o":"Eine Woche voller Samstage"},{"o":"Am Samstag kam das Sams zurück"}]}]';
  const later = await cachedSizes(env, series, { chatFn, now: T + 61 * 24 * 3600 * 1000 });
  assert.deepEqual(asked[3], ["1. Sams – Paul Maar"]);
  assert.equal(later.sizes[sizeKey("Sams", "Paul Maar")].total, 2);
  assert.ok(soon);
});
