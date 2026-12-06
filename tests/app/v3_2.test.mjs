// Tests: language detection, own reading progress, counting countries.
import assert from "node:assert/strict";
import { test } from "node:test";

import { makeBook } from "../../public/js/data/books.js";
import * as languages from "../../public/js/stats/languages.js";
import * as own from "../../public/js/stats/own_progress.js";
import * as places from "../../public/js/stats/places.js";
import { readingForecast } from "../../public/js/stats/reading_forecast.js";

test("language from the ISBN", () => {
  assert.equal(languages.languageFromIsbn("9783257071665"), "de");
  assert.equal(languages.languageFromIsbn("3-257-07166-3"), "de");
  assert.equal(languages.languageFromIsbn("9780312577223"), "en");
  assert.equal(languages.languageFromIsbn("9798217077618"), null);   // 979-8: better not guess
  assert.equal(languages.languageFromIsbn(""), null);
});

test("language from the title", () => {
  assert.equal(languages.languageFromTitle("Jenseits von Eden (German Edition)"), "de");
  assert.equal(languages.languageFromTitle("Von Mäusen und Menschen"), "de");
  assert.equal(languages.languageFromTitle("The Book Thief"), "en");
  assert.equal(languages.languageFromTitle("Harry Potter and the Deathly Hallows (Harry Potter, #7)"), "en");
  assert.equal(languages.languageFromTitle("Yellowface"), null);
});

test("language: own choice before ISBN before title before author", () => {
  const books = [
    makeBook({ id: "1", title: "Vom Ende der Einsamkeit", author: "Benedict Wells", isbn: "9783257261554" }),
    makeBook({ id: "2", title: "Hard Land", author: "Benedict Wells" }),
    makeBook({ id: "3", title: "Normal People", author: "Sally Rooney" }),
    makeBook({ id: "4", title: "Paradise Garden", author: "Elena Fischer" }),
  ];
  const found = languages.detectLanguages(books, { 3: "de" });
  assert.deepEqual(found["1"], { lang: "de", source: "isbn" });
  assert.deepEqual(found["2"], { lang: "de", source: "author" });
  assert.deepEqual(found["3"], { lang: "de", source: "own" });
  assert.deepEqual(found["4"], { lang: "open", source: "open" });
  const report = languages.languageReport(books.map((b) => ({ ...b, shelf: "read", rating: 4 })), { 3: "en" }, books);
  assert.equal(report.total, 3);
  assert.equal(report.englishShare, 33);
});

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

test("progress: expected against actual (since 3.5)", () => {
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

test("counting countries and colour steps", () => {
  const books = [makeBook({ id: "1", title: "A" }), makeBook({ id: "2", title: "B" }), makeBook({ id: "3", title: "C" }), makeBook({ id: "4", title: "D" })];
  const known = { 1: { author: "IE", setting: ["IE", "GB"] }, 2: { author: "IE", setting: [] }, 3: { author: "", setting: ["US"] } };
  const byAuthor = places.countryCounts(books, known, "author");
  assert.deepEqual(byAuthor.countries, [{ code: "IE", count: 2, titles: ["A", "B"] }]);
  assert.equal(byAuthor.withoutPlace, 1);
  assert.equal(byAuthor.notYet, 1);
  const bySetting = places.countryCounts(books, known, "setting");
  assert.deepEqual(bySetting.countries.map((c) => c.code), ["GB", "IE", "US"]);
  assert.equal(places.shade(0, 10), 0);
  assert.equal(places.shade(1, 100), 1);
  assert.equal(places.shade(100, 100), 4);
});

test("setting countries yourself (since 3.2.1): your own choice wins, 'no place' is not missing", () => {
  const books = [makeBook({ id: "1", title: "A" }), makeBook({ id: "2", title: "B" }), makeBook({ id: "3", title: "C" }), makeBook({ id: "4", title: "D" })];
  const known = { 1: { author: "", setting: [] }, 2: { author: "", setting: [] }, 3: { author: "IE", setting: ["IE"] } };
  const own = { 1: { author: "DE" }, 2: { setting: [] }, 4: { setting: ["FR", "IT"] } };
  assert.deepEqual(places.placeOf("1", known, own), { author: "DE", setting: [], authorOwn: true, settingOwn: false });
  assert.equal(places.placeOf("5", known, own), null);
  const byAuthor = places.countryCounts(books, known, "author", own);
  assert.deepEqual(byAuthor.countries.map((c) => [c.code, c.count]), [["DE", 1], ["IE", 1]]);
  assert.deepEqual(byAuthor.missing.map((b) => b.id), ["2", "4"]);
  const bySetting = places.countryCounts(books, known, "setting", own);
  assert.deepEqual(bySetting.countries.map((c) => c.code), ["FR", "IE", "IT"]);
  // book 1: not found → missing; book 2: "no real place" set by you → not missing
  assert.deepEqual(bySetting.missing.map((b) => b.id), ["1"]);
  assert.equal(bySetting.withoutPlace, 2);
});
