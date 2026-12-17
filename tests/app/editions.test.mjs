// One book per work in a profile (public/js/data/editions.js): two Goodreads editions of the same book.
import { test } from "node:test";
import assert from "node:assert/strict";
import { oneEditionPerWork } from "../../public/js/data/editions.js";

const book = (over) => ({ id: "", title: "", author: "", rating: null, dateRead: null, shelf: "read", review: "", pos: 0, ...over });

test("read with date and stars and read without anything: one book, the dated one", () => {
  const books = [
    book({ id: "1", title: "Becks letzter Sommer", author: "Benedict Wells", rating: 4, dateRead: "2023-08-09", pos: 0 }),
    book({ id: "2", title: "Becks letzter Sommer (Taschenbuch)", author: "Benedict Wells", pos: 1 }),
  ];
  const out = oneEditionPerWork(books);
  assert.deepEqual(out.map((b) => b.id), ["1"]);
});

test("read in one edition and on Want to Read in another: the read one stays, stars from either", () => {
  const books = [
    book({ id: "1", title: "Per Anhalter durch die Galaxis", author: "Douglas Adams", shelf: "to-read", rating: null, pos: 0 }),
    book({ id: "2", title: "Per Anhalter durch die Galaxis", author: "Douglas Adams", dateRead: "2026-07-08", pos: 1 }),
  ];
  const out = oneEditionPerWork(books);
  assert.equal(out.length, 1);
  assert.equal(out[0].id, "2");
  assert.equal(out[0].shelf, "read");
});

test("missing stars and review come from the dropped edition", () => {
  const books = [
    book({ id: "1", title: "Momo", author: "Michael Ende", dateRead: "2024-01-02" }),
    book({ id: "2", title: "Momo", author: "Michael Ende", rating: 5, review: "Schön", pos: 1 }),
  ];
  const [only] = oneEditionPerWork(books);
  assert.equal(only.id, "1");
  assert.equal(only.rating, 5);
  assert.equal(only.review, "Schön");
});

test("two read dates are two readings and stay apart; other authors and other books stay", () => {
  const books = [
    book({ id: "1", title: "Momo", author: "Michael Ende", dateRead: "2020-01-02" }),
    book({ id: "2", title: "Momo", author: "Michael Ende", dateRead: "2024-01-02" }),
    book({ id: "3", title: "Momo", author: "Someone Else", dateRead: "2024-01-02" }),
    book({ id: "4", title: "Die unendliche Geschichte", author: "Michael Ende" }),
  ];
  const out = oneEditionPerWork(books);
  assert.equal(out.length, 4);
  assert.equal(oneEditionPerWork(books), books, "nothing to merge: the same list");
});

test("accents and letter case do not make two books", () => {
  const books = [
    book({ id: "1", title: "Sturmhöhe", author: "Emily Brontë", dateRead: "2025-03-01" }),
    book({ id: "2", title: "STURMHOHE", author: "Emily Bronte", shelf: "to-read", pos: 1 }),
  ];
  assert.deepEqual(oneEditionPerWork(books).map((b) => b.id), ["1"]);
});
