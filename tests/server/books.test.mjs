// Tests for the book tables (server/books.js).
import assert from "node:assert/strict";
import { test } from "node:test";

import { clear, importBooks, importGdpr, listExports, readAll, readExport, readUpdated } from "../../server/books.js";
import { fakeD1 } from "./fake_d1.mjs";

const book = (id, title, extra = {}) => ({
  id, title, author: "Anna Autorin", rating: 4, avgRating: 3.9, pages: 300, year: 2020,
  dateRead: "2026-01-20", dateAdded: "2025-06-01", shelf: "read", isbn: "", binding: "Paperback",
  review: "", readCount: 1, ...extra,
});

test("importing an export and reading it back", async () => {
  const db = fakeD1();
  const result = await importBooks(db, "person-1-1", [book("1", "Eins"), book("2", "Zwei", { rating: null, dateRead: null })],
    { file: "export.csv", csv: "Book Id\n1", now: 1000, today: "2026-11-23" });
  assert.equal(result.count, 2);
  assert.deepEqual(result.added, ["Eins", "Zwei"]);
  const all = await readAll(db, "person-1-1");
  assert.equal(all.updated, 1000);
  assert.equal(all.exportFile, "export.csv");
  assert.deepEqual(all.books.map((b) => b.title), ["Eins", "Zwei"]);
  assert.equal(all.books[1].rating, null);
  assert.equal(all.books[1].dateRead, null);
  assert.equal(all.books[0].pos, 0);
  assert.equal(all.gdpr, null);
});

test("a new export is compared: new, changed, gone", async () => {
  const db = fakeD1();
  await importBooks(db, "p", [book("1", "Eins"), book("2", "Zwei")], { now: 1000 });
  const result = await importBooks(db, "p", [book("1", "Eins", { rating: 5 }), book("3", "Drei")], { now: 2000 });
  assert.deepEqual(result.added, ["Drei"]);
  assert.deepEqual(result.changed, ["Eins"]);
  assert.deepEqual(result.removed, ["Zwei"]);
  const all = await readAll(db, "p");
  assert.deepEqual(all.books.map((b) => [b.id, b.rating]), [["1", 5], ["3", 4]]);
  assert.equal(await readUpdated(db, "p"), 2000);
});

test("profiles stay separate", async () => {
  const db = fakeD1();
  await importBooks(db, "a", [book("1", "Eins")], { now: 1 });
  await importBooks(db, "b", [book("1", "Anders")], { now: 2 });
  assert.equal((await readAll(db, "a")).books[0].title, "Eins");
  assert.equal((await readAll(db, "b")).books[0].title, "Anders");
});

test("wrong values are not taken over", async () => {
  const db = fakeD1();
  await importBooks(db, "p", [book("1", "Eins", { pages: "viele", dateRead: "gestern", readCount: "x" })], { now: 1 });
  const [b] = (await readAll(db, "p")).books;
  assert.equal(b.pages, null);
  assert.equal(b.dateRead, null);
  assert.equal(b.readCount, 0);
});

test("only the last two exports stay as a backup", async () => {
  const db = fakeD1();
  for (const now of [1, 2, 3]) await importBooks(db, "p", [book("1", "Eins")], { file: `e${now}.csv`, csv: `csv ${now}`, now });
  const list = await listExports(db, "p");
  assert.deepEqual(list.map((e) => e.file), ["e3.csv", "e2.csv"]);
  assert.equal((await readExport(db, "p", 3)).csv, "csv 3");
});

test("replacing the data copy and reading it back", async () => {
  const db = fakeD1();
  await importBooks(db, "p", [book("1", "Eins")], { now: 1 });
  await importGdpr(db, "p", {
    until: "2026-11-06",
    sessions: [{ title: "Eins", start: "2026-01-01", end: "2026-01-20", state: "COMPLETED" }],
    progress: [{ title: "Eins", at: "2026-01-10T08:00:00", percent: 40 }, { title: "Eins", at: "2026-01-12T08:00:00", page: 200 }],
  }, 5);
  const all = await readAll(db, "p");
  assert.equal(all.updated, 5);
  assert.equal(all.gdpr.until, "2026-11-06");
  assert.deepEqual(all.gdpr.sessions, [{ title: "Eins", start: "2026-01-01", end: "2026-01-20", state: "COMPLETED" }]);
  assert.deepEqual(all.gdpr.progress, [{ title: "Eins", at: "2026-01-10T08:00:00", percent: 40 },
    { title: "Eins", at: "2026-01-12T08:00:00", page: 200 }]);
  await importGdpr(db, "p", { until: "2026-11-07", sessions: [], progress: [] }, 6);
  assert.deepEqual((await readAll(db, "p")).gdpr.sessions, []);
});

test("deleting: only the data copy, then everything", async () => {
  const db = fakeD1();
  await importBooks(db, "p", [book("1", "Eins")], { now: 1, csv: "x" });
  await importGdpr(db, "p", { until: "2026-11-06", sessions: [{ title: "Eins", start: "", end: "", state: "READING" }] }, 2);
  await clear(db, "p", "gdpr", 3);
  let all = await readAll(db, "p");
  assert.equal(all.gdpr, null);
  assert.equal(all.books.length, 1);
  assert.equal(all.updated, 3);
  await clear(db, "p", "all");
  all = await readAll(db, "p");
  assert.equal(all.books.length, 0);
  assert.equal(all.updated, 0);
  assert.deepEqual(await listExports(db, "p"), []);
});
