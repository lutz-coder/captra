// Language of a book (German/English).
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeBook, withoutEdition } from "../../public/js/data/books.js";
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
    makeBook({ id: "5", title: "Die Wahrheit über das Lügen", author: "Benedict Wells" }),
    makeBook({ id: "6", title: "Becks letzter Sommer", author: "Benedict Wells" }),
    makeBook({ id: "7", title: "Der Alchimist", author: "Paulo Coelho" }),
    makeBook({ id: "8", title: "Eleven Minutes", author: "Paulo Coelho" }),
    makeBook({ id: "3", title: "Normal People", author: "Sally Rooney" }),
    makeBook({ id: "4", title: "Paradise Garden", author: "Elena Fischer" }),
  ];
  const found = languages.detectLanguages(books, { 3: "de" });
  assert.deepEqual(found["1"], { lang: "de", source: "isbn" });
  assert.deepEqual(found["2"], { lang: "de", source: "author" });
  assert.deepEqual(found["3"], { lang: "de", source: "own" });
  assert.deepEqual(found["4"], { lang: "open", source: "open" });
  assert.equal(found["8"].lang, "open", "one other book by the author is no proof: the sorting page asks");
  const report = languages.languageReport(books.map((b) => ({ ...b, shelf: "read", rating: 4 })), { 3: "en" }, books);
  assert.equal(report.total, 6);
  assert.equal(report.englishShare, 17);
});

test("language: the edition named in the title still counts after it was cut off", () => {
  const books = [
    makeBook({ id: "1", title: "David Copperfield (German Edition)", author: "Charles Dickens", shelf: "read" }),
    makeBook({ id: "2", title: "Oliver Twist", author: "Charles Dickens", isbn: "9783257261554" }),
    makeBook({ id: "3", title: "A Tale of Two Cities", author: "Charles Dickens" }),
  ].map(withoutEdition);
  assert.equal(books[0].title, "David Copperfield");
  assert.deepEqual(languages.languageInfo(books[0], {}, books), { lang: "de", source: "title" });
  assert.equal("editionLanguage" in withoutEdition(makeBook({ id: "4", title: "Emma (Kindle Edition)" })), false);
  // a book that is not in the list yet is judged together with the others by the author
  const started = makeBook({ id: "9", title: "Hard", author: "Benedict Wells" });
  const wells = ["Vom Ende der Einsamkeit", "Becks letzter Sommer", "Die Wahrheit über das Lügen"]
    .map((title, i) => makeBook({ id: `w${i}`, title, author: "Benedict Wells" }));
  assert.deepEqual(languages.languageInfo(started, {}, wells), { lang: "de", source: "author" });
});
