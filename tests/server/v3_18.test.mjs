// Tests: book brief (one AI request for everything), works and book stock, sparing AI,
// safety net, "Leute wie du" only with your own favourite books.
import assert from "node:assert/strict";
import { test } from "node:test";

import { makeBook } from "../../public/js/data/books.js";
import { importBooks } from "../../server/books.js";
import { ask, forgetGeminiModel } from "../../server/llm.js";
import { bookKey } from "../../server/places.js";
import { missingBriefs, parseBrief, readBriefs, briefRound, BRIEFS_PER_CALL, BRIEFS_PER_CALL_SMALL } from "../../server/briefs.js";
import { isClassicSource, nextThemes, parseCatalog, readCatalog, seedCatalog, TOPICS, trendingBooks, workKey } from "../../server/works.js";
import { run, summary } from "../../engine/compute.mjs";
import { workOf } from "../../engine/python_input.mjs";
import { fakeD1 } from "./fake_d1.mjs";

const axes = [3, 2, 4, 4, 2, 1, 1, 4];
const answer = (n, t, extra = {}) => ({ n, t, k: 1, o: `${t} (Original)`, en: `${t} EN`, de: t, j: 2001, g: 1960, r: "", b: 0, a: axes,
  s: ["familie", "gibt-es-nicht"], h: "us", l: ["US", "XX1", "GB", "IE"], z: "word ".repeat(40).trim(), ...extra });

test("3.18 Steckbrief: Antwort lesen, verrutschte Antworten verwerfen, Unsinn aussortieren", () => {
  const text = `Hier: ${JSON.stringify([answer(1, "Erstes Buch"), answer(2, "Ganz anderes Buch"), { n: 3, t: "Drittes", k: 0 }])}`;
  const parsed = parseBrief(text, ["Erstes Buch", "Zweites Buch", "Drittes"], 2026);
  assert.equal(parsed[1].known, true);
  assert.equal(parsed[1].original, "Erstes Buch (Original)");
  assert.deepEqual(parsed[1].dna.tags, ["familie"], "nur Schlagwörter aus der Liste");
  assert.deepEqual(parsed[1].setting, ["US", "GB"], "höchstens zwei gültige Länder");
  assert.equal(parsed[1].authorCountry, "US");
  assert.ok(parsed[1].summary.length > 100);
  assert.equal(parsed[2], undefined, "Titel passt nicht: verrutscht, später neu fragen");
  assert.deepEqual(parsed[3], { known: false });
  assert.equal(parseBrief("kaputt", ["A"]), null);
  // a year before the 12th birthday is impossible
  assert.equal(parseBrief(JSON.stringify([answer(1, "Buch A", { j: 1965 })]), ["Buch A"], 2026)[1].year, 0);
});

test("3.18 Steckbrief: eine Anfrage füllt book_facts, book_dna, book_places, Werk; danach nichts mehr offen", async () => {
  const db = fakeD1();
  const books = [{ key: "einwenigleben|yanagihara", title: "Ein wenig Leben", author: "Hanya Yanagihara", year: 2015 },
    { key: "unbekannt|niemand", title: "Unbekannt", author: "Niemand" }];
  const T = Date.parse("2026-12-02");
  const todo = await missingBriefs(db, books, T);
  assert.equal(todo.length, 2);
  let prompts = 0;
  const chatFn = async (env, messages) => {
    prompts += 1;
    assert.ok(messages[1].content.includes("Buch-DNA") || messages[1].content.includes("wie sich das Buch liest"));
    return { text: JSON.stringify([answer(1, "Ein wenig Leben", { o: "A Little Life", en: "A Little Life", de: "Ein wenig Leben", j: 2015 }), { n: 2, t: "Unbekannt", k: 0 }]) };
  };
  const r = await briefRound({ DB: db, GEMINI_API_KEY: "x" }, todo, { chatFn, now: T });
  assert.equal(prompts, 1, "EINE Anfrage für alles");
  assert.equal(r.saved, 2);
  const facts = await db.prepare("SELECT * FROM book_facts WHERE key = ?").bind("einwenigleben|yanagihara").first();
  assert.equal(facts.original, "A Little Life");
  assert.equal(facts.year, 2015);
  const dna = JSON.parse((await db.prepare("SELECT dna FROM book_dna WHERE key = ?").bind(bookKey("Ein wenig Leben", "Hanya Yanagihara")).first()).dna);
  assert.deepEqual(dna.axes, axes);
  const places = await db.prepare("SELECT * FROM book_places WHERE key = ?").bind(bookKey("Ein wenig Leben", "Hanya Yanagihara")).first();
  assert.equal(places.setting, "US,GB");
  const work = await db.prepare("SELECT * FROM works WHERE work = ?").bind(workKey("A Little Life", "Hanya Yanagihara")).first();
  assert.equal(work.title_de, "Ein wenig Leben");
  assert.equal(work.title_en, "A Little Life");
  const briefs = await readBriefs(db, ["einwenigleben|yanagihara"]);
  assert.equal(briefs["einwenigleben|yanagihara"].work, "alittlelife|yanagihara");
  // next night: nothing open (the unknown one only after 45 days and at most twice)
  assert.equal((await missingBriefs(db, books, T + 1000)).length, 0);
  assert.equal((await missingBriefs(db, books, T + 46 * 864e5)).length, 1);
});

