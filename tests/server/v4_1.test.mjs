// Tests 4.1.1: Open Library trending in the book stock (the NYT Books API was closed in December 2026).
import assert from "node:assert/strict";
import { test } from "node:test";

import { OPENLIBRARY_SOURCE, openlibraryTrending, readCatalog, seedCatalog } from "../../server/works.js";
import { fakeD1 } from "./fake_d1.mjs";

const trending = { works: [
  { title: "Kafka on the Shore", author_name: ["Haruki Murakami"], first_publish_year: 2002 },
  { title: "James", author_name: ["Percival Everett"], first_publish_year: 2024 },
  { title: "James", author_name: ["Percival Everett"], first_publish_year: 2024 },
  { title: "Study Guide: James", author_name: ["SuperSummary"] },
  { title: "Ohne Autor" },
] };

test("4.1.1 Open Library: every work once, without study guides and without missing authors", () => {
  const books = openlibraryTrending(trending, 2026);
  assert.deepEqual(books.map((b) => b.title), ["Kafka on the Shore", "James"]);
  assert.equal(books[0].year, 2002);
  assert.ok(books.every((b) => b.source === OPENLIBRARY_SOURCE));
  assert.deepEqual(openlibraryTrending({}, 2026), []);
});

test("4.1.1 Open Library: one request per night, no key, errors go into the report", async () => {
  const db = fakeD1();
  const urls = [];
  const fetchFn = async (url) => { urls.push(url); return { ok: true, json: async () => trending }; };
  const report = await seedCatalog({ DB: db }, { fetchFn, now: Date.parse("2026-12-05") });
  assert.equal(urls.length, 1);
  assert.match(urls[0], /openlibrary\.org\/trending\/monthly\.json/);
  assert.deepEqual(report.openlibrary, { named: 2, added: 2 });
  assert.equal((await readCatalog(db)).filter((b) => b.source === OPENLIBRARY_SOURCE).length, 2);
  const again = await seedCatalog({ DB: db }, { fetchFn, now: Date.parse("2026-12-06") });
  assert.equal(again.openlibrary.added, 0, "schon im Vorrat");
  const failed = await seedCatalog({ DB: db }, { fetchFn: async () => ({ ok: false, status: 503 }), now: Date.now() });
  assert.equal(failed.openlibrary.error, "Open Library antwortet mit 503");
});
