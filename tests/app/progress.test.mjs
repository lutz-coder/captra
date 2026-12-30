// Own reading progress and the expectation it is compared with.
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeBook } from "../../public/js/data/books.js";
import * as languages from "../../public/js/stats/languages.js";
import { checkFraction, fractionToPercent, prefill } from "../../public/js/stats/own_progress.js";
import * as own from "../../public/js/stats/own_progress.js";
import * as places from "../../public/js/stats/places.js";
import { readingForecast } from "../../public/js/stats/reading_forecast.js";
import { TAGS, FEATURES, featureVector, inSeries, popularity, setReadersLookup, usable, useNewTags } from "../../public/js/stats/dna.js";
import { readerNorms, trainingRows, enjoyment } from "../../public/js/stats/taste.js";
import { sameSeries, seriesGate, seriesOf } from "../../public/js/stats/series.js";

const index = (key) => FEATURES.findIndex(([k]) => k === key);

const readBook = (title, author, rating, extra = {}) => makeBook({ id: title, title, author, rating, shelf: "read", dateRead: "2026-11-01", ...extra });

test("progress: entering, the last one per day, deleting", () => {
  let entries = own.addEntry({}, "Rote Kreuze", "2026-11-24", 50, "page");
  entries = own.addEntry(entries, "Rote Kreuze", "2026-11-25", 100, "page");
  entries = own.addEntry(entries, "Rote Kreuze", "2026-11-25", 120, "page");
  assert.deepEqual(entries.rotekreuze, [["2026-11-24", 50, "page"], ["2026-11-25", 120, "page"]]);
  assert.deepEqual(own.removeEntry(entries, "Rote Kreuze", "2026-11-24").rotekreuze, [["2026-11-25", 120, "page"]]);
  assert.deepEqual(own.removeEntry(own.removeEntry(entries, "Rote Kreuze", "2026-11-24"), "Rote Kreuze", "2026-11-25"), {});
  assert.equal(own.checkEntry(300, "page", 288), "Das Buch hat nur 288 Seiten.");
  assert.equal(own.checkEntry(101, "percent", 288), "Prozent gehen nur bis 100.");
  assert.equal(own.checkEntry(80, "percent", null), "");
  assert.equal(own.entryText(["2026-11-25", 144, "page"], 288), "Seite 144 von 288 (50 %)");
});

test("progress: expected against actual", () => {
  const today = "2026-11-25";
  const book = makeBook({ id: "1", title: "Rote Kreuze", author: "X", pages: 300, shelf: "currently-reading", dateStarted: "2026-11-20" });
  const entries = own.addEntry({}, "Rote Kreuze", "2026-11-24", 50, "percent");
  const item = { book, pages: 300, started: true, expectedOn: (day) => (day === today ? 0.4 : 0.3) };
  const c = own.compareProgress(item, own.entriesFor(entries, book), today);
  assert.equal(c.expected, 0.3);   // state until last night
  assert.equal(c.actual, 0.5);
  assert.equal(c.actualDay, "2026-11-24");
  assert.equal(c.diff, 20);
  assert.equal(own.compareText(c), "Erwartet heute ca. 30 % · eingetragen 50 % (24.11.), mindestens 20 % vor der Prognose");
  // entered before the start: does not count (belongs to an earlier session)
  const old = own.addEntry({}, "Rote Kreuze", "2026-11-01", 90, "percent");
  assert.equal(own.compareProgress(item, own.entriesFor(old, book), today).actual, null);
  // the forecast itself stays the same, whatever is entered
  const a = readingForecast([], [book], {}, today, 300, 30).items[0];
  assert.equal(a.progressKnown, undefined);
});

test("fraction calculator: 123 / 412 becomes a percentage, error for nonsense numbers", () => {
  assert.equal(fractionToPercent(123, 412), 30);
  assert.equal(fractionToPercent(412, 412), 100);
  assert.equal(fractionToPercent(500, 412), null);
  assert.equal(fractionToPercent(3, 0), null);
  assert.equal(checkFraction(123, 412), "");
  assert.match(checkFraction(5, NaN), /Gesamtzahl/);
  assert.match(checkFraction(500, 412), /nicht größer/);
});

test("prefilling progress: last entry in the chosen mode", () => {
  const entry = ["2026-11-20", 50, "percent"];
  assert.equal(prefill(entry, "percent", 400, 0), "50");
  assert.equal(prefill(entry, "page", 400, 0), "200");
  assert.equal(prefill(entry, "fraction", 400, 600), "300");
  assert.equal(prefill(entry, "page", 0, 0), "");   // without a page count it does not work
  assert.equal(prefill(["2026-11-20", 100, "page"], "page", 400, 0), "100");
  assert.equal(prefill(null, "percent", 400, 0), "");
});

