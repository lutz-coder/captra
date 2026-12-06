import { test } from "node:test";
import assert from "node:assert/strict";
import { makeBook, titleKey } from "../../public/js/data/books.js";
import { merge } from "../../public/js/stats/live_shelf.js";

test("4.1.9: a book in the export without a page count (audiobook) takes the looked-up one", () => {
  const books = [makeBook({ id: "k", title: "Kafka am Strand", author: "Haruki Murakami", shelf: "currently-reading", pages: null })];
  const live = [{ reviewId: "1", title: "Kafka am Strand", shortTitle: "Kafka am Strand" }];
  const info = { [titleKey("Kafka am Strand")]: { pages: 467, author: "Haruki Murakami", v: 7 } };
  const result = merge(books, live, {}, "2026-12-06", info);
  assert.equal(result.reading[0].pages, 467);
  assert.equal(result.new.length, 0);
  const withPages = [makeBook({ id: "k", title: "Kafka am Strand", author: "Haruki Murakami", shelf: "currently-reading", pages: 640 })];
  assert.equal(merge(withPages, live, {}, "2026-12-06", info).reading[0].pages, 640, "the export's own count wins");
});
