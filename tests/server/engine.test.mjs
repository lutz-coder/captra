// Nightly engine: what it reads, writes and reports.
import assert from "node:assert/strict";
import { test } from "node:test";
import { cachedHardcover, communityTags, hardcoverLibrary, hardcoverTrending, matchHardcover } from "../../server/hardcover.js";
import { candidateKey } from "../../public/js/stats/recommend.js";
import { run, prepareBooks, profileSettings, appData, reviewStamp, summary, checkReport, briefRank } from "../../engine/compute.mjs";
import { importBooks } from "../../server/books.js";
import { makeBook, titleKey as titleKeyOf } from "../../public/js/data/books.js";
import { fakeD1 } from "./fake_d1.mjs";
import { bookKey } from "../../server/places.js";
import { readEngineState, saveData } from "../../server/engine_state.js";
import { writeEntries, readEntries } from "../../server/store.js";
import { remoteD1 } from "../../engine/d1.mjs";
import { engineStatus, MEMBER_PAUSE_MINUTES, startEngine } from "../../server/engine_start.js";
import { mkdtemp, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ask, forgetGeminiModel } from "../../server/llm.js";
import { missingBriefs, parseBrief, readBriefs, briefRound, BRIEFS_PER_CALL, BRIEFS_PER_CALL_SMALL, ensureTables } from "../../server/briefs.js";
import { isClassicSource, nextThemes, parseCatalog, readCatalog, seedCatalog, TOPICS, trendingBooks, workKey } from "../../server/works.js";
import { workOf } from "../../engine/python_input.mjs";
import { fromHardcover, fromOpenLibrary, searchBooks } from "../../server/search.js";
import { fillByWork, linkSubtitles, workGroups } from "../../server/work_groups.js";
import { wake } from "../../wakeup/index.js";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { codeHash, decide } from "../../scripts/demo_check.mjs";

const jsonAnswer = (data) => ({ ok: true, status: 200, json: async () => data });

const PROFILE = "person-1-a1b2";

function library() {
  const books = [];
  for (let i = 0; i < 60; i++) {
    const fantasy = i % 2 === 0;
    const funny = Math.floor(i / 2) % 2 === 0;
    const day = `20${String(15 + Math.floor(i / 12)).padStart(2, "0")}-${String((i % 12) + 1).padStart(2, "0")}-15`;
    books.push(makeBook({ id: String(i + 1), title: `Buch ${i}`, author: `Autorin Nr${i}`, shelf: "read", rating: fantasy === funny ? 5 : 2,
      pages: 300, dateRead: day, dateAdded: day }));
  }
  for (let i = 0; i < 15; i++) books.push(makeBook({ id: String(100 + i), title: `Wunsch ${i}`, author: `Wunschautor Nr${i}`, shelf: "to-read", pages: 250 }));
  return books;
}

const dnaOf = (title) => {
  const n = Number(String(title).replace(/\D/g, "")) || 0;
  // wish list clearly different from everything read (otherwise the app takes it for translations of it)
  if (String(title).startsWith("Wunsch")) return { known: true, axes: [1 + (n % 5), 1, 5 - (n % 4), 1, 5, n % 2 ? 5 : 1, n % 3 ? 5 : 1, 1], tags: [] };
  return { known: true, axes: [3, 3, 3, 3, 3, Math.floor(n / 2) % 2 === 0 ? 5 : 1, n % 2 === 0 ? 5 : 1, 3], tags: n % 2 === 0 ? ["fantasy"] : [] };
};

async function filledDb() {
  const db = fakeD1();
  const books = library();
  await importBooks(db, PROFILE, books, { file: "export.csv", today: "2026-12-01" });
  const now = Date.now();
  for (const b of books) {
    await db.prepare("INSERT OR REPLACE INTO book_dna (key, dna, checked) VALUES (?, ?, ?)").bind(bookKey(b.title, b.author), JSON.stringify(dnaOf(b.title)), now).run();
  }
  await writeEntries(db, [{ key: `p:${PROFILE}:goodreads_settings`, value: JSON.stringify({ rec_lang: "", formats: {} }), t: 1 }]);
  return db;
}

