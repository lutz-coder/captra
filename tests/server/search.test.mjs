// Book search.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fromHardcover, fromOpenLibrary, searchBooks } from "../../server/search.js";
import { readEngineState } from "../../server/engine_state.js";

const hcData = {
  search: {
    results: JSON.stringify({ hits: [
      { document: { id: 2, title: "Kairos", author_names: ["Jenny Erpenbeck"], release_year: 2021, pages: 416, rating: 3.9, ratings_count: 900, isbns: ["9781529115314", "9783630876733"], image: { url: "https://img/k.jpg" } } },
      { document: { id: 3, title: "Kairos (kleine Ausgabe)", author_names: ["Jenny Erpenbeck"], ratings_count: 2 } },
      { document: { title: "" } },
    ] }),
  },
};

test("Hardcover hits: most ratings first, German ISBN preferred, only https images", () => {
  const books = fromHardcover(hcData);
  assert.equal(books.length, 2);
  assert.equal(books[0].title, "Kairos");
  assert.equal(books[0].isbn, "9783630876733");
  assert.equal(books[0].image, "https://img/k.jpg");
  assert.equal(books[0].source, "Hardcover");
  assert.equal(books[1].image, "");
});

test("Open Library: cover by cover id", () => {
  const books = fromOpenLibrary({ docs: [{ title: "Stiller", author_name: ["Max Frisch"], first_publish_year: 1954, cover_i: 7, isbn: ["9783518367056"] }] });
  assert.equal(books[0].image, "https://covers.openlibrary.org/b/id/7-M.jpg");
  assert.equal(books[0].year, 1954);
});

test("without a Hardcover key: Open Library; search too short: nothing", async () => {
  const urls = [];
  const fetchFn = async (url) => { urls.push(String(url)); return { ok: true, json: async () => ({ docs: [{ title: "Stiller", author_name: ["Max Frisch"] }] }) }; };
  assert.deepEqual(await searchBooks({}, "s", fetchFn), { books: [] });
  const result = await searchBooks({}, "Stiller Frisch", fetchFn);
  assert.equal(result.books[0].source, "Open Library");
  assert.ok(urls[0].startsWith("https://openlibrary.org/search.json"));
});

test("Open Library unreachable: error instead of a crash", async () => {
  const result = await searchBooks({}, "Stiller", async () => ({ ok: false, status: 503 }));
  assert.deepEqual(result.books, []);
  assert.match(result.error, /503/);
});
