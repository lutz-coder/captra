// Tests: adding books in the app (wins over Goodreads), file for the Goodreads import,
// lanes and new files in the service worker.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";

import { DNF, READ, READING, TO_READ, makeBook } from "../../public/js/data/books.js";
import { appId, appKey, applyAppBooks, forGoodreads, goodreadsCsv, setAppBook } from "../../public/js/stats/app_books.js";
import { candidateKey } from "../../public/js/stats/recommend.js";

const book = (fields) => makeBook({ id: "1", title: "Die Verwandlung", author: "Franz Kafka", shelf: TO_READ, ...fields });

test("appKey ist derselbe Schlüssel wie bei den Vorschlägen (candidateKey)", () => {
  for (const [t, a] of [["Eragon (Eragon, #1)", "Christopher Paolini"], ["Die Verwandlung", "Franz Kafka"], ["Mama, bitte lern Deutsch", "Tahsim Durgun"], ["1984", "George Orwell"]]) {
    assert.equal(appKey(t, a), candidateKey(t, a));
  }
});

test("Eintrag in der App gilt vor dem Export: Regal, Sterne, Datum", () => {
  const exp = [book({ rating: null })];
  const own = setAppBook({}, exp[0], { shelf: READ, rating: 3.75 }, "2026-12-02");
  const out = applyAppBooks(exp, own);
  assert.equal(out.length, 1);
  assert.equal(out[0].id, "1");
  assert.equal(out[0].shelf, READ);
  assert.equal(out[0].rating, 3.75);
  assert.equal(out[0].dateRead, "2026-12-02");   // read without a date: today
  assert.equal(out[0].fromApp, true);
});

test("Buch, das nicht im Export steht, kommt als eigenes Buch dazu", () => {
  const found = { title: "Kairos", author: "Jenny Erpenbeck", pages: 416, year: 2021, isbn: "9783630876733", image: "https://x/y.jpg" };
  const own = setAppBook({}, found, { shelf: READING }, "2026-12-02");
  const out = applyAppBooks([book()], own);
  assert.equal(out.length, 2);
  const added = out[1];
  assert.equal(added.id, appId(appKey("Kairos", "Jenny Erpenbeck")));
  assert.equal(added.shelf, READING);
  assert.equal(added.pages, 416);
  assert.equal(added.dateRead, null);
  assert.equal(added.image, "https://x/y.jpg");
});

test("Regal ohne „Gelesen“ löscht das Datum, null löscht den Eintrag", () => {
  let own = setAppBook({}, book(), { shelf: READ, dateRead: "2026-11-30" }, "2026-12-02");
  assert.equal(Object.values(own)[0].dateRead, "2026-11-30");
  own = setAppBook(own, book(), { shelf: DNF }, "2026-12-02");
  assert.equal(Object.values(own)[0].dateRead, null);
  assert.equal(Object.values(own)[0].rating, null);
  const before = own;
  own = setAppBook(own, book(), null, "2026-12-02");
  assert.deepEqual(own, {});
  assert.equal(Object.keys(before).length, 1);   // the old object stays unchanged
});

test("Sterne allein ändern: Regal bleibt wie im Export", () => {
  const exp = book({ shelf: READ, dateRead: "2026-10-01", rating: 4 });
  const own = setAppBook({}, exp, { rating: 4.5 }, "2026-12-02");
  const e = Object.values(own)[0];
  assert.equal(e.shelf, READ);
  assert.equal(e.dateRead, "2026-10-01");
  assert.equal(e.rating, 4.5);
});

test("Goodreads-Datei: nur was dort fehlt oder anders ist, ganze Sterne, Datum mit Schrägstrich", () => {
  const exp = [book({ shelf: READ, rating: 4, dateRead: "2026-10-01" }), book({ id: "2", title: "Stiller", author: "Max Frisch", shelf: TO_READ })];
  let own = setAppBook({}, exp[0], { rating: 4.25 }, "2026-12-02");   // whole 4 → as on Goodreads
  own = setAppBook(own, exp[1], { shelf: READ, rating: 3.75, dateRead: "2026-12-01" }, "2026-12-02");
  own = setAppBook(own, { title: "Kairos, Roman", author: "Jenny Erpenbeck", isbn: "978-3-630-87673-3" }, { shelf: TO_READ }, "2026-12-02");
  const rows = forGoodreads(own, exp);
  assert.deepEqual(rows.map((r) => [r.entry.title, r.isNew, r.stars]), [["Stiller", false, 4], ["Kairos, Roman", true, 0]]);
  const csv = goodreadsCsv(rows).trim().split("\n");
  assert.equal(csv[0], "Title,Author,ISBN,ISBN13,My Rating,Date Read,Date Added,Bookshelves,Exclusive Shelf");
  assert.equal(csv[1], "Stiller,Max Frisch,,,4,2026/12/01,2026/12/02,read,read");
  assert.equal(csv[2], "\"Kairos, Roman\",Jenny Erpenbeck,,9783630876733,0,,2026/12/02,to-read,to-read");
});

test("Neue Dateien stehen im Service Worker, Version 3.20", () => {
  const sw = readFileSync(new URL("../../public/sw.js", import.meta.url), "utf8");
  for (const f of ["js/stats/app_books.js", "js/ui/book_search.js", "js/ui/edge_back.js"]) assert.ok(sw.includes(`"${f}"`), f);
  assert.match(sw, /VERSION = "(3\.2\d|[4-9]\.\d+)(\.\d+)?"/);
  const html = readFileSync(new URL("../../public/index.html", import.meta.url), "utf8");
  for (const id of ["book-search-input", "recs-lanes", "goodreads-file-btn"]) assert.ok(html.includes(`id="${id}"`), id);
  assert.match(html, /data-page="timeline" data-metric="books"/);
});