async function filledDbWithDna() {
  const db = fakeD1();
  const books = [];
  for (let i = 0; i < 40; i++) {
    books.push(makeBook({ id: String(i + 1), title: `Buch ${i}`, author: `Autorin Nr${i}`, shelf: "read", rating: (i % 5) + 1, pages: 300,
      dateRead: `2024-${String((i % 12) + 1).padStart(2, "0")}-10`, review: i === 3 ? "Ein wirklich wunderbares Buch, sehr gern gelesen." : "" }));
  }
  books.push(makeBook({ id: "900", title: "Wunsch", author: "Wunschautorin", shelf: "to-read", pages: 200 }));
  await importBooks(db, PROFILE, books, { file: "export.csv", today: "2026-12-01" });
  const now = Date.now();
  for (const b of books) {
    const n = Number(b.id);
    await db.prepare("INSERT OR REPLACE INTO book_dna (key, dna, checked) VALUES (?, ?, ?)")
      .bind(bookKey(b.title, b.author), JSON.stringify({ known: true, axes: [1 + (n % 5), 3, 3, 3, 3, n % 2 ? 5 : 1, 3, 3], tags: [] }), now).run();
  }
  await writeEntries(db, [{ key: `p:${PROFILE}:goodreads_settings`, value: JSON.stringify({ rec_lang: "", formats: {} }), t: 1 }]);
  return { db, books };
}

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

const hcData = {
  search: {
    results: JSON.stringify({ hits: [
      { document: { id: 2, title: "Kairos", author_names: ["Jenny Erpenbeck"], release_year: 2021, pages: 416, rating: 3.9, ratings_count: 900, isbns: ["9781529115314", "9783630876733"], image: { url: "https://img/k.jpg" } } },
      { document: { id: 3, title: "Kairos (kleine Ausgabe)", author_names: ["Jenny Erpenbeck"], ratings_count: 2 } },
      { document: { title: "" } },
    ] }),
  },
};

const key = candidateKey;

const fakeGitHub = (lastStarted) => {
  const calls = [];
  const fetchFn = async (url, init = {}) => {
    calls.push([init.method || "GET", url]);
    if (url.endsWith("/runs?per_page=1")) {
      const runs = lastStarted ? [{ status: "completed", conclusion: "success", created_at: new Date(lastStarted).toISOString(), updated_at: new Date(lastStarted).toISOString() }] : [];
      return new Response(JSON.stringify({ workflow_runs: runs }), { status: 200 });
    }
    return new Response(null, { status: 204 });
  };
  return { calls, fetchFn };
};

const env = { GITHUB_ENGINE_TOKEN: "t", ENGINE_REPO: "jemand/repo" };

const DNA = { known: true, axes: [3, 2, 4, 4, 2, 1, 1, 4], tags: ["nachdenklich"] };

const DAY = 24 * 3600 * 1000;

async function book_brief(db, title, author, data, { tries = 1, checked = Date.now() } = {}) {
  await ensureTables(db);
  await db.prepare("INSERT OR REPLACE INTO book_briefs (key, work, data, tries, checked) VALUES (?, ?, ?, ?, ?)")
    .bind(candidateKey(title, author), candidateKey(title, author), JSON.stringify(data), tries, checked).run();
}