test("the expectation is set at midnight: started today = 0 %, otherwise the state up to last night", async () => {
  const { compareProgress } = await import("../../public/js/stats/own_progress.js");
  const item = { started: true, pages: 400, book: { dateStarted: "2026-11-27" },
    expectedOn: (d) => (d < "2026-11-27" ? 0 : d === "2026-11-27" ? 0.03 : 0.1) };
  assert.equal(compareProgress(item, [], "2026-11-27").expected, 0);
  assert.equal(compareProgress(item, [], "2026-11-28").expected, 0.03);
  assert.equal(compareProgress(item, [], "2026-11-29").expected, 0.1);
});

test("an entry from today is compared with today's expectation", async () => {
  const { compareProgress, compareText } = await import("../../public/js/stats/own_progress.js");
  const item = { started: true, pages: 400, book: { dateStarted: "2026-11-26" },
    expectedOn: (d) => (d < "2026-11-26" ? 0 : d === "2026-11-26" ? 0.015 : 0.045) };
  const c = compareProgress(item, [["2026-11-27", 1, "percent"]], "2026-11-27");
  assert.equal(Math.round(100 * c.expected), 2);
  assert.equal(c.diff, -1);
  assert.match(compareText(c), /wie erwartet/);
});

test("an older entry is compared with the current expectation", async () => {
  const { compareProgress, compareText } = await import("../../public/js/stats/own_progress.js");
  const book = makeBook({ id: "p", title: "Die Partie seines Lebens", author: "Walter Tevis", pages: 251, shelf: "currently-reading", dateStarted: "2026-11-27" });
  const item = { book, pages: 251, started: true, expectedOn: (day) => ({ "2026-11-26": 0.2, "2026-11-27": 0.45, "2026-11-28": 0.65 })[day] || 0 };
  // 66 % on 27.11., today 65 % expected: at most "as expected", no longer "46 % ahead"
  const ahead = compareProgress(item, [["2026-11-27", 66, "percent"]], "2026-11-29");
  assert.equal(ahead.diff, 1);
  assert.match(compareText(ahead), /66 % \(27\.11\.\), wie erwartet/);
  // 30 % on 27.11., today 65 % expected: no statement, maybe read on
  const old = compareProgress(item, [["2026-11-27", 30, "percent"]], "2026-11-29");
  assert.equal(old.diff, null);
  assert.match(compareText(old), /seitdem nichts eingetragen/);
  // 90 % on 28.11.: at least 25 % ahead
  assert.match(compareText(compareProgress(item, [["2026-11-28", 90, "percent"]], "2026-11-29")), /mindestens 25 % vor der Prognose/);
});

test("start dates: the one you enter wins, the one the app saw fills gaps, never after the end", async () => {
  const { applyStartDates } = await import("../../public/js/stats/corrections.js");
  const { makeBook } = await import("../../public/js/data/books.js");
  const books = [
    makeBook({ id: "1", title: "Dune", shelf: "read", dateRead: "2026-11-20", dateStarted: "2026-11-01" }),
    makeBook({ id: "2", title: "Emma", shelf: "currently-reading" }),
    makeBook({ id: "3", title: "Circe", shelf: "read", dateRead: "2026-10-01" }),
  ];
  const out = applyStartDates(books, { dune: "2026-11-10", circe: "2026-10-05" }, { emma: "2026-12-01", circe: "2026-09-20" });
  assert.equal(out[0].dateStarted, "2026-11-10");   // yours wins over the data copy
  assert.equal(out[1].dateStarted, "2026-12-01");   // seen on the shelf
  assert.equal(out[2].dateStarted, "2026-09-20");   // yours is after the end: does not count
  assert.equal(applyStartDates(books, {}, {}), books);
});

test("all open books together: entered pages of all pages, books without an entry count 0", async () => {
  const { totalProgress } = await import("../../public/js/stats/own_progress.js");
  const item = (id, pages, expected) => ({ book: { id }, pages, started: true, expectedOn: () => expected });
  const entries = { a: [["2026-12-30", 100, "page"]], b: [["2026-12-30", 50, "percent"]], c: [], d: [] };
  const t = totalProgress([item("a", 400, 0.5), item("b", 200, 0.1), item("c", 300, 0.2), item("d", null, 0)], (i) => entries[i.book.id], "2026-12-31");
  assert.deepEqual(t, { read: 200, expected: 360, pages: 900, withoutEntry: 1 });
});
