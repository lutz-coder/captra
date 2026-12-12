// Tests for the 4.0 database migration (server/migrations.js): German table, column and JSON names → English.
import assert from "node:assert/strict";
import { test } from "node:test";

import { migrate } from "../../server/migrations.js";
import { fakeD1 } from "./fake_d1.mjs";

function oldDatabase() {
  const db = fakeD1();
  const raw = db.raw;
  raw.exec(`
    DROP TABLE IF EXISTS book_briefs; DROP TABLE IF EXISTS works; DROP TABLE IF EXISTS book_updates; DROP TABLE IF EXISTS hardcover_books;
    CREATE TABLE steckbrief (key TEXT PRIMARY KEY, werk TEXT NOT NULL, data TEXT NOT NULL, tries INTEGER NOT NULL, checked INTEGER NOT NULL);
    CREATE TABLE werke (werk TEXT PRIMARY KEY, original TEXT, titel_en TEXT, titel_de TEXT, autor TEXT, jahr INTEGER, angelegt INTEGER);
    CREATE TABLE book_stand (profile TEXT PRIMARY KEY, stand INTEGER NOT NULL, export_file TEXT NOT NULL, export_at INTEGER NOT NULL, gdpr_until TEXT NOT NULL);
    CREATE TABLE hardcover_books (key TEXT PRIMARY KEY, data TEXT NOT NULL, checked INTEGER NOT NULL);
    INSERT INTO steckbrief VALUES ('a|b', 'w1', '{"known":true,"quellen":{"hardcover":true,"beschreibung":false},"ohne_beschreibung":5}', 1, 1);
    INSERT INTO werke VALUES ('w1', 'Orig', 'En', 'De', 'Autorin', 1999, 7);
    INSERT INTO book_stand VALUES ('p', 123, '', 0, '');
    INSERT INTO hardcover_books VALUES ('x|y', '{"nur_reihe":true,"geprueft":1,"reihe":true,"id":3}', 1);
  `);
  return db;
}

test("migrate renames tables, columns and JSON fields and keeps the data", async () => {
  const db = oldDatabase();
  const done = await migrate(db);
  assert.ok(done.includes("table steckbrief → book_briefs"));
  const brief = await db.prepare("SELECT work, data FROM book_briefs").first();
  assert.equal(brief.work, "w1");
  assert.deepEqual(JSON.parse(brief.data), { known: true, sources: { hardcover: true, description: false }, no_description: 5 });
  const work = await db.prepare("SELECT work, title_en, title_de, author, year, created FROM works").first();
  assert.deepEqual({ ...work }, { work: "w1", title_en: "En", title_de: "De", author: "Autorin", year: 1999, created: 7 });
  assert.equal((await db.prepare("SELECT updated FROM book_updates WHERE profile = 'p'").first()).updated, 123);
  assert.deepEqual(JSON.parse((await db.prepare("SELECT data FROM hardcover_books").first()).data), { id: 3, series_only: true, checked_version: 1, series: true });
});

test("migrate twice changes nothing the second time", async () => {
  const db = oldDatabase();
  await migrate(db);
  assert.deepEqual(await migrate(db), []);
});

test("an empty new table made by schema.sql is replaced by the old one with data", async () => {
  const db = oldDatabase();
  db.raw.exec("CREATE TABLE book_briefs (key TEXT PRIMARY KEY, work TEXT NOT NULL, data TEXT NOT NULL, tries INTEGER NOT NULL, checked INTEGER NOT NULL)");
  await migrate(db);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM book_briefs").first()).n, 1);
});

test("a new database needs nothing", async () => {
  assert.deepEqual(await migrate(fakeD1()), []);
});

test("migrate adds a new column to an existing table, once, and keeps the rows", async () => {
  const db = fakeD1();
  db.raw.exec("CREATE TABLE IF NOT EXISTS notes_test (id TEXT PRIMARY KEY); INSERT INTO notes_test VALUES ('a');");
  const columnAdds = [["notes_test", "language", "TEXT NOT NULL DEFAULT ''"], ["missing_table", "x", "TEXT"]];
  assert.deepEqual(await migrate(db, { columnAdds }), ["column notes_test.language added"]);
  assert.deepEqual({ ...(await db.prepare("SELECT id, language FROM notes_test").first()) }, { id: "a", language: "" });
  assert.deepEqual(await migrate(db, { columnAdds }), [], "the second time nothing");
});

test("migrate reports old and new table both holding data and leaves both alone", async () => {
  const db = fakeD1();
  db.raw.exec(`CREATE TABLE wege (profile TEXT PRIMARY KEY, computed INTEGER, data TEXT); INSERT INTO wege VALUES ('old', 1, '{}');
    CREATE TABLE IF NOT EXISTS rec_lanes (profile TEXT PRIMARY KEY, computed INTEGER NOT NULL, data TEXT NOT NULL); INSERT INTO rec_lanes VALUES ('new', 2, '{}');`);
  const done = await migrate(db);
  assert.ok(done.includes("conflict: tables wege and rec_lanes both hold data, left both as they are"));
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM wege").first()).n, 1);
  assert.equal((await db.prepare("SELECT profile FROM rec_lanes").first()).profile, "new");
});

test("migrate reports how many rows a JSON rename changed and skips a column whose new name exists", async () => {
  const db = oldDatabase();
  db.raw.exec("INSERT INTO steckbrief VALUES ('c|d', 'w2', '{\"quellen\":{}}', 1, 1); ALTER TABLE werke ADD COLUMN title_en TEXT;");
  const done = await migrate(db);
  assert.ok(done.includes("json book_briefs.data $.quellen → $.sources (2 rows)"), done.join("\n"));
  assert.ok(!done.some((d) => d.startsWith("column works.titel_en")), "title_en already there: titel_en stays");
  assert.ok(done.includes("column works.autor → author"));
});

test("a JSON rename that found nothing left is marked done and skipped from then on (no full table scan)", async () => {
  const db = oldDatabase();
  const sql = [];
  const prepare = db.prepare.bind(db);
  db.prepare = (text) => { sql.push(text); return prepare(text); };
  const first = await migrate(db);
  assert.ok(first.some((c) => c.startsWith("json book_briefs.data $.quellen")));   // changed rows: not marked yet
  const updates = () => sql.filter((s) => /^UPDATE/.test(s.trim())).length;
  sql.length = 0;
  await migrate(db);   // found nothing: marked now
  assert.ok(updates() > 0);
  const marked = (await db.prepare("SELECT step FROM migrations_done").all()).results.map((r) => r.step);
  assert.ok(marked.includes("json book_briefs.data $.quellen"));
  sql.length = 0;
  assert.deepEqual(await migrate(db), []);
  assert.equal(updates(), 0);
});

test("schema: briefs can be looked up by work through an index (no full table read)", async () => {
  const db = fakeD1();
  const plan = db.raw.prepare("EXPLAIN QUERY PLAN SELECT work, data FROM book_briefs WHERE work IN (?, ?)").all("a", "b");
  assert.ok(plan.some((row) => /book_briefs_work/.test(row.detail)), JSON.stringify(plan));
});
