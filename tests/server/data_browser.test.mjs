// Stored book data in Settings (read-only browser).
import assert from "node:assert/strict";
import { test } from "node:test";
import { readStore, storeCounts, STORE_TABLES } from "../../server/book_store.js";
import { parseDna } from "../../server/dna.js";
import { ask, hasAi } from "../../server/llm.js";
import { fakeD1 } from "./fake_d1.mjs";

test("stored book data: counting, searching, paging, only allowed tables", async () => {
  const db = fakeD1();
  for (let i = 0; i < 60; i++) {
    await db.prepare("INSERT INTO book_dna (key, dna, checked) VALUES (?, ?, ?)").bind(`buch ${String(i).padStart(2, "0")}|autorin`, '{"known":true}', 1).run();
  }
  await db.prepare("INSERT INTO book_dna (key, dna, checked) VALUES (?, ?, ?)").bind("circe|miller", '{"known":true}', 1).run();
  const counts = await storeCounts(db, true);
  assert.equal(counts.book_dna.count, 61);
  assert.equal(Object.keys(counts).length, Object.keys(STORE_TABLES).length);
  const first = await readStore(db, { table: "book_dna" });
  assert.equal(first.total, 61);
  assert.equal(first.rows.length, 50);
  assert.equal((await readStore(db, { table: "book_dna", offset: 50 })).rows.length, 11);
  const found = await readStore(db, { table: "book_dna", q: "Circe" });
  assert.equal(found.total, 1);
  assert.equal(found.rows[0].key, "circe|miller");
  assert.equal(await readStore(db, { table: "widget_books" }), null, "who reads what: only the admin");
  assert.equal((await storeCounts(db)).widget_books, undefined);
  assert.equal(await readStore(db, { table: "entries" }), null);   // not the settings and the book list
  assert.equal(await readStore(db, { table: "books; DROP TABLE covers" }), null);
});
