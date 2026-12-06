// Friends: "Du und …" figures.
import test from "node:test";
import assert from "node:assert/strict";
import { figures } from "../../public/js/stats/friends.js";

const TODAY = "2026-12-06";
const book = (id, dateRead, extra = {}) => ({ id, title: `Buch ${id}`, author: "A", shelf: "read", dateRead, pages: 300, rating: 4, ...extra });

test("audiobook share comes from the formats chosen in the app, not from the Goodreads edition", () => {
  const books = [book("1", "2026-11-01"), book("2", "2026-10-01"), book("3", "2026-09-01"), book("4", "2026-08-01")];
  const f = figures(books, TODAY, { 1: "audio", 2: "audio", 3: "book" });
  assert.equal(f.books, 4);
  assert.equal(f.audio, 67);   // 2 of the 3 books with a chosen format
});

test("without any chosen format the Goodreads edition counts", () => {
  const books = [book("1", "2026-11-01", { binding: "Audible Audio" }), book("2", "2026-10-01", { binding: "Paperback" })];
  assert.equal(figures(books, TODAY, {}).audio, 50);
  assert.equal(figures([], TODAY, {}).audio, null);
});
