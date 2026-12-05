// Tests for the engine (engine/compute.mjs): it learns with the data from D1 and stores what it learned.
import assert from "node:assert/strict";
import { test } from "node:test";

import { makeBook } from "../../public/js/data/books.js";
import { importBooks } from "../../server/books.js";
import { bookKey } from "../../server/places.js";
import { readEngineState } from "../../server/engine_state.js";
import { writeEntries } from "../../server/store.js";
import { prepareBooks, profileSettings, run } from "../../engine/compute.mjs";
import { remoteD1 } from "../../engine/d1.mjs";
import { readEntries } from "../../server/store.js";
import { fakeD1 } from "./fake_d1.mjs";

const PROFILE = "anna-a1b2";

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

test("3.15: D1 von außen: Anfragen gehen an die Cloudflare-API, Fehler werden gemeldet", async () => {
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
