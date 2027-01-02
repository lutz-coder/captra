// Books entered in the app (they win over the Goodreads export) and the file back to Goodreads.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, existsSync } from "node:fs";
import { DNF, READ, READING, TO_READ, makeBook } from "../../public/js/data/books.js";
import { appId, appKey, applyAppBooks, entryOf, forGoodreads, goodreadsCsv, savedOnShelf, setAppBook } from "../../public/js/stats/app_books.js";
import { merge } from "../../public/js/stats/live_shelf.js";
import { candidateKey } from "../../public/js/stats/recommend.js";
import { readYears } from "../../public/js/stats/common.js";

const book = (fields) => makeBook({ id: "1", title: "Die Verwandlung", author: "Franz Kafka", shelf: TO_READ, ...fields });

const PUBLIC_URL = new URL("../../public/", import.meta.url);

const readPublic = (name) => readFileSync(new URL(name, PUBLIC_URL), "utf8");

test("appKey is the same key as for suggestions (candidateKey)", () => {
  for (const [t, a] of [["Eragon (Eragon, #1)", "Christopher Paolini"], ["Die Verwandlung", "Franz Kafka"], ["Mama, bitte lern Deutsch", "Tahsim Durgun"], ["1984", "George Orwell"]]) {
    assert.equal(appKey(t, a), candidateKey(t, a));
  }
});

