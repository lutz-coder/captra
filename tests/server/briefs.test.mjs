// Book briefs: one AI request per work fills facts, book DNA, places and titles.
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeBook } from "../../public/js/data/books.js";
import { importBooks } from "../../server/books.js";
import { ask, forgetGeminiModel } from "../../server/llm.js";
import { bookKey } from "../../server/places.js";
import { missingBriefs, parseBrief, readBriefs, briefRound, BRIEFS_PER_CALL, BRIEFS_PER_CALL_SMALL, ensureTables } from "../../server/briefs.js";
import { isClassicSource, nextThemes, parseCatalog, readCatalog, seedCatalog, TOPICS, trendingBooks, workKey } from "../../server/works.js";
import { run, summary, briefRank } from "../../engine/compute.mjs";
import { workOf } from "../../engine/python_input.mjs";
import { fakeD1 } from "./fake_d1.mjs";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { candidateKey } from "../../public/js/stats/recommend.js";
import { writeEntries } from "../../server/store.js";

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

const DNA = { known: true, axes: [3, 2, 4, 4, 2, 1, 1, 4], tags: ["nachdenklich"] };

const DAY = 24 * 3600 * 1000;

async function book_brief(db, title, author, data, { tries = 1, checked = Date.now() } = {}) {
  await ensureTables(db);
  await db.prepare("INSERT OR REPLACE INTO book_briefs (key, work, data, tries, checked) VALUES (?, ?, ?, ?, ?)")
    .bind(candidateKey(title, author), candidateKey(title, author), JSON.stringify(data), tries, checked).run();
}

test("brief: reading the answer, dropping shifted answers, sorting out nonsense", () => {
  const text = `Hier: ${JSON.stringify([briefAnswer(1, "Erstes Buch"), briefAnswer(2, "Ganz anderes Buch"), { n: 3, t: "Drittes", k: 0 }])}`;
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
  assert.equal(parseBrief(JSON.stringify([briefAnswer(1, "Buch A", { j: 1965 })]), ["Buch A"], 2026)[1].year, 0);
});

