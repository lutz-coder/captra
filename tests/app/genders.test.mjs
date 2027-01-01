// Gender of the author (stats/genders.js): own choice before Wikidata, report and shares.
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeBook } from "../../public/js/data/books.js";
import { authorsToAsk, genderInfo, genderReport, openAuthors, sharesOf } from "../../public/js/stats/genders.js";

const read = (id, author, rating, pages) => makeBook({ id, title: `Buch ${id}`, author, rating, pages, shelf: "read", dateRead: "2026-05-01" });

test("own choice per author before Wikidata, otherwise open", () => {
  const book = read("1", "Iny Lorentz", 4, 500);
  assert.deepEqual(genderInfo(book, {}, { "Iny Lorentz": "x" }), { gender: "x", source: "wikidata" });
  assert.deepEqual(genderInfo(book, { "Iny Lorentz": "w" }, { "Iny Lorentz": "x" }), { gender: "w", source: "own" });
  assert.equal(genderInfo(book, {}, { "Iny Lorentz": "" }).gender, "open", "not found on Wikidata");
  assert.equal(genderInfo(book, {}, {}).gender, "open");
  assert.equal(genderInfo(makeBook({ id: "2", title: "Ohne" }), {}, {}).gender, "open");
});

test("report: groups, shares that add up to 100, top authors, open books", () => {
  const books = [read("1", "A", 5, 300), read("2", "A", 4, 200), read("3", "B", 3, 400), read("4", "C", 4, 100), read("5", "D", null, 100)];
  const known = { A: "w", B: "m", C: "x" };
  const report = genderReport(books, {}, known);
  assert.equal(report.total, 4);
  assert.equal(report.open, 1);
  assert.deepEqual(report.groups.w, { count: 2, pages: 500, ratingAvg: 4.5, pagesAvg: 250 });
  assert.equal(report.groups.d.count, 0);
  assert.deepEqual(report.shares, { w: 50, m: 25, d: 0, x: 25 });
  assert.deepEqual(report.topAuthors.w, [["A", 2]]);
  assert.equal(genderReport([read("9", "Z", 4, 100)], {}, {}), null);
});

test("shares always add up to 100", () => {
  const shares = sharesOf({ w: 1, m: 1, d: 0, x: 1 }, 3);
  assert.equal(Object.values(shares).reduce((a, b) => a + b, 0), 100);
  assert.equal(shares.d, 0);
});

test("only authors not known yet are asked for, each once", () => {
  const books = [read("1", "A"), read("2", "A"), read("3", "B"), makeBook({ id: "4", title: "Ohne" })];
  assert.deepEqual(authorsToAsk(books, { B: "" }), ["A"]);
});

test("open authors: each once, most books first, never translators or known ones", () => {
  const books = [read("1", "A", 5, 300), read("2", "D", 4, 200), read("3", "C", 3, 400), read("4", "C", 4, 100)];
  assert.deepEqual(openAuthors(books, {}, { A: "w", C: "", D: "" }), [
    { author: "C", count: 2, title: "Buch 3" }, { author: "D", count: 1, title: "Buch 2" }]);
  assert.deepEqual(openAuthors(books, { C: "d", D: "x" }, { A: "w" }), []);
});
