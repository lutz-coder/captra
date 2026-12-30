// Friends: "Lesevergleich" figures.
import test from "node:test";
import assert from "node:assert/strict";
import { events, figures, markGone, seenShelf } from "../../public/js/stats/friends.js";
import { makeBook } from "../../public/js/data/books.js";

const TODAY = "2026-12-06";
const book = (id, dateRead, extra = {}) => ({ id, title: `Buch ${id}`, author: "A", shelf: "read", dateRead, pages: 300, rating: 4, ...extra });

test("audiobook share comes from the formats chosen in the app, not from the Goodreads edition", () => {
  const books = [book("1", "2026-11-01"), book("2", "2026-10-01"), book("3", "2026-09-01"), book("4", "2026-08-01")];
  const f = figures(books, TODAY, { 1: "audio", 2: "audio", 3: "book" });
  assert.equal(f.books, 4);
  assert.equal(f.audio, 67);   // 2 of the 3 books with a chosen format
});

test("without any chosen format the Goodreads edition counts", () => {
  const books = [book("1", "2026-11-01", { binding: "Audible Audio" }), book("2", "2026-10-01", { binding: "Paperback" })];
  assert.equal(figures(books, TODAY, {}).audio, 50);
  assert.equal(figures([], TODAY, {}).audio, null);
});

test("a friend's book you have too is your own copy (book page 'Bei dir')", async () => {
  const { ownCopy } = await import("../../public/js/stats/friends.js");
  const { makeBook: mk } = await import("../../public/js/data/books.js");
  const mine = [mk({ id: "1", title: "Die schönste Version: Roman", author: "Ruth-Maria Thomas", shelf: "read", rating: 4 }),
    mk({ id: "2", title: "Alice im Wunderland", author: "Lewis Carroll", shelf: "read" })];
  const theirs = mk({ id: "t9", title: "Die schönste Version", author: "Ruth-Maria  Thomas", shelf: "read" });
  assert.equal(ownCopy(theirs, mine).id, "1");
  assert.equal(ownCopy(mk({ id: "x", title: "Alice im Wunderland", author: "Jonathan Carroll" }), mine), null);   // another Carroll
  assert.equal(ownCopy(mk({ id: "y", title: "Momo", author: "Michael Ende" }), mine), null);
});

test("friends card: many saved books count fully but only the newest few are listed", async () => {
  const { bundle, MAX_ADDED } = await import("../../public/js/stats/friends.js");
  const { makeBook: mk } = await import("../../public/js/data/books.js");
  const events = [{ kind: "finished", date: "2026-12-06", book: mk({ id: "f", title: "Dune" }) },
    ...Array.from({ length: 12 }, (_, i) => ({ kind: "added", date: `2026-12-0${5 - Math.floor(i / 4)}`, book: mk({ id: `a${i}`, title: `Buch ${i}` }) }))];
  const [row] = bundle([{ profile: { id: "person-7" }, events }]);
  assert.equal(row.counts.added, 12);
  assert.equal(row.events.filter((e) => e.kind === "added").length, MAX_ADDED);
  assert.equal(row.moreAdded, 12 - MAX_ADDED);
  assert.equal(row.events[0].kind, "finished");
});

test("events: a book from the live shelf that the export already has as read is not 'freshly finished'", () => {
  const books = [makeBook({ id: "1", title: "Dune", author: "Frank Herbert", shelf: "read", dateRead: "2026-07-14" })];
  const live = [
    { kind: "finished", date: "2026-12-06", book: makeBook({ id: "new:9", title: "Dune (Dune, #1)", author: "Frank Herbert", shelf: "read" }) },
    { kind: "finished", date: "2026-12-06", book: makeBook({ id: "new:8", title: "Der Wüstenplanet", author: "Frank Herbert", shelf: "read", year: 0 }) },
    { kind: "finished", date: "2026-12-06", book: makeBook({ id: "new:7", title: "Circe", author: "Madeline Miller", shelf: "read" }) },
  ];
  const list = events(books, { current: [], live, today: "2026-12-07" });
  assert.deepEqual(list.map((e) => e.book.title), ["Der Wüstenplanet", "Circe"]);
});

test("friends live shelves: only books above everything seen before are fresh, gaps do not make books new", () => {
  const item = (id, rating = null) => ({ reviewId: id, title: `T${id}`, cover: "", rating, review: "", author: "A" });
  const items = {};
  seenShelf(items, [item(1), item(2), item(3)], { kind: "finished", custom: true, first: true, day: "2026-06-01" });
  assert.deepEqual(Object.values(items).map((x) => x.date), ["", "", ""], "first look: nothing is fresh");
  // a new book on top is fresh; one that turns up below known books (finished earlier) is not
  const r = seenShelf(items, [item(9), item(1), item(8), item(2), item(3)], { kind: "finished", custom: true, day: "2026-12-07" });
  assert.equal(r.changed, true);
  assert.equal(items["finished|9"].date, "2026-12-07");
  assert.equal(items["finished|8"].date, "", "below a book seen in June: not fresh");
  // the widget leaves books out once: they are only marked, and not new when they come back
  markGone(items, new Set(["finished|9"]), 1);
  assert.equal(items["finished|1"].gone, 1);
  seenShelf(items, [item(9), item(1), item(2)], { kind: "finished", custom: true, day: "2026-12-08" });
  assert.deepEqual([items["finished|1"].date, items["finished|1"].gone], ["", undefined]);
  // a book dated "today" by mistake below one seen earlier is repaired
  items["finished|2"].date = "2026-12-08";
  seenShelf(items, [item(9), item(1), item(2)], { kind: "finished", custom: true, day: "2026-12-08" });
  assert.equal(items["finished|2"].date, "");
  assert.equal(items["finished|9"].date, "2026-12-07", "the really new one keeps its day");
  // only the newest 10 of the long "read" list can be fresh
  const long = Array.from({ length: 12 }, (_, i) => item(100 + i));
  seenShelf(items, long, { kind: "finished", custom: true, day: "2026-12-09", recentCount: 10 });
  assert.equal(items["finished|111"].date, "");
  // a dated book below a newer one keeps its day at the next look
  const two = {};
  seenShelf(two, [item(1)], { kind: "finished", custom: true, first: true, day: "2026-12-20" });
  seenShelf(two, [item(2), item(1)], { kind: "finished", custom: true, day: "2026-12-22" });
  seenShelf(two, [item(3), item(2), item(1)], { kind: "finished", custom: true, day: "2026-12-24" });
  seenShelf(two, [item(3), item(2), item(1)], { kind: "finished", custom: true, day: "2026-12-26" });
  assert.deepEqual(["1", "2", "3"].map((id) => two[`finished|${id}`].date), ["", "2026-12-22", "2026-12-24"]);
  // entered later with an earlier read date (between two known ones): the day of the one above
  seenShelf(two, [item(3), item(4), item(2), item(1)], { kind: "finished", custom: true, day: "2026-12-28" });
  assert.equal(two["finished|4"].date, "2026-12-24");
  // marks are limited
  const many = {};
  for (let i = 0; i < 5; i += 1) many[`added|${i}`] = { kind: "added", gone: i + 1 };
  markGone(many, new Set(), 10, 3);
  assert.deepEqual(Object.keys(many).sort(), ["added|2", "added|3", "added|4"]);
});
