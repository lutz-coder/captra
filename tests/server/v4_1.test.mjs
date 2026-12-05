// Tests 4.1: New York Times bestsellers in the book stock.
import assert from "node:assert/strict";
import { test } from "node:test";

import { NYT_SOURCE, nytBooks, readCatalog, seedCatalog, titleCase } from "../../server/works.js";
import { fakeD1 } from "./fake_d1.mjs";

const overview = { results: { lists: [
  { list_name_encoded: "hardcover-fiction", books: [
    { title: "THE WOMEN", author: "Kristin Hannah" },
    { title: "JAMES", author: "Percival Everett" },
  ] },
  { list_name_encoded: "combined-print-and-e-book-fiction", books: [{ title: "THE WOMEN", author: "Kristin Hannah" }] },
  { list_name_encoded: "picture-books", books: [{ title: "A BEAR STORY", author: "Somebody" }] },
  { list_name_encoded: "hardcover-nonfiction", books: [{ title: "THE ANXIOUS GENERATION", author: "Jonathan Haidt and Someone Else" }] },
] } };

test("4.1 NYT: Titel in normaler Schreibweise, nur passende Listen, jedes Buch einmal", () => {
  assert.equal(titleCase("THE LORD OF THE RINGS"), "The Lord of the Rings");
  assert.equal(titleCase("A MAN CALLED OVE"), "A Man Called Ove");
  const books = nytBooks(overview);
  assert.deepEqual(books.map((b) => b.title), ["The Women", "James", "The Anxious Generation"]);
  assert.equal(books[2].author, "Jonathan Haidt", "nur die erste Person");
  assert.ok(books.every((b) => b.source === NYT_SOURCE));
});

test("4.1 NYT: nur mit Schlüssel, ein Abruf pro Nacht, Fehler landen im Bericht", async () => {
  const db = fakeD1();
  const urls = [];
  const fetchFn = async (url) => { urls.push(url); return { ok: true, json: async () => overview }; };
  const none = await seedCatalog({ DB: db }, { fetchFn, now: Date.parse("2026-12-05") });
  assert.equal(none.nyt, undefined, "ohne NYT_API_KEY kein Abruf");
  const report = await seedCatalog({ DB: db, NYT_API_KEY: "k" }, { fetchFn, now: Date.parse("2026-12-05") });
  assert.equal(urls.length, 1);
  assert.match(urls[0], /lists\/overview\.json\?api-key=k$/);
  assert.deepEqual(report.nyt, { named: 3, added: 3 });
  assert.equal((await readCatalog(db)).filter((b) => b.source === NYT_SOURCE).length, 3);
  const failed = await seedCatalog({ DB: db, NYT_API_KEY: "k" }, { fetchFn: async () => ({ ok: false, status: 429 }), now: Date.now() });
  assert.equal(failed.nyt.error, "NYT antwortet mit 429");
});
