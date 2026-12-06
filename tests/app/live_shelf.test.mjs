// Live shelf from the Goodreads widget (books not yet in the export).
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeBook, titleKey } from "../../public/js/data/books.js";
import { sameSeries, seriesGate, seriesOf } from "../../public/js/stats/series.js";
import { enjoyment } from "../../public/js/stats/taste.js";
import { merge } from "../../public/js/stats/live_shelf.js";

const readBook = (title, author, rating, extra = {}) => makeBook({ id: title, title, author, rating, shelf: "read", dateRead: "2026-11-01", ...extra });

test("settings of a widget book move to the export book", async () => {
  const { carryOver } = await import("../../public/js/stats/live_shelf.js");
  const formats = { "gr-review-9": "audio", "123": "book" };
  const languages = { "gr-review-9": "de" };
  const titles = { "gr-review-9": "pippilangstrumpf", "gr-review-7": "nochnichtda" };
  const books = [makeBook({ id: "555", title: "Pippi Langstrumpf (Pippi Langstrumpf, #1)", author: "Astrid Lindgren" })];
  assert.equal(carryOver({ formats, languages }, titles, books), true);
  assert.deepEqual(formats, { "123": "book", "555": "audio" });
  assert.deepEqual(languages, { "555": "de" });
  assert.deepEqual(titles, { "gr-review-7": "nochnichtda" });
  assert.equal(carryOver({ formats }, titles, books), false);
});

test("a book in the export without a page count (audiobook) takes the looked-up one", () => {
  const books = [makeBook({ id: "k", title: "Kafka am Strand", author: "Haruki Murakami", shelf: "currently-reading", pages: null })];
  const live = [{ reviewId: "1", title: "Kafka am Strand", shortTitle: "Kafka am Strand" }];
  const info = { [titleKey("Kafka am Strand")]: { pages: 467, author: "Haruki Murakami", v: 7 } };
  const result = merge(books, live, {}, "2026-12-06", info);
  assert.equal(result.reading[0].pages, 467);
  assert.equal(result.new.length, 0);
  const withPages = [makeBook({ id: "k", title: "Kafka am Strand", author: "Haruki Murakami", shelf: "currently-reading", pages: 640 })];
  assert.equal(merge(withPages, live, {}, "2026-12-06", info).reading[0].pages, 640, "the export's own count wins");
});
