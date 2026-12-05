// Tests: Goodreads-Export einlesen (js/data/csv.js)
import assert from "node:assert/strict";
import { test } from "node:test";

import { parseCsv, parseGoodreadsCsv } from "../../public/js/data/csv.js";
import { sampleBooks } from "./helpers.mjs";

test("Bücher mit allen Feldern", () => {
  const books = sampleBooks();
  assert.equal(books.length, 9);
  const odyssee = books[0];
  assert.equal(odyssee.title, "Odyssee");
  assert.equal(odyssee.year, -800);                 // Original Publication Year hat Vorrang
  assert.equal(odyssee.isbn, "9783000000001");      // ohne ="…"
  assert.equal(odyssee.dateRead, "2026-01-10");
  assert.equal(odyssee.review, "großartig\nwirklich");
  assert.equal(books[2].rating, 3.5);
  assert.equal(books[4].rating, null);               // 0 stars = not rated
  assert.equal(books[4].dateRead, null);
  assert.equal(books[1].readCount, 2);
  assert.deepEqual(books.map((b) => b.pos), [0, 1, 2, 3, 4, 5, 6, 7, 8]);
});

test("Anführungszeichen, Kommas und Zeilenumbrüche in Zellen", () => {
  assert.deepEqual(parseCsv('a,"b, c","d ""e""\nf"\r\n1,2,3'), [["a", "b, c", 'd "e"\nf'], ["1", "2", "3"]]);
});

test("Keine Goodreads-Datei", () => {
  assert.throws(() => parseGoodreadsCsv("Name,Alter\nA,1"), /Es fehlen die Spalten/);
});

test("BOM am Anfang stört nicht", () => {
  const books = parseGoodreadsCsv("﻿Book Id,Title,Author,My Rating,Exclusive Shelf\n1,T,A,0,read\n");
  assert.equal(books.length, 1);
});