test("3.18 Steckbrief: was schon einzeln gefragt wurde (Reihe + vollständige DNA), braucht keinen", async () => {
  const db = fakeD1();
  await db.prepare("INSERT INTO book_facts (key, series, n, original, year, born, checked) VALUES (?, '', 0, 'X', 2000, 0, 1)").bind("x|y").run();
  await db.prepare("INSERT INTO book_dna (key, dna, checked) VALUES (?, ?, 1)").bind(bookKey("X", "A Y"), JSON.stringify({ known: true, axes, tags: [] })).run();
  assert.equal((await missingBriefs(db, [{ key: "x|y", title: "X", author: "A Y" }])).length, 0);
  // answer shifted: nothing stored, the book stays open
  const todo = await missingBriefs(db, [{ key: "z|y", title: "Z", author: "A Y" }]);
  const r = await briefRound({ DB: db, GEMINI_API_KEY: "x" }, todo, { chatFn: async () => ({ text: JSON.stringify([answer(1, "Anderes")]) }) });
  assert.equal(r.saved, 0);
  assert.equal((await missingBriefs(db, [{ key: "z|y", title: "Z", author: "A Y" }])).length, 1);
  assert.equal(BRIEFS_PER_CALL, 12);
});

test("3.18 Vorrat: Themen reihum, KI-Liste lesen, Hardcover viel gelesen, Klassiker erkennen", async () => {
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

test("3.18 Werk: gleiches Buch in zwei Sprachen = gleiches Werk", () => {
  const briefs = { [workKey("Ein wenig Leben", "Hanya Yanagihara")]: { work: workKey("A Little Life", "Hanya Yanagihara") } };
  assert.equal(workOf({ title: "Ein wenig Leben", author: "Hanya Yanagihara" }, briefs), workOf({ title: "A Little Life", author: "Hanya Yanagihara" }, {}));
});

test("3.18 KI: kein Nachdenken, bei Überlastung gleich Groq statt noch ein Gemini-Modell", async () => {
  forgetGeminiModel();
  const calls = [];
  const fetchFn = async (url, init) => {
    const u = String(url);
    const body = init && init.body ? JSON.parse(init.body) : {};
    if (u.includes("googleapis")) {
      if (u.endsWith("/models")) return { ok: true, json: async () => ({ data: [{ id: "gemini-2.5-flash" }, { id: "gemini-2.5-flash-lite" }] }) };
      calls.push(`gemini:${body.model}:${body.reasoning_effort || "denkt"}`);
      return { ok: false, status: 503, text: async () => "overloaded" };
    }
    calls.push("groq");
    if (u.endsWith("/models")) return { ok: true, json: async () => ({ data: [{ id: "llama-3.3-70b-versatile" }] }) };
    return { ok: true, json: async () => ({ choices: [{ message: { content: "von Groq" } }] }) };
  };
  const r = await ask({ GEMINI_API_KEY: "g", GROQ_API_KEY: "q" }, [{ role: "user", content: "hi" }], { fetchFn });
  assert.equal(r.provider, "groq");
  assert.deepEqual(calls.filter((c) => c.startsWith("gemini")), ["gemini:gemini-2.5-flash:none"], "nur ein Gemini-Versuch, ohne Nachdenken");
});

test("3.18 KI: Modell, das Nachdenken nicht abschalten kann, wird einmal mit Nachdenken gefragt", async () => {
  forgetGeminiModel();
  const calls = [];
  const fetchFn = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body.reasoning_effort || "denkt");
    if (body.reasoning_effort) return { ok: false, status: 400, text: async () => "thinking cannot be disabled" };
    return { ok: true, json: async () => ({ choices: [{ message: { content: "ok" } }] }) };
  };
  const r = await ask({ GEMINI_API_KEY: "g" }, [{ role: "user", content: "hi" }], { fetchFn });
  assert.equal(r.text, "ok");
  assert.deepEqual(calls, ["none", "denkt"]);
  await ask({ GEMINI_API_KEY: "g" }, [{ role: "user", content: "hi" }], { fetchFn });
  assert.deepEqual(calls, ["none", "denkt", "denkt"], "gemerkt");
  forgetGeminiModel();
});