test("an entry in the app beats the export: shelf, stars, date", () => {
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

test("a book that is not in the export is added as its own book", () => {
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

test("a shelf other than \"read\" deletes the date, null deletes the entry", () => {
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

test("changing only the stars: the shelf stays as in the export", () => {
  const exp = book({ shelf: READ, dateRead: "2026-10-01", rating: 4 });
  const own = setAppBook({}, exp, { rating: 4.5 }, "2026-12-02");
  const e = Object.values(own)[0];
  assert.equal(e.shelf, READ);
  assert.equal(e.dateRead, "2026-10-01");
  assert.equal(e.rating, 4.5);
});

test("Goodreads file: only what is missing or different there, whole stars, date with slashes", () => {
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

test("read earlier: read, but without a date (not today either)", () => {
  const found = { title: "Kairos", author: "Jenny Erpenbeck", pages: 416 };
  const own = setAppBook({}, found, { shelf: READ, undated: true }, "2026-12-03");
  const entry = own[appKey("Kairos", "Jenny Erpenbeck")];
  assert.equal(entry.undated, true);
  assert.equal(entry.dateRead, null);
  const out = applyAppBooks([book()], own);
  assert.equal(out[1].shelf, READ);
  assert.equal(out[1].dateRead, null);
  assert.equal(out[1].undated, true);
  assert.equal(out[1].rating, null, "Sterne sind freiwillig");
  assert.deepEqual(readYears(out), [], "zählt in keinem Jahr");
});

test("read earlier: adding stars keeps it without a date, a date makes it normal again", () => {
  let own = setAppBook({}, book(), { shelf: READ, undated: true }, "2026-12-03");
  own = setAppBook(own, book(), { rating: 4.25 }, "2026-12-03");
  let entry = own[appKey("Die Verwandlung", "Franz Kafka")];
  assert.equal(entry.undated, true);
  assert.equal(entry.dateRead, null);
  assert.equal(entry.rating, 4.25);
  own = setAppBook(own, book(), { dateRead: "2019-05-01" }, "2026-12-03");
  entry = own[appKey("Die Verwandlung", "Franz Kafka")];
  assert.equal(entry.undated, false);
  assert.equal(entry.dateRead, "2019-05-01");
});

test("read earlier for a book from the export: the Goodreads date no longer counts", () => {
  const exp = [book({ shelf: READ, dateRead: "2024-01-01", rating: 3 })];
  const out = applyAppBooks(exp, setAppBook({}, exp[0], { shelf: READ, undated: true }, "2026-12-03"));
  assert.equal(out[0].dateRead, null);
  assert.equal(out[0].undated, true);
});

test("Goodreads file: read earlier without a date, no difference when Goodreads has none either", () => {
  const exp = [book({ shelf: READ, dateRead: null, rating: 4 })];
  const own = setAppBook({}, exp[0], { shelf: READ, undated: true, rating: 4 }, "2026-12-03");
  assert.equal(forGoodreads(own, exp).length, 0);
  const rows = forGoodreads(own, []);
  assert.equal(rows.length, 1);
  const line = goodreadsCsv(rows).trim().split("\n")[1].split(",");
  assert.equal(line[5], "", "Date Read leer");
});

test("saved suggestions move to Will ich lesen once, own books stay as they are", () => {
  const books = [makeBook({ id: "1", title: "Dune", author: "Frank Herbert", shelf: READ })];
  const feedback = {
    "dune|herbert": ["saved", "2026-11-01", "Dune", "Frank Herbert"],
    "circe|miller": ["saved", "2026-11-02", "Circe", "Madeline Miller"],
    "emma|austen": ["never", "2026-11-03", "Emma", "Jane Austen"],
  };
  const out = savedOnShelf({}, feedback, books, "2026-12-06");
  assert.equal(out.changed, true);
  assert.deepEqual(Object.keys(out.appBooks), [appKey("Circe", "Madeline Miller")]);   // Dune is read: no app entry
  assert.equal(out.appBooks[appKey("Circe", "Madeline Miller")].shelf, TO_READ);
  assert.equal(out.appBooks[appKey("Circe", "Madeline Miller")].dateAdded, "2026-11-02");
  assert.equal(out.feedback["circe|miller"][0], "saved");   // learning signal stays
  assert.equal(out.feedback["circe|miller"][4], "shelf");
  assert.deepEqual(out.feedback["emma|austen"], feedback["emma|austen"]);
  // second time (or after "Eintrag löschen"): nothing comes back
  const again = savedOnShelf({}, out.feedback, books, "2026-12-07");
  assert.equal(again.changed, false);
  assert.deepEqual(again.appBooks, {});
});

test("a book marked read on Goodreads after the app entry counts as read (Goodreads is newer)", async () => {
  const { applyAppBooks, appKey, forGoodreads } = await import("../../public/js/stats/app_books.js");
  const { makeBook } = await import("../../public/js/data/books.js");
  const book = makeBook({ id: "1", title: "Der Junge muss an die frische Luft", author: "Hape Kerkeling", shelf: "read", dateRead: "2026-12-15", rating: 3 });
  const key = appKey(book.title, book.author);
  const entry = (fields) => ({ [key]: { title: book.title, author: book.author, dateAdded: "2026-12-13", changed: "2026-12-13", ...fields } });
  const later = applyAppBooks([book], entry({ shelf: "to-read" }))[0];
  assert.equal(later.shelf, "read");
  assert.equal(later.dateRead, "2026-12-15");
  assert.deepEqual(forGoodreads(entry({ shelf: "to-read" }), [book]), [], "nothing to send back to Goodreads");
  // an entry made after the Goodreads read still wins (you changed your mind in the app)
  assert.equal(applyAppBooks([book], entry({ shelf: "did-not-finish", changed: "2026-12-16" }))[0].shelf, "did-not-finish");
  // your own read date or stars in the app always win
  assert.equal(applyAppBooks([book], entry({ shelf: "read", dateRead: "2026-12-14", rating: 4 }))[0].dateRead, "2026-12-14");
});

test("an entry Goodreads has overtaken: the window ignores it, new stars or a review leave the book read", () => {
  const read = book({ shelf: READ, dateRead: "2026-12-28", rating: 4 });
  const key = appKey(read.title, read.author);
  const old = { [key]: { title: read.title, author: read.author, shelf: READING, rating: null, dateRead: null, dateAdded: "2026-12-01", changed: "2026-12-21", review: "Gut." } };
  const shown = applyAppBooks([read], old)[0];
  assert.equal(entryOf(old, shown), undefined);
  const after = setAppBook(old, shown, { rating: 4.5 }, "2027-01-02");
  const now = applyAppBooks([read], after)[0];
  assert.deepEqual([now.shelf, now.dateRead, now.rating, now.review], [READ, "2026-12-28", 4.5, "Gut."]);
  assert.ok(entryOf(after, now), "the new entry counts");
  // started on Goodreads after "Will ich lesen" in the app: the live shelf shows it as being read
  const wanted = { [key]: { ...old[key], shelf: TO_READ, shelfDay: "2026-12-21" } };
  const waiting = applyAppBooks([book({ shelf: TO_READ })], wanted);
  const live = [{ title: read.title, shortTitle: read.title, reviewId: "7" }];
  const [started] = merge(waiting, live, { 7: "2026-12-25" }, "2027-01-02").reading;
  assert.equal(entryOf(wanted, started), undefined);
  assert.equal(setAppBook(wanted, started, { review: "Gut!" }, "2027-01-02")[key].shelf, READING);
  // not overtaken: as before
  const open = book({ shelf: READING });
  assert.equal(entryOf(old, applyAppBooks([open], old)[0]).shelf, READING);
});

test("a book marked read in the app is not reread because Goodreads still has it on currently-reading", async () => {
  const { merge } = await import("../../public/js/stats/live_shelf.js");
  const item = { title: "Peculiar Stars", shortTitle: "Peculiar Stars", reviewId: "1", cover: "" };
  const reading = (own, seen) => merge(applyAppBooks([], own), [item], { 1: seen }, "2027-01-05").reading.map((b) => b.shelf);
  const own = setAppBook({}, { title: "Peculiar Stars", author: "Rebecca Yarros" }, { shelf: READ, rating: 4 }, "2027-01-01");
  assert.deepEqual(reading(own, "2026-12-17"), []);
  assert.deepEqual(reading(own, "2027-01-04"), [READING], "on the shelf again after the entry: a reread");
  // new stars later do not move the day of the shelf
  assert.deepEqual(reading(setAppBook(own, { title: "Peculiar Stars", author: "Rebecca Yarros" }, { rating: 5 }, "2027-01-05"), "2027-01-04"), [READING]);
});

test("captra without Goodreads: a book you are reading according to the app stays", async () => {
  const { merge } = await import("../../public/js/stats/live_shelf.js");
  const own = setAppBook({}, { title: "The Midnight Library", author: "Matt Haig" }, { shelf: READING }, "2027-01-01");
  const fromGoodreads = makeBook({ id: "9", title: "Dune", author: "Frank Herbert", shelf: READING });
  const { reading, gone } = merge(applyAppBooks([fromGoodreads], own), [], {}, "2027-01-05");
  assert.deepEqual(reading.map((b) => b.title), ["The Midnight Library"]);
  assert.deepEqual(gone.map((b) => b.title), ["Dune"]);
});

test("your own review: wins over Goodreads, stays when other things change, can be empty", async () => {
  const { withLiveRatings } = await import("../../public/js/stats/live_shelf.js");
  const exp = [makeBook({ id: "1", title: "Dune", author: "Frank Herbert", shelf: READ, dateRead: "2026-12-01", review: "von Goodreads" })];
  let own = setAppBook({}, exp[0], { rating: 4 }, "2027-01-01");
  assert.equal(applyAppBooks(exp, own)[0].review, "von Goodreads");
  own = setAppBook(setAppBook(own, exp[0], { review: "meine" }, "2027-01-01"), exp[0], { rating: 5 }, "2027-01-02");
  const [book] = applyAppBooks(exp, own);
  assert.deepEqual([book.review, book.rating], ["meine", 5]);
  // a friend's device also knows their Goodreads widget: the app entry still wins
  assert.equal(withLiveRatings([book], [{ title: "Dune", shortTitle: "Dune", rating: 2, review: "alt" }])[0], book);
  assert.equal(applyAppBooks(exp, setAppBook(own, exp[0], { review: "" }, "2027-01-03"))[0].review, "");
  assert.equal(applyAppBooks([], own)[0].review, "meine");
});

test("\"Unknown Author\" from Goodreads: the author the app looked up", async () => {
  const { withKnownAuthors } = await import("../../public/js/stats/live_shelf.js");
  const books = [makeBook({ title: "Er hat dich", author: "Unknown Author" }), makeBook({ title: "Anderes", author: "Unknown Author" })];
  const out = withKnownAuthors(books, { erhatdich: { author: "Franziska Saxler", v: 9 } });
  assert.deepEqual(out.map((b) => b.author), ["Franziska Saxler", "Unknown Author"]);
  assert.equal(out[0].sourceAuthor, "Unknown Author");
});

test("long reviews show their beginning", async () => {
  const { beginning } = await import("../../public/js/ui/review_text.js").catch(() => ({}));
  if (!beginning) return;   // needs a browser
  assert.equal(beginning("kurz"), "kurz");
  assert.equal(beginning("eins zwei, drei vier", 12), "eins zwei …");
});
