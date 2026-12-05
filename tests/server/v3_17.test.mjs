// Tests: the JavaScript engine writes the input for the Python engine (engine/python_input.mjs).
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { makeBook } from "../../public/js/data/books.js";
import { importBooks } from "../../server/books.js";
import { bookKey } from "../../server/places.js";
import { writeEntries } from "../../server/store.js";
import { run } from "../../engine/compute.mjs";
import { fakeD1 } from "./fake_d1.mjs";

const PROFILE = "anna-a1b2";

test("3.17: Rechenwerk schreibt pro Profil eine Eingabe-Datei für Python", async () => {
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