test("engine: same keys as the app, loads series, DNA and Hardcover", async () => {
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
      return jsonAnswer({ data: { search: { results: { hits: title ? [{ document: { title, author_names: [author], rating: 4.3, ratings_count: 900, moods: [] } }] : [] } } } });
    }
    return jsonAnswer({});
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

test("D1 from outside: requests go to the Cloudflare API, errors are reported", async () => {
  const calls = [];
  const fetchFn = async (url, init) => {
    calls.push([url, JSON.parse(init.body)]);
    return { ok: true, status: 200, json: async () => ({ success: true, result: [{ results: [{ n: 1 }], meta: {} }] }) };
  };
  const db = remoteD1({ accountId: "acc", token: "tok", databaseId: "db1", fetchFn });
  const row = await db.prepare("SELECT ? AS n").bind(1).first();
  assert.deepEqual(row, { n: 1 });
  assert.match(calls[0][0], /accounts\/acc\/d1\/database\/db1\/query$/);
  assert.deepEqual(calls[0][1], { sql: "SELECT ? AS n", params: [1] });
  const bad = remoteD1({ accountId: "a", token: "t", databaseId: "d", retries: 0,
    fetchFn: async () => ({ ok: false, status: 400, json: async () => ({ success: false, errors: [{ message: "kaputt" }] }) }) });
  await assert.rejects(() => bad.prepare("SELECT 1").all(), /kaputt/);
  assert.throws(() => remoteD1({}), /fehlen/);
});

test("the engine saves book DNA and more for the app, readEngineState delivers it", async () => {
  const { db, books } = await filledDbWithDna();
  const report = await run({ DB: db }, { lookups: false, today: "2026-12-01", log: () => {} });
  assert.equal(report.profiles[PROFILE].error, undefined, report.profiles[PROFILE].error);
  assert.equal(report.profiles[PROFILE].data, true, "Daten gespeichert");
  const updated = await readEngineState(db, PROFILE);
  assert.ok(updated.data, "Daten da");
  assert.ok(Array.isArray(updated.data.pool));
  for (const b of books) assert.ok(updated.data.dna[b.id], `DNA für ${b.title}`);
  for (const key of ["facts", "notes", "sizes"]) assert.equal(typeof updated.data[key], "object");
});

test("reviews under the same key as in the app (id|stars|text length)", () => {
  const book = makeBook({ id: "7", title: "A", author: "B", shelf: "read", rating: 4, review: "Sehr schön erzählt, gern wieder." });
  assert.equal(reviewStamp(book), `7|4|${book.review.length}`);
  const data = appData({ books: [book], current: [] }, { pool: [], dna: { 7: { known: true }, 8: { known: true } }, facts: {}, tone: { 7: 1 }, notes: { 7: { p: ["sprache"], k: [] } }, sizes: {} });
  assert.deepEqual(data.notes, { [reviewStamp(book)]: { t: 1, p: ["sprache"], k: [] } });
  assert.deepEqual(Object.keys(data.dna), ["7"], "nur DNA der eigenen Bücher und des Pools");
});

test("without engine data readEngineState gives data: null, large data is saved in parts", async () => {
  const db = fakeD1();
  await db.prepare("INSERT INTO engine_state (profile, computed, training, hardcover, report) VALUES (?, ?, ?, ?, ?)").bind(PROFILE, 1, "{}", "{}", "{}").run();
  assert.equal((await readEngineState(db, PROFILE)).data, null);
  const big = { pool: "x".repeat(4_000_000), titles: { "a|b": { de: "Ä", en: "A" } } };
  assert.equal((await saveData(db, PROFILE, { computed: 5, data: big })).parts, 3);
  assert.deepEqual((await readEngineState(db, PROFILE)).data, big, "parts put together again");
  assert.equal((await saveData(db, PROFILE, { computed: 6, data: { pool: [] } })).parts, 1);
  assert.deepEqual((await readEngineState(db, PROFILE)).data, { pool: [] });
  const { n } = await db.prepare("SELECT count(*) AS n FROM engine_data").first();
  assert.equal(n, 1, "old parts removed");
});

test("\"compute now\" starts the workflow on GitHub", async () => {
  assert.equal((await startEngine({})).ready, false, "ohne Token nicht eingerichtet");
  const calls = [];
  const env = { GITHUB_ENGINE_TOKEN: "t", ENGINE_REPO: "name/captra" };
  const fetchFn = async (url, init = {}) => {
    calls.push({ url, init });
    if (init.method === "POST") return new Response(null, { status: 204 });
    return new Response(JSON.stringify({ workflow_runs: [{ status: "completed", conclusion: "success", created_at: "2026-12-01T20:00:00Z", updated_at: "2026-12-01T20:03:00Z" }] }), { status: 200 });
  };
  assert.deepEqual(await startEngine(env, { fetchFn }), { ok: true, ready: true });
  assert.equal(calls[0].url, "https://api.github.com/repos/name/captra/actions/workflows/engine.yml/dispatches");
  assert.equal(JSON.parse(calls[0].init.body).ref, "main");
  assert.equal(calls[0].init.headers.Authorization, "Bearer t");
  const status = await engineStatus(env, { fetchFn });
  assert.equal(status.status, "completed");
  assert.equal(status.conclusion, "success");
  assert.equal(status.started, Date.parse("2026-12-01T20:00:00Z"));
  const failing = async () => new Response("Bad credentials", { status: 401 });
  const result = await startEngine(env, { fetchFn: failing });
  assert.equal(result.ok, false);
  assert.match(result.error, /401/);
});

test("\"compute now\": members wait between runs, the admin never", async () => {
  const env = { GITHUB_ENGINE_TOKEN: "t", ENGINE_REPO: "name/captra" };
  const started = Date.parse("2026-12-01T20:00:00Z");
  const github = (status) => async (url, init = {}) => (init.method === "POST" ? new Response(null, { status: 204 })
    : new Response(JSON.stringify({ workflow_runs: [{ status, conclusion: "", created_at: "2026-12-01T20:00:00Z", updated_at: "2026-12-01T20:01:00Z" }] }), { status: 200 }));
  const member = { role: "member" };
  const admin = { role: "admin" };
  const soon = started + 10 * 60_000;
  assert.equal((await startEngine(env, { fetchFn: github("completed"), user: member, now: soon })).error, "Es hat gerade erst gerechnet, wieder in 20 Minuten");
  assert.equal((await startEngine(env, { fetchFn: github("in_progress"), user: member, now: soon })).error, "Das Rechenwerk rechnet gerade schon");
  assert.equal((await startEngine(env, { fetchFn: github("completed"), user: member, now: started + MEMBER_PAUSE_MINUTES * 60_000 })).ok, true);
  assert.equal((await startEngine(env, { fetchFn: github("in_progress"), user: admin, now: soon })).ok, true, "the admin can always start");
});

test("the engine writes one input file per profile for Python", async () => {
  const db = fakeD1();
  const books = [];
  for (let i = 0; i < 60; i++) {
    books.push(makeBook({ id: String(i + 1), title: `Buch ${i}`, author: `Autorin Nr${i}`, shelf: "read", rating: (i % 5) + 1, pages: 300,
      dateRead: `20${String(15 + Math.floor(i / 12)).padStart(2, "0")}-${String((i % 12) + 1).padStart(2, "0")}-10` }));
  }
  for (let i = 0; i < 5; i++) books.push(makeBook({ id: String(500 + i), title: `Wunsch ${i}`, author: `Wunschautor Nr${i}`, shelf: "to-read", pages: 200 }));
  books.push(makeBook({ id: "900", title: "Abgebrochen", author: "Jemand Anders", shelf: "did-not-finish", pages: 200, dateRead: "2026-01-01" }));
  await importBooks(db, PROFILE, books, { file: "export.csv", today: "2026-12-01" });
  for (const b of books) {
    const n = Number(b.id);
    const axes = b.shelf === "to-read" ? [5, 1, 5, 1, 5, 1 + (n % 5), 1, 5] : [1 + (n % 5), 3, 3, 3, 3, n % 2 ? 5 : 1, 3, 3];
    await db.prepare("INSERT OR REPLACE INTO book_dna (key, dna, checked) VALUES (?, ?, ?)").bind(bookKey(b.title, b.author), JSON.stringify({ known: true, axes, tags: [] }), Date.now()).run();
  }
  await writeEntries(db, [{ key: `p:${PROFILE}:goodreads_settings`, value: JSON.stringify({ formats: {} }), t: 1 }]);
  const outputDir = await mkdtemp(join(tmpdir(), "engine-"));
  await run({ DB: db }, { lookups: false, today: "2026-12-01", log: () => {}, outputDir });
  assert.deepEqual(await readdir(outputDir), [`${PROFILE}.json`]);
  const data = JSON.parse(await readFile(join(outputDir, `${PROFILE}.json`), "utf8"));
  assert.equal(data.profile, PROFILE);
  assert.equal(data.axes.length, 8);
  const rated = data.books.filter((b) => b.stars !== null);
  assert.equal(rated.length, 61, "60 gelesen + 1 abgebrochen");
  assert.equal(data.books.find((b) => b.id === "900").stars, 1.5, "abgebrochen = 1,5 Sterne");
  assert.ok(data.books.every((b) => b.dna && b.dna.axes.length === 8));
  assert.equal(data.javascript, undefined, "ab 3.21 kein Vergleich mit JavaScript mehr");
  assert.ok(data.candidates.length >= 1, "Wunschliste als Kandidaten");
  assert.ok(data.candidates.every((c) => typeof c.series_ok === "boolean" && c.dna));
  assert.ok(data.candidates.every((c) => !rated.some((b) => b.title === c.title)), "nichts, was du schon kennst");
});

test("safety net: computes only when the last run was a while ago", async () => {
  const db = await filledDbWithBriefs();
  const first = await run({ DB: db }, { lookups: false, today: "2026-12-01", log: () => {}, onlyIfNeeded: true });
  assert.ok(!first.skipped, "noch nie gerechnet");
  const second = await run({ DB: db }, { lookups: false, today: "2026-12-01", log: () => {}, onlyIfNeeded: true });
  assert.ok(second.skipped, "gerade erst gerechnet");
  assert.match(summary(second), /Sicherheitsnetz/);
  const normal = await run({ DB: db }, { lookups: false, today: "2026-12-01", log: () => {} });
  assert.ok(!normal.skipped, "der normale Lauf rechnet immer");
});

test("engine: briefs before the single lookups, report names briefs and stock", async () => {
  const db = await filledDbWithBriefs();
  const asked = [];
  const chatFn = async (env, messages) => {
    const content = messages[1].content;
    if (content.includes("Steckbrief")) {
      const titles = content.split("\n").filter((l) => /^\d+\. "/.test(l)).map((l) => l.match(/^\d+\. "(.*)" –/)[1]);
      asked.push(`steckbrief:${titles.length}`);
      return { text: JSON.stringify(titles.map((t, i) => briefAnswer(i + 1, t))) };
    }
    if (content.includes("Nenne 30 Bücher")) { asked.push("catalog"); return { text: "[]" }; }
    asked.push("einzeln");
    return { text: "[]" };
  };
  const report = await run({ DB: db, GEMINI_API_KEY: "x" }, { today: "2026-12-01", log: () => {}, chatFn, minutes: 2, fetchFn: offline });
  assert.equal(report.book_brief.needed, 30);
  assert.equal(report.book_brief.saved, 30);
  assert.equal(report.book_brief.open, 0);
  assert.deepEqual(asked.filter((a) => a.startsWith("steckbrief")), ["steckbrief:12", "steckbrief:12", "steckbrief:6"]);
  assert.equal(asked.filter((a) => a === "einzeln").length, 0, "Reihe und DNA kamen schon aus dem Steckbrief");
  const text = summary(report);
  assert.match(text, /Buch-Steckbriefe/);
  assert.match(text, /Bücher-Vorrat/);
});

// ------------------------------------------------------------ 3.19

test("list for the Python lookup: all books, no AI except the stock, then stop", async () => {
  const db = await filledDbWithBriefs();
  const asked = [];
  const chatFn = async (env, messages) => {
    asked.push(messages[1].content.includes("Nenne 30 Bücher") ? "catalog" : "anderes");
    return { text: "[]" };
  };
  const { mkdtemp, readFile } = await import("node:fs/promises");
  const dir = await mkdtemp("/tmp/liste-");
  const report = await run({ DB: db, GEMINI_API_KEY: "x" }, { today: "2026-12-01", log: () => {}, chatFn, minutes: 2, fetchFn: offline,
    pythonLookups: true, items: `${dir}/liste.json` });
  assert.ok(report.items);
  assert.ok(asked.every((a) => a === "catalog"), `nur der Vorrat fragt die KI: ${asked}`);
  const items = JSON.parse(await readFile(`${dir}/liste.json`, "utf8"));
  assert.equal(items.book_brief.length, 30);
  assert.equal(items.hardcover.length, 30);
  assert.equal(items.axes.length, 8);
  assert.ok(items.tags.includes("klassiker"));
  assert.ok(items.book_brief[0].dnaKey.includes("|"));
});

test("second run with the Python lookup: no brief requests, no stock, Hardcover only from the table", async () => {
  const db = await filledDbWithBriefs();
  const asked = [];
  const chatFn = async (env, messages) => { asked.push(messages[1].content.slice(0, 40)); return { text: "[]" }; };
  const fetchFn = async () => { throw new Error("Hardcover darf nicht gefragt werden"); };
  const report = await run({ DB: db, GEMINI_API_KEY: "x", HARDCOVER_TOKEN: "t" }, { today: "2026-12-01", log: () => {}, chatFn, fetchFn, minutes: 2, pythonLookups: true });
  assert.ok(!asked.some((a) => a.includes("Steckbrief") || a.includes("Nenne 30")), asked.join(" | "));
  assert.equal(report.hardcoverOpen, "Python");
  assert.equal(report.book_brief, undefined);
  assert.equal(report.profiles["person-1-a1b2"].error, undefined);
});

test("readEngineState delivers the lanes too", async () => {
  const rows = {
    engine_state: { computed: 5, training: "{}", hardcover: "{}", report: "{}" },
    engine_data: null,
    rec_lanes: { computed: 7, data: JSON.stringify({ lanes: [{ id: "reihe", name: "Reihe weiterlesen", books: [] }], candidates: 3 }) },
  };
  const db = { prepare: (sql) => ({ bind: () => ({ first: async () => {
    const table = sql.match(/FROM (\w+)/)[1];
    return rows[table];
  } }) }) };
  const updated = await readEngineState(db, "person-1");
  assert.equal(updated.lanes.computed, 7);
  assert.equal(updated.lanes.lanes[0].name, "Reihe weiterlesen");
  assert.equal(updated.lanes.candidates, 3);
});

test("engine: \"A Little Life\" in one profile gets the book DNA of \"Ein wenig Leben\" in another (same work)", async () => {
  const db = fakeD1();
  const person1 = [makeBook({ id: "1", title: "Ein wenig Leben", author: "Hanya Yanagihara", shelf: "read", rating: 5, pages: 960, dateRead: "2026-05-01" })];
  const person2 = [makeBook({ id: "2", title: "A Little Life", author: "Hanya Yanagihara", shelf: "read", rating: 4, pages: 720, dateRead: "2026-06-01" })];
  await importBooks(db, "person-1-a1b2", person1, { file: "export.csv", today: "2026-12-01" });
  await importBooks(db, "person-2-c3d4", person2, { file: "export.csv", today: "2026-12-01" });
  const dna = { known: true, axes: [5, 2, 4, 4, 1, 1, 1, 4], tags: ["schwere-themen"] };
  await db.prepare("INSERT OR REPLACE INTO book_dna (key, dna, checked) VALUES (?, ?, ?)").bind(bookKey("Ein wenig Leben", "Hanya Yanagihara"), JSON.stringify(dna), Date.now()).run();
  await ensureTables(db);
  for (const t of ["Ein wenig Leben", "A Little Life"]) {
    await db.prepare("INSERT INTO book_briefs (key, work, data, tries, checked) VALUES (?, ?, ?, ?, ?)")
      .bind(candidateKey(t, "Hanya Yanagihara"), "alittlelife|yanagihara", JSON.stringify({ known: true }), 1, Date.now()).run();
  }
  for (const p of ["person-1-a1b2", "person-2-c3d4"]) await writeEntries(db, [{ key: `p:${p}:goodreads_settings`, value: JSON.stringify({ formats: {} }), t: 1 }]);
  const outputDir = await mkdtemp(join(tmpdir(), "engine-"));
  const report = await run({ DB: db }, { lookups: false, today: "2026-12-01", log: () => {}, outputDir });
  const data = JSON.parse(await readFile(join(outputDir, "person-2-c3d4.json"), "utf8"));
  assert.deepEqual(data.books[0].dna.axes, dna.axes);
  assert.equal(report.work.dna, 1);
  const saved = await db.prepare("SELECT dna FROM book_dna WHERE key = ?").bind(bookKey("A Little Life", "Hanya Yanagihara")).first();
  assert.ok(saved, "für den nächsten Lauf gemerkt");
});

test("report: says why a read book has no book DNA", () => {
  const books = [
    makeBook({ id: "1", title: "Neu", author: "A B", shelf: "read" }),
    makeBook({ id: "2", title: "Unbekannt", author: "C D", shelf: "read" }),
    makeBook({ id: "3", title: "Komisch", author: "E F", shelf: "read" }),
  ];
  const briefOf = (b) => ({ Unbekannt: { known: false }, Komisch: { known: true } })[b.title] || null;
  const { warnings } = checkReport({ books, dnaById: {}, hcByKey: {} }, { briefOf });
  assert.match(warnings[0], /3 gelesene Bücher ohne Buch-DNA: 1 noch ohne Steckbrief \(Neu – A B \[neu\|b\]\), 1 kennt die KI nicht \(Unbekannt\), 1 mit Steckbrief, aber ohne Buch-DNA \(Komisch; Grund: 1× Steckbrief ohne DNA-Feld\)/);
});

test("engine: book DNA comes from the brief even when book_dna is empty (100 books of a friend profile)", async () => {
  const db = fakeD1();
  const person2 = [makeBook({ id: "1", title: "Müdigkeitsgesellschaft", author: "Byung-Chul Han", shelf: "read", rating: 4, pages: 100, dateRead: "2026-06-01" })];
  await importBooks(db, "person-2-c3d4", person2, { file: "export.csv", today: "2026-12-01" });
  await book_brief(db, "Müdigkeitsgesellschaft", "Byung-Chul Han", { known: true, dna: DNA, series: null });
  await writeEntries(db, [{ key: "p:person-2-c3d4:goodreads_settings", value: JSON.stringify({ formats: {} }), t: 1 }]);
  const outputDir = await mkdtemp(join(tmpdir(), "engine-"));
  const report = await run({ DB: db }, { lookups: false, today: "2026-12-01", log: () => {}, outputDir });
  const data = JSON.parse(await readFile(join(outputDir, "person-2-c3d4.json"), "utf8"));
  assert.deepEqual(data.books[0].dna.axes, DNA.axes);
  assert.equal(report.work.dnaFromBrief, 1);
  const saved = await db.prepare("SELECT dna FROM book_dna WHERE key = ?").bind(bookKey("Müdigkeitsgesellschaft", "Byung-Chul Han")).first();
  assert.ok(saved, "in book_dna gemerkt");
});

test("report: for \"no brief yet\" author, key and whether it is on the list", async () => {
  const { checkReport } = await import("../../engine/compute.mjs");
  const books = [makeBook({ id: "1", title: "Die schönste Version", author: "Ruth-Maria Thomas", shelf: "read" })];
  const { warnings } = checkReport({ books, dnaById: {}, hcByKey: {} }, { briefOf: () => null, listed: new Set() });
  assert.match(warnings[0], /Die schönste Version – Ruth-Maria Thomas \[dieschönsteversion\|thomas, steht NICHT auf der Liste\]/);
});

test("live shelf: books not yet in the export get a brief (their other titles), once the app knows the author", async () => {
  const { liveBooks } = await import("../../engine/compute.mjs");
  const raw = [{
    data: { books: [{ title: "Momo", author: "Michael Ende" }] },
    live: { items: [{ title: "Momo", shortTitle: "Momo" }, { title: "Kafka am Strand", shortTitle: "Kafka am Strand" }, { title: "Neu ohne Autor", shortTitle: "Neu ohne Autor" }] },
    settings: { live_info: { [titleKeyOf("Kafka am Strand")]: { author: "Haruki Murakami", pages: 0 } } },
  }];
  assert.deepEqual(liveBooks(raw), [{ title: "Kafka am Strand", author: "Haruki Murakami" }]);
});

test("live shelf of a friend: titles without an author go to the lookup, its answer fills them in", async () => {
  const { liveBooks, titlesWithoutAuthor } = await import("../../engine/profile_books.mjs");
  const raw = [{
    data: { books: [{ title: "Die schönste Version", author: "" }] },
    live: { items: [{ title: "Die schönste Version", shortTitle: "Die schönste Version" }, { title: "Neu ohne Autor", shortTitle: "Neu ohne Autor" }] },
    settings: {},
  }];
  assert.deepEqual(titlesWithoutAuthor(raw, raw[0].data.books), [{ title: "Die schönste Version" }, { title: "Neu ohne Autor" }]);
  const byTitle = { [titleKeyOf("Neu ohne Autor")]: "Jemand", [titleKeyOf("Die schönste Version")]: "Ruth-Maria Thomas" };
  assert.deepEqual(titlesWithoutAuthor(raw, raw[0].data.books, byTitle), []);
  assert.deepEqual(liveBooks(raw, byTitle), [{ title: "Neu ohne Autor", author: "Jemand" }]);
});

test("a live title naming its Goodreads series never takes the author of a same-title book", async () => {
  const { liveBooks, titlesWithoutAuthor } = await import("../../engine/profile_books.mjs");
  const { seriesTitleKey } = await import("../../public/js/data/books.js");
  const title = "Himmel und Hölle (Noughts & Crosses, #1)";
  const raw = [{
    data: { books: [] },
    live: { items: [{ title, shortTitle: "Himmel und Hölle" }] },
    // an older app result guessed from the title alone
    settings: { live_info: { [titleKeyOf(title)]: { author: "Alice Munro", pages: 512, v: 8 } } },
  }];
  // the lookup is asked with the full title, the short title's old answer does not count
  assert.deepEqual(titlesWithoutAuthor(raw, [], { [seriesTitleKey("Himmel und Hölle")]: "Alice Munro" }), [{ title }]);
  assert.deepEqual(liveBooks(raw, { [seriesTitleKey("Himmel und Hölle")]: "Alice Munro" }), []);
  assert.deepEqual(liveBooks(raw, { [seriesTitleKey(title)]: "Malorie Blackman" }), [{ title: "Himmel und Hölle", author: "Malorie Blackman" }]);
  // the author Goodreads gives (updates feed) beats any lookup
  raw[0].live.items[0].author = "Malorie Blackman";
  raw[0].settings.live_info[titleKeyOf(title)].v = 9;
  assert.deepEqual(liveBooks(raw), [{ title: "Himmel und Hölle", author: "Malorie Blackman" }]);
});

test("a profile without any upload (only in the profile list) still gets an input file for Python", async () => {
  const db = await filledDb();
  await writeEntries(db, [{ key: "lesestatistik_profiles", value: JSON.stringify([{ id: PROFILE, name: "Eins" }, { id: "person-2-c3d4", name: "Zwei" }]), t: 1 }]);
  const outputDir = await mkdtemp(join(tmpdir(), "engine-"));
  await run({ DB: db }, { lookups: false, today: "2026-12-01", log: () => {}, outputDir });
  assert.deepEqual((await readdir(outputDir)).sort(), [`${PROFILE}.json`, "person-2-c3d4.json"]);
  const empty = JSON.parse(await readFile(join(outputDir, "person-2-c3d4.json"), "utf8"));
  assert.equal(empty.books.length, 0);
});

test("a profile the engine has not computed yet gets the start suggestions, its own lanes win later", async () => {
  const db = fakeD1();
  assert.equal(await readEngineState(db, "person-3-e5f6"), null, "before any run: nothing");
  await db.prepare("CREATE TABLE IF NOT EXISTS rec_lanes (profile TEXT PRIMARY KEY, computed INTEGER NOT NULL, data TEXT NOT NULL)").run();
  await db.prepare("INSERT INTO rec_lanes (profile, computed, data) VALUES (?, ?, ?)").bind("_start", 7, JSON.stringify({ lanes: [{ id: "new", books: [] }], start: true })).run();
  const fresh = await readEngineState(db, "person-3-e5f6");
  assert.equal(fresh.computed, 7);
  assert.equal(fresh.data, null, "the app still looks things up itself");
  assert.equal(fresh.lanes.start, true);
  await db.prepare("INSERT INTO engine_state (profile, computed, training, hardcover, report) VALUES (?, ?, ?, ?, ?)").bind("person-3-e5f6", 9, "{}", "{}", "{}").run();
  await db.prepare("INSERT INTO rec_lanes (profile, computed, data) VALUES (?, ?, ?)").bind("person-3-e5f6", 9, JSON.stringify({ lanes: [{ id: "friends", books: [] }] })).run();
  assert.equal((await readEngineState(db, "person-3-e5f6")).lanes.start, undefined, "own lanes after the first run");
});

test("next volumes: the volume after your last read one, not for finished series, wished volumes or umbrella names", async () => {
  const { nextVolumes } = await import("../../engine/next_volumes.mjs");
  const read = (title, author, n, extra = {}) => makeBook({ id: title, title: `${title} (${extra.series || "Die Reihe"}, #${n})`, author, shelf: "read", rating: 4, dateRead: "2026-11-01", ...extra });
  const titles = [["One", "Eins"], ["Two", "Zwei"], ["Three", "Drei"], ["Four", "Vier"]];
  const sizes = { "Die Reihe": { total: 4, finished: true, titles }, Fertig: { total: 2, finished: true, titles: titles.slice(0, 2) },
    Gemerkt: { total: 3, finished: true, titles }, Reidverse: { total: 5, finished: true, titles } };
  const sizeOf = (name) => sizes[name] || null;
  const books = [
    read("Eins", "Anna Autor", 1), read("Zwei", "Anna Autor", 2),
    read("A", "Bea Beispiel", 1, { series: "Fertig" }), read("B", "Bea Beispiel", 2, { series: "Fertig" }),
    read("X", "Cara Code", 1, { series: "Gemerkt" }),
    makeBook({ id: "w", title: "Zwei (Gemerkt, #2)", author: "Cara Code", shelf: "to-read" }),
    read("Evelyn", "Dana Dorf", 1, { series: "Reidverse" }), read("Daisy", "Dana Dorf", 2, { series: "Reidverse" }),
  ];
  const next = nextVolumes(books, {}, "2026-12-12", sizeOf);
  assert.deepEqual(next.map((b) => [b.title, b.author, b.series_name, b.series_number]), [["Drei", "Anna Autor", "Die Reihe", 3]]);
  assert.equal(next[0].key, candidateKey("Drei", "Anna Autor"));
});

test("series plan: series named only by the book DNA, why a series gets no next volume, real series and all volumes", async () => {
  const { seriesPlan } = await import("../../engine/next_volumes.mjs");
  const titles = [["Pippi Longstocking", "Pippi Langstrumpf"], ["Pippi Goes on Board", "Pippi geht an Bord"], ["Pippi in the South Seas", "Pippi in Taka-Tuka-Land"]];
  const sizes = { "Pippi Långstrump": { total: 3, finished: true, titles }, Gemerkt: { total: 2, finished: true, titles: titles.slice(0, 2) } };
  const sizeOf = (name) => sizes[name] || null;
  const books = [
    makeBook({ id: "p1", title: "Pippi Langstrumpf", author: "Astrid Lindgren", shelf: "read", rating: 5, dateRead: "2026-11-01" }),
    makeBook({ id: "g1", title: "Erster (Gemerkt, #1)", author: "Cara Code", shelf: "read", rating: 4, dateRead: "2026-11-01" }),
    makeBook({ id: "g2", title: "Zweiter (Gemerkt, #2)", author: "Cara Code", shelf: "to-read" }),
  ];
  const dna = { p1: { known: true, axes: [], series: { name: "Pippi Långstrump", n: 1 } } };
  // without the book DNA the series is unknown (that was why it was missing)
  assert.equal(seriesPlan(books, {}, "2026-12-12", sizeOf).next.length, 0);
  const plan = seriesPlan(books, dna, "2026-12-12", sizeOf);
  assert.deepEqual(plan.next.map((b) => [b.title, b.series_name, b.series_number]), [["Pippi geht an Bord", "Pippi Långstrump", 2]]);
  assert.deepEqual(plan.skipped, [{ title: "Reihe „Gemerkt“", why: "Band 2 steht schon auf Will ich lesen" }]);
  assert.ok(plan.confirmed.includes("pippi långstrump"));
  // the stock gets the original titles of every volume
  assert.deepEqual(plan.volumes.filter((v) => v.series === "Pippi Långstrump").map((v) => [v.n, v.title]),
    [[1, "Pippi Longstocking"], [2, "Pippi Goes on Board"], [3, "Pippi in the South Seas"]]);
});

test("series stock: new volumes once, existing ones skipped, a few per night", async () => {
  const { addSeriesVolumes, SERIES_SOURCE } = await import("../../server/series_stock.js");
  const db = fakeD1();
  const volumes = [1, 2, 3, 4].map((n) => ({ title: `Band ${n}`, author: "Anna Autor", n, series: "Die Reihe" }));
  const first = await addSeriesVolumes(db, volumes, { now: 1, max: 3 });
  assert.deepEqual(first, { named: 4, added: 3, open: 1 });
  const second = await addSeriesVolumes(db, volumes, { now: 2, max: 3 });
  assert.deepEqual(second, { named: 4, added: 1, open: 0 });
  const { results } = await db.prepare("SELECT source FROM catalog").all();
  assert.equal(results.length, 4);
  assert.ok(results.every((r) => r.source === SERIES_SOURCE));
});
