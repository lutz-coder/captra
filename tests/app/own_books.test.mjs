// Your say over your own books: delete, bring back, correct (stats/own_books.js)
import assert from "node:assert/strict";
import { test } from "node:test";
import { READ, READING, TO_READ, makeBook } from "../../public/js/data/books.js";
import { applyAppBooks, bookAppKey, setAppBook } from "../../public/js/stats/app_books.js";
import { fingerprints, DESCENDING_FIRST, editBook, hideBook, restoreBook, tableRows, unhideByKey, withEdits, withoutHidden } from "../../public/js/stats/own_books.js";
import { prepareBooks } from "../../public/js/stats/profile_books.js";
import { DEFAULTS } from "../../public/js/ui/state.js";

const DAY = "2026-12-31";
const book = (id, title, fields = {}) => makeBook({ id, title, author: "Anna Autorin", shelf: READ, ...fields });
const titles = (books) => books.map((b) => b.title);

test("delete: the same book under another title goes, the right one stays; bringing it back works", () => {
  const books = [book("1", "Alter Name"), book("2", "Neuer Name")];
  const hidden = hideBook({}, books[0], "Alter Name", DAY);
  assert.deepEqual(titles(withoutHidden(books, hidden)), ["Neuer Name"]);
  assert.deepEqual(titles(withoutHidden(books, restoreBook(hidden, "1"))), ["Alter Name", "Neuer Name"]);
  // two entries with the same title: only the deleted one goes
  const twins = [book("1", "Momo"), book("2", "Momo")];
  assert.deepEqual(withoutHidden(twins, hideBook({}, twins[0], "Momo", DAY)).map((b) => b.id), ["2"]);
});

test("delete: stays away when the book gets another id (widget → export) or comes from the live shelf", () => {
  const hidden = hideBook({}, book("gr-review-9", "Momo"), "Momo", DAY);
  assert.deepEqual(withoutHidden([book("77", "Momo (Reihe, #1)")], hidden), []);
  // deleted under its export id, while the live shelf still has it as a book of its own (grid widget: no author)
  const exported = [book("77", "Momo")];
  const live = [makeBook({ id: "gr-review-9", title: "Momo", shelf: READING })];
  assert.deepEqual(withoutHidden(live, hideBook({}, exported[0], "Momo", DAY), exported), []);
});

test("delete: putting the book on a shelf again brings it back", () => {
  const b = book("1", "Momo");
  const hidden = hideBook(hideBook({}, b, "Momo", DAY), book("2", "Anderes"), "Anderes", DAY);
  assert.deepEqual(Object.keys(unhideByKey(hidden, { title: "Momo", author: "Anna Autorin" })), ["2"]);
  assert.deepEqual(Object.keys(unhideByKey(hidden, { title: "Neu", author: "X" })), ["1", "2"]);
});

test("corrections: only what you changed, the original comes back when a field is emptied", () => {
  const b = book("1", "Mono", { pages: 100, year: 1973 });
  let edits = editBook({}, b, "title", "Momo");
  edits = editBook(edits, b, "author", "Michael Ende");
  edits = editBook(edits, b, "pages", "304");
  const [changed] = withEdits([b], edits);
  assert.deepEqual([changed.title, changed.shownAs, changed.author, changed.sourceAuthor, changed.pages, changed.year], ["Mono", "Momo", "Michael Ende", "Anna Autorin", 304, 1973]);
  assert.equal(b.author, "Anna Autorin", "the original is not touched");
  // app entries still find the book: the key keeps the original author
  assert.equal(bookAppKey(changed), bookAppKey(b));
  const app = setAppBook({}, changed, { rating: 4 }, DAY);
  assert.equal(applyAppBooks([b], app).length, 1);
  assert.equal(applyAppBooks([b], app)[0].rating, 4);
  edits = editBook(edits, changed, "author", "");
  edits = editBook(edits, changed, "title", "Mono");
  assert.deepEqual(Object.keys(edits["1"]).sort(), ["key", "pages"]);
  assert.deepEqual(editBook(edits, changed, "pages", "abc"), {});
  assert.deepEqual(editBook({}, b, "id", "5"), {}, "only the known fields");
});

test("stars on a book read without a date do not make it read today", () => {
  const b = book("1", "Momo", { dateRead: null });
  assert.deepEqual([setAppBook({}, b, { rating: 5 }, DAY)[bookAppKey(b)].dateRead, setAppBook({}, b, { rating: 5 }, DAY)[bookAppKey(b)].undated], [null, true]);
  const wanted = book("2", "Neu", { shelf: TO_READ });
  assert.equal(setAppBook({}, wanted, { shelf: READ }, DAY)[bookAppKey(wanted)].dateRead, DAY);
});

test("the other profiles and the engine leave out deleted books too, also on the live shelf", () => {
  const settings = structuredClone(DEFAULTS);
  settings.goodreads_id = "1";
  const exportBooks = [book("1", "Momo", { dateRead: "2026-05-01" }), book("2", "Falsch", { shelf: READING }), book("3", "Jim Knopf", { shelf: READING, pages: 200 })];
  settings.hidden_books = hideBook({}, exportBooks[1], "Falsch", DAY);
  settings.book_edits = editBook({}, exportBooks[2], "pages", 250);
  const live = { fetched: 1, items: [{ reviewId: "8", title: "Falsch", shortTitle: "Falsch" }, { reviewId: "9", title: "Jim Knopf", shortTitle: "Jim Knopf" }], read: [] };
  const { books, current } = prepareBooks({ exportBooks, gdpr: null, settings, live, today: DAY });
  assert.deepEqual(titles(books), ["Momo", "Jim Knopf"]);
  assert.deepEqual(current.map((b) => [b.title, b.pages]), [["Jim Knopf", 250]]);
});

test("table: search, shelf, sorting; books without a value last in both directions", () => {
  const row = (b, extra = {}) => ({ book: b, title: b.title, author: b.author, shelfOrder: 0, format: "", language: "", ...extra });
  const rows = [row(book("1", "Zebra", { pages: 100 })), row(book("2", "Äpfel", { pages: 300 })), row(book("3", "Ohne Seiten")), row(book("4", "Birne", { shelf: TO_READ, pages: 200 }))];
  const ids = (options) => tableRows(rows, options).map((r) => r.book.id);
  assert.deepEqual(ids({ sort: "pages", descending: true }), ["2", "4", "1", "3"]);
  assert.deepEqual(ids({ sort: "pages", descending: false }), ["1", "4", "2", "3"]);
  assert.deepEqual(ids({ sort: "title", descending: false }), ["2", "4", "3", "1"]);
  assert.deepEqual(ids({ sort: "title", descending: false, shelf: TO_READ }), ["4"]);
  assert.deepEqual(ids({ query: "autorin zeb" }), ["1"]);
  assert.ok(DESCENDING_FIRST.has("rating") && !DESCENDING_FIRST.has("title"));
});

test("another profile's deleted books: of two entries with the same title only the deleted one goes", () => {
  const books = [book("1", "Momo"), book("2", "Momo"), book("3", "Anderes")];
  const hashed = fingerprints(hideBook({}, books[0], "Momo", DAY));
  assert.deepEqual(withoutHidden(books, { hashed }).map((b) => b.id), ["2", "3"]);
  // the server left it out already and says so: the other one stays
  assert.deepEqual(withoutHidden(books.slice(1), { hashed, gone: [hashed[0][0]] }).map((b) => b.id), ["2", "3"]);
  assert.ok(!JSON.stringify(hashed).toLowerCase().includes("momo"));
});