async function filledDb() {
  const db = fakeD1();
  const books = [];
  for (let i = 0; i < 30; i++) {
    books.push(makeBook({ id: String(i + 1), title: `Buch ${i}`, author: `Autorin Nr${i}`, shelf: "read", rating: (i % 5) + 1, pages: 300,
      dateRead: `2024-${String((i % 12) + 1).padStart(2, "0")}-10` }));
  }
  await importBooks(db, "anna-a1b2", books, { file: "export.csv", today: "2026-12-01" });
  return db;
}

test("3.18 Sicherheitsnetz: rechnet nur, wenn der letzte Lauf länger her ist", async () => {
  const db = await filledDb();
  const first = await run({ DB: db }, { lookups: false, today: "2026-12-01", log: () => {}, onlyIfNeeded: true });
  assert.ok(!first.skipped, "noch nie gerechnet");
  const second = await run({ DB: db }, { lookups: false, today: "2026-12-01", log: () => {}, onlyIfNeeded: true });
  assert.ok(second.skipped, "gerade erst gerechnet");
  assert.match(summary(second), /Sicherheitsnetz/);
  const normal = await run({ DB: db }, { lookups: false, today: "2026-12-01", log: () => {} });
  assert.ok(!normal.skipped, "der normale Lauf rechnet immer");
});

// No internet in the tests: otherwise Open Library trending (4.1.1) adds real books to the catalog on GitHub
const offline = async () => new Response("", { status: 503 });

