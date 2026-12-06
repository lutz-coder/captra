// Tests: the engine delivers everything the app would otherwise look up itself (rechenstand_daten),
// and "Jetzt neu berechnen" starts the engine on GitHub (server/engine_start.js).
import assert from "node:assert/strict";
import { test } from "node:test";

import { makeBook } from "../../public/js/data/books.js";
import { importBooks } from "../../server/books.js";
import { bookKey } from "../../server/places.js";
import { readEngineState, saveData } from "../../server/engine_state.js";
import { engineStatus, startEngine } from "../../server/engine_start.js";
import { writeEntries } from "../../server/store.js";
import { appData, reviewStamp, run } from "../../engine/compute.mjs";
import { fakeD1 } from "./fake_d1.mjs";

const PROFILE = "anna-a1b2";

async function filledDb() {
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

test("3.16: the engine saves book DNA and more for the app, readEngineState delivers it", async () => {
  const { db, books } = await filledDb();
  const report = await run({ DB: db }, { lookups: false, today: "2026-12-01", log: () => {} });
  assert.equal(report.profiles[PROFILE].error, undefined, report.profiles[PROFILE].error);
  assert.equal(report.profiles[PROFILE].data, true, "Daten gespeichert");
  const updated = await readEngineState(db, PROFILE);
  assert.ok(updated.data, "Daten da");
  assert.ok(Array.isArray(updated.data.pool));
  for (const b of books) assert.ok(updated.data.dna[b.id], `DNA für ${b.title}`);
  for (const key of ["facts", "notes", "sizes"]) assert.equal(typeof updated.data[key], "object");
});

test("3.16: reviews under the same key as in the app (id|stars|text length)", () => {
  const book = makeBook({ id: "7", title: "A", author: "B", shelf: "read", rating: 4, review: "Sehr schön erzählt, gern wieder." });
  assert.equal(reviewStamp(book), `7|4|${book.review.length}`);
  const data = appData({ books: [book], current: [] }, { pool: [], dna: { 7: { known: true }, 8: { known: true } }, facts: {}, tone: { 7: 1 }, notes: { 7: { p: ["sprache"], k: [] } }, sizes: {} });
  assert.deepEqual(data.notes, { [reviewStamp(book)]: { t: 1, p: ["sprache"], k: [] } });
  assert.deepEqual(Object.keys(data.dna), ["7"], "nur DNA der eigenen Bücher und des Pools");
});

test("3.16: without engine data (run from 3.15) readEngineState gives data: null, data that is too large is not saved", async () => {
  const db = fakeD1();
  await db.prepare("INSERT INTO engine_state (profile, computed, training, hardcover, report) VALUES (?, ?, ?, ?, ?)").bind(PROFILE, 1, "{}", "{}", "{}").run();
  assert.equal((await readEngineState(db, PROFILE)).data, null);
  assert.equal(await saveData(db, PROFILE, { data: { pool: "x".repeat(2_000_000) } }), false);
  assert.equal(await saveData(db, PROFILE, { data: { pool: [] } }), true);
  assert.deepEqual((await readEngineState(db, PROFILE)).data, { pool: [] });
});

test("3.16: \"compute now\" starts the workflow on GitHub", async () => {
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
