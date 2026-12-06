// Tests: book DNA from the brief, broken DNA asked again
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { makeBook } from "../../public/js/data/books.js";
import { candidateKey } from "../../public/js/stats/recommend.js";
import { importBooks } from "../../server/books.js";
import { bookKey } from "../../server/places.js";
import { writeEntries } from "../../server/store.js";
import { briefRank, run } from "../../engine/compute.mjs";
import { ensureTables, missingBriefs } from "../../server/briefs.js";
import { fakeD1 } from "./fake_d1.mjs";

const DNA = { known: true, axes: [3, 2, 4, 4, 2, 1, 1, 4], tags: ["nachdenklich"] };
const DAY = 24 * 3600 * 1000;

async function book_brief(db, title, author, data, { tries = 1, checked = Date.now() } = {}) {
  await ensureTables(db);
  await db.prepare("INSERT OR REPLACE INTO book_briefs (key, work, data, tries, checked) VALUES (?, ?, ?, ?, ?)")
    .bind(candidateKey(title, author), candidateKey(title, author), JSON.stringify(data), tries, checked).run();
}

test("brief rank: with valid DNA > known > unknown to the AI > none", () => {
  assert.equal(briefRank({ known: true, dna: DNA }), 2);
  assert.equal(briefRank({ known: true, dna: { known: false, axes: [] } }), 1);
  assert.equal(briefRank({ known: true }), 1);
  assert.equal(briefRank({ known: false }), 0);
  assert.equal(briefRank(null), -1);
});

test("engine: book DNA comes from the brief even when book_dna is empty (100 books of a friend profile)", async () => {
  const db = fakeD1();
  const ben = [makeBook({ id: "1", title: "Müdigkeitsgesellschaft", author: "Byung-Chul Han", shelf: "read", rating: 4, pages: 100, dateRead: "2026-06-01" })];
  await importBooks(db, "ben-c3d4", ben, { file: "export.csv", today: "2026-12-01" });
  await book_brief(db, "Müdigkeitsgesellschaft", "Byung-Chul Han", { known: true, dna: DNA, series: null });
  await writeEntries(db, [{ key: "p:ben-c3d4:goodreads_settings", value: JSON.stringify({ formats: {} }), t: 1 }]);
  const outputDir = await mkdtemp(join(tmpdir(), "engine-"));
  const report = await run({ DB: db }, { lookups: false, today: "2026-12-01", log: () => {}, outputDir });
  const data = JSON.parse(await readFile(join(outputDir, "ben-c3d4.json"), "utf8"));
  assert.deepEqual(data.books[0].dna.axes, DNA.axes);
  assert.equal(report.work.dnaFromBrief, 1);
  const saved = await db.prepare("SELECT dna FROM book_dna WHERE key = ?").bind(bookKey("Müdigkeitsgesellschaft", "Byung-Chul Han")).first();
  assert.ok(saved, "in book_dna gemerkt");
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

test("4.1.9: briefs with broken book DNA from before the fix are asked again, however often they were asked", async () => {
  const db = fakeD1();
  const now = Date.UTC(2026, 11, 7);
  const b = { key: candidateKey("We Do Not Part", "Han Kang"), title: "We Do Not Part", author: "Han Kang", dnaKey: bookKey("We Do Not Part", "Han Kang") };
  await book_brief(db, b.title, b.author, { known: true, dna: { known: false, axes: [], tags: [] } }, { tries: 3, checked: Date.UTC(2026, 11, 6, 1) });
  assert.equal((await missingBriefs(db, [b], now)).length, 1);
  await book_brief(db, b.title, b.author, { known: false }, { tries: 3, checked: Date.UTC(2026, 11, 6, 1) });
  assert.equal((await missingBriefs(db, [b], now)).length, 0, "unknown books keep their limit");
});

test("3.21.3 report: for \"no brief yet\" author, key and whether it is on the list", async () => {
  const { checkReport } = await import("../../engine/compute.mjs");
  const books = [makeBook({ id: "1", title: "Die schönste Version", author: "Ruth-Maria Thomas", shelf: "read" })];
  const { warnings } = checkReport({ books, dnaById: {}, hcByKey: {} }, { briefOf: () => null, listed: new Set() });
  assert.match(warnings[0], /Die schönste Version – Ruth-Maria Thomas \[dieschönsteversion\|thomas, steht NICHT auf der Liste\]/);
});