test("3.18 Rechenwerk: Steckbriefe vor den Einzel-Nachfragen, Bericht nennt Steckbriefe und Vorrat", async () => {
  const db = await filledDb();
  const asked = [];
  const chatFn = async (env, messages) => {
    const content = messages[1].content;
    if (content.includes("Steckbrief")) {
      const titles = content.split("\n").filter((l) => /^\d+\. "/.test(l)).map((l) => l.match(/^\d+\. "(.*)" –/)[1]);
      asked.push(`steckbrief:${titles.length}`);
      return { text: JSON.stringify(titles.map((t, i) => answer(i + 1, t))) };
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

// ------------------------------------------------------------ 3.18.1

test("3.18.1 KI: abgeschaltete Modelle (404) zählen nicht als Versuch, werden danach übersprungen", async () => {
  forgetGeminiModel();
  const calls = [];
  const fetchFn = async (url, init) => {
    const u = String(url);
    if (u.endsWith("/models")) return { ok: true, json: async () => ({ data: ["gemini-2.0-flash", "gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-3-flash-preview"].map((id) => ({ id })) }) };
    const model = JSON.parse(init.body).model;
    calls.push(model);
    if (model !== "gemini-2.5-flash-lite") return { ok: false, status: model === "gemini-3-flash-preview" ? 503 : 404, text: async () => "lane" };
    return { ok: true, json: async () => ({ choices: [{ message: { content: "ok" } }] }) };
  };
  const r = await ask({ GEMINI_API_KEY: "g" }, [{ role: "user", content: "hi" }], { fetchFn });
  assert.equal(r.model, "gemini-2.5-flash-lite", "Vorschau überlastet (1 Versuch), 2.5-flash 404 (zählt nicht), dann lite");
  assert.deepEqual(calls, ["gemini-3-flash-preview", "gemini-2.5-flash", "gemini-2.5-flash-lite"]);
  forgetGeminiModel();
});

test("3.18.1 Steckbrief: kleine Pakete mit kürzerer Antwort, Anbieter wird gemeldet", async () => {
  const todo = Array.from({ length: 10 }, (_, i) => ({ key: `k${i}`, title: `Buch ${i}`, author: "A" }));
  let asked = null;
  const chatFn = async (env, messages, o) => { asked = o; return { text: "[]", provider: "groq" }; };
  const env = { GROQ_API_KEY: "q", DB: await fakeD1() };
  const r = await briefRound(env, todo, { chatFn, size: BRIEFS_PER_CALL_SMALL, now: Date.parse("2026-12-02") });
  assert.equal(r.asked, 4);
  assert.equal(todo.length, 6);
  assert.equal(r.provider, "groq");
  assert.ok(asked.maxTokens < 5000 && asked.maxTokens >= 1500);
});

test("3.18.1 Vorrat: abgeschnittene Antwort und ausgeschriebene Schlüssel werden trotzdem gelesen", () => {
  const cut = '[{"o":"Middlemarch","de":"Middlemarch","a":"George Eliot","j":1871},{"title":"Moby-Dick","author":"Herman Melville","year":1851},{"o":"Effi Br';
  const books = parseCatalog(cut, 2026);
  assert.deepEqual(books.map((b) => b.title), ["Middlemarch", "Moby-Dick"]);
  assert.equal(books[1].year, 1851);
  assert.deepEqual(parseCatalog("Tut mir leid, kann ich nicht.", 2026), []);
});

test("3.18.1 Steckbrief: abgeschnittene Antwort, Komma am Ende und {books: [...]} werden gelesen", () => {
  const full = JSON.stringify([answer(1, "Buch A"), answer(2, "Buch B")]);
  const cut = full.slice(0, full.length - 40);   // zweiter Eintrag abgebrochen
  assert.equal(parseBrief(cut, ["Buch A", "Buch B"], 2026)[1].known, true);
  assert.equal(parseBrief(cut, ["Buch A", "Buch B"], 2026)[2], undefined);
  assert.equal(parseBrief(full.replace(/\]$/, ",]"), ["Buch A", "Buch B"], 2026)[2].known, true);
  assert.equal(parseBrief(JSON.stringify({ books: [answer(1, "Buch A")] }), ["Buch A"], 2026)[1].known, true);
});

test("3.18.1 Steckbrief: nicht verstandene Antwort kommt als Probe in den Bericht", async () => {
  const todo = [{ key: "a", title: "Buch A", author: "X" }];
  const chatFn = async () => ({ text: "Entschuldigung, das kann ich nicht.", provider: "groq", model: "m1" });
  const r = await briefRound({ GROQ_API_KEY: "q", DB: fakeD1() }, todo, { chatFn, now: Date.parse("2026-12-02") });
  assert.match(r.error, /nicht verstanden \(m1: „Entschuldigung/);
});

test("3.18.1 Groq: leere Antwort (Denk-Modell) → nächstes Modell; gpt-oss denkt wenig", async () => {
  const { chat } = await import("../../server/groq.js");
  const bodies = [];
  const fetchFn = async (url, init) => {
    if (String(url).endsWith("/models")) return { ok: true, json: async () => ({ data: [{ id: "openai/gpt-oss-120b" }, { id: "llama-3.3-70b-versatile" }] }) };
    const body = JSON.parse(init.body);
    bodies.push(body);
    const content = body.model === "openai/gpt-oss-120b" ? "" : "ok";
    return { ok: true, json: async () => ({ choices: [{ message: { content }, finish_reason: content ? "stop" : "length" }] }) };
  };
  const r = await chat("q", [{ role: "user", content: "hi" }], { fetchFn, fixedModel: "openai/gpt-oss-120b" });
  assert.equal(r.text, "ok");
  assert.equal(bodies[0].reasoning_effort, "low");
  assert.equal(bodies[1].reasoning_effort, undefined);
});

// ------------------------------------------------------------ 3.19

test("3.19 Liste für das Python-Nachschlagen: alle Bücher, keine KI außer dem Vorrat, dann Schluss", async () => {
  const db = await filledDb();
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

test("3.19 Zweiter Lauf mit Python-Nachschlagen: keine Steckbrief-Anfragen, kein Vorrat, Hardcover nur aus der Tabelle", async () => {
  const db = await filledDb();
  const asked = [];
  const chatFn = async (env, messages) => { asked.push(messages[1].content.slice(0, 40)); return { text: "[]" }; };
  const fetchFn = async () => { throw new Error("Hardcover darf nicht gefragt werden"); };
  const report = await run({ DB: db, GEMINI_API_KEY: "x", HARDCOVER_TOKEN: "t" }, { today: "2026-12-01", log: () => {}, chatFn, fetchFn, minutes: 2, pythonLookups: true });
  assert.ok(!asked.some((a) => a.includes("Steckbrief") || a.includes("Nenne 30")), asked.join(" | "));
  assert.equal(report.hardcoverOpen, "Python");
  assert.equal(report.book_brief, undefined);
  assert.equal(report.profiles["anna-a1b2"].error, undefined);
});
