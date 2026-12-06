// World map: countries of authors and settings.
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeBook } from "../../public/js/data/books.js";
import * as languages from "../../public/js/stats/languages.js";
import * as own from "../../public/js/stats/own_progress.js";
import * as places from "../../public/js/stats/places.js";
import { readingForecast } from "../../public/js/stats/reading_forecast.js";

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

test("setting countries yourself: your own choice wins, 'no place' is not missing", () => {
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