test("brief: one request fills book_facts, book_dna, book_places, work; nothing open afterwards", async () => {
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
    return { text: JSON.stringify([briefAnswer(1, "Ein wenig Leben", { o: "A Little Life", en: "A Little Life", de: "Ein wenig Leben", j: 2015 }), { n: 2, t: "Unbekannt", k: 0 }]) };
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

test("brief: what was already asked singly (series + complete DNA) needs none", async () => {
  const db = fakeD1();
  await db.prepare("INSERT INTO book_facts (key, series, n, original, year, born, checked) VALUES (?, '', 0, 'X', 2000, 0, 1)").bind("x|y").run();
  await db.prepare("INSERT INTO book_dna (key, dna, checked) VALUES (?, ?, 1)").bind(bookKey("X", "A Y"), JSON.stringify({ known: true, axes, tags: [] })).run();
  assert.equal((await missingBriefs(db, [{ key: "x|y", title: "X", author: "A Y" }])).length, 0);
  // answer shifted: nothing stored, the book stays open
  const todo = await missingBriefs(db, [{ key: "z|y", title: "Z", author: "A Y" }]);
  const r = await briefRound({ DB: db, GEMINI_API_KEY: "x" }, todo, { chatFn: async () => ({ text: JSON.stringify([briefAnswer(1, "Anderes")]) }) });
  assert.equal(r.saved, 0);
  assert.equal((await missingBriefs(db, [{ key: "z|y", title: "Z", author: "A Y" }])).length, 1);
  assert.equal(BRIEFS_PER_CALL, 12);
});

test("brief: small batches with shorter answers, provider is reported", async () => {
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

test("brief: cut-off answer, trailing comma and {books: [...]} are read", () => {
  const full = JSON.stringify([briefAnswer(1, "Buch A"), briefAnswer(2, "Buch B")]);
  const cut = full.slice(0, full.length - 40);   // zweiter Eintrag abgebrochen
  assert.equal(parseBrief(cut, ["Buch A", "Buch B"], 2026)[1].known, true);
  assert.equal(parseBrief(cut, ["Buch A", "Buch B"], 2026)[2], undefined);
  assert.equal(parseBrief(full.replace(/\]$/, ",]"), ["Buch A", "Buch B"], 2026)[2].known, true);
  assert.equal(parseBrief(JSON.stringify({ books: [briefAnswer(1, "Buch A")] }), ["Buch A"], 2026)[1].known, true);
});

test("brief: an answer that was not understood goes into the report as a sample", async () => {
  const todo = [{ key: "a", title: "Buch A", author: "X" }];
  const chatFn = async () => ({ text: "Entschuldigung, das kann ich nicht.", provider: "groq", model: "m1" });
  const r = await briefRound({ GROQ_API_KEY: "q", DB: fakeD1() }, todo, { chatFn, now: Date.parse("2026-12-02") });
  assert.match(r.error, /nicht verstanden \(m1: „Entschuldigung/);
});

test("brief rank: with valid DNA > known > unknown to the AI > none", () => {
  assert.equal(briefRank({ known: true, dna: DNA }), 2);
  assert.equal(briefRank({ known: true, dna: { known: false, axes: [] } }), 1);
  assert.equal(briefRank({ known: true }), 1);
  assert.equal(briefRank({ known: false }), 0);
  assert.equal(briefRank(null), -1);
});

test("brief: known but book DNA broken → ask again, at most twice", async () => {
  const db = fakeD1();
  const now = Date.UTC(2026, 11, 20);   // after the one-time re-ask of 4.1.9
  const b = { key: candidateKey("We Do Not Part", "Han Kang"), title: "We Do Not Part", author: "Han Kang", dnaKey: bookKey("We Do Not Part", "Han Kang") };
  await book_brief(db, b.title, b.author, { known: true, dna: { known: false, axes: [], tags: [] } }, { tries: 1, checked: now - 4 * DAY });
  assert.equal((await missingBriefs(db, [b], now)).length, 1, "kaputte DNA: noch einmal");
  await book_brief(db, b.title, b.author, { known: true, dna: { known: false, axes: [], tags: [] } }, { tries: 1, checked: now - DAY });
  assert.equal((await missingBriefs(db, [b], now)).length, 1, "ab 3.21.3 gleich beim nächsten Lauf");
  await book_brief(db, b.title, b.author, { known: true, dna: { known: false, axes: [], tags: [] }, sources: { description: true } }, { tries: 2, checked: now - 10 * DAY });
  assert.equal((await missingBriefs(db, [b], now)).length, 0, "nach zwei Versuchen (mit Beschreibung) nicht mehr");
  // asked without a Hardcover description → a third try, then stop
  await book_brief(db, b.title, b.author, { known: true, dna: { known: false, axes: [], tags: [] } }, { tries: 2, checked: now - 10 * DAY });
  assert.equal((await missingBriefs(db, [b], now)).length, 1, "dritter Versuch mit Beschreibung");
  await book_brief(db, b.title, b.author, { known: true, dna: { known: false, axes: [], tags: [] } }, { tries: 3, checked: now - 10 * DAY });
  assert.equal((await missingBriefs(db, [b], now)).length, 0, "nach drei Versuchen nicht mehr");
  await book_brief(db, b.title, b.author, { known: true, dna: DNA }, { tries: 1, checked: now - 10 * DAY });
  assert.equal((await missingBriefs(db, [b], now)).length, 0, "gültige DNA: fertig");
});

test("briefs with broken book DNA from before the fix are asked again, however often they were asked", async () => {
  const db = fakeD1();
  const now = Date.UTC(2026, 11, 7);
  const b = { key: candidateKey("We Do Not Part", "Han Kang"), title: "We Do Not Part", author: "Han Kang", dnaKey: bookKey("We Do Not Part", "Han Kang") };
  await book_brief(db, b.title, b.author, { known: true, dna: { known: false, axes: [], tags: [] } }, { tries: 3, checked: Date.UTC(2026, 11, 6, 1) });
  assert.equal((await missingBriefs(db, [b], now)).length, 1);
  await book_brief(db, b.title, b.author, { known: false }, { tries: 3, checked: Date.UTC(2026, 11, 6, 1) });
  assert.equal((await missingBriefs(db, [b], now)).length, 0, "unknown books keep their limit");
});

test("books the AI did not know are asked again once there is a blurb", async () => {
  const { unknownWithBlurb } = await import("../../server/briefs.js");
  const db = fakeD1();
  const entry = (title, author) => ({ key: candidateKey(title, author), title, author });
  await book_brief(db, "Das Licht", "T. C. Boyle", { known: false }, { tries: 2 });
  await book_brief(db, "Ohne Text", "A B", { known: false });
  await book_brief(db, "Schon gefragt", "C D", { known: false, sources: { description: true } });
  await book_brief(db, "Bekannt", "E F", { known: true, dna: DNA });
  const books = [entry("Das Licht", "T. C. Boyle"), entry("Ohne Text", "A B"), entry("Schon gefragt", "C D"), entry("Bekannt", "E F"), entry("Neu", "G H")];
  const asked = [];
  const details = async (title) => { asked.push(title); return { text: title === "Das Licht" ? "Ein Roman über Timothy Leary." : "" }; };
  const todo = await unknownWithBlurb(db, books, details);
  assert.deepEqual(asked.sort(), ["Das Licht", "Ohne Text"]);
  assert.deepEqual(todo.map((b) => [b.title, b.tries, b.blurb]), [["Das Licht", 2, "Ein Roman über Timothy Leary."]]);
  // a few per night, the next ones the night after
  const nights = [];
  for (const now of [0, DAY]) await unknownWithBlurb(db, books, async (title) => { nights.push(title); return { text: "" }; }, now, 1);
  assert.equal(new Set(nights).size, 2);
});
