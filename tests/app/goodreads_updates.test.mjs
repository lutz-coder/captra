// Your Goodreads updates taken into your settings (stats/goodreads_updates.js)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { applyUpdates } from "../../public/js/stats/goodreads_updates.js";
import { mergeProgress } from "../../public/js/stats/spotify_progress.js";
import { parseUpdates } from "../../server/goodreads_updates.js";

const HTML = readFileSync(new URL("../server/fixtures/goodreads_updates.html", import.meta.url), "utf8");

test("goodreads updates: start days, read days of live-shelf books, progress; each entry once", () => {
  const entries = parseUpdates(HTML, "1001", "2026-12-08");
  const settings = { started_seen: { kafkaamstrand: "2026-12-06" }, live_read_seen: { 77: "", 78: "2026-12-05" } };
  const read = [{ reviewId: "77", title: "Tom Sawyer", shortTitle: "Tom Sawyer" }, { reviewId: "78", title: "Fourth Wing (Flammengeküsst, #1)", shortTitle: "Fourth Wing" }];
  assert.equal(applyUpdates(settings, entries, read), true);
  assert.equal(settings.started_seen.kafkaamstrand, "2026-12-04");          // the earlier day wins
  assert.equal(settings.started_seen.dersilbernesessel, "2026-12-04");
  assert.deepEqual(settings.live_read_seen, { 77: "2026-12-04", 78: "2026-12-03" });   // rating day, also for "not fresh"
  assert.equal(settings.started_seen.offenesee, undefined);                 // a liked update of someone else
  // the same again: nothing new; what you changed meanwhile stays
  settings.started_seen.kafkaamstrand = "2026-12-01";
  assert.equal(applyUpdates(settings, entries, read), false);
  assert.equal(settings.started_seen.kafkaamstrand, "2026-12-01");
  // a book not yet on the live shelf "read" is remembered as finished right away (the widget lags behind)
  assert.ok(settings.gr_applied.some((id) => id.startsWith("rated:2471572")));
  assert.deepEqual(settings.gr_finished["book-2471572"], {
    day: "2026-12-08", title: "Der silberne Sessel (Die Chroniken von Narnia, #6)", author: "C.S. Lewis", kind: "rated", rating: 3.25, review: "",
  });
  assert.equal(settings.gr_finished["9151512200"].review, "gute Kapitel");   // by review number when the feed has one
});

test("goodreads updates: finished wins over an earlier review; old finished books are forgotten", () => {
  const settings = { gr_finished: { 5: { day: "2026-06-01", title: "Alt", kind: "finished" } } };
  applyUpdates(settings, [
    { id: "finished:9:2026-12-10", day: "2026-12-10", who: "1", kind: "finished", bookId: "9", title: "Neu", reviewId: "50" },
    { id: "rated:9:2026-12-06", day: "2026-12-06", who: "1", kind: "rated", bookId: "9", title: "Neu", reviewId: "50", rating: null, review: "schön" },
  ]);
  assert.deepEqual(settings.gr_finished, { 50: { day: "2026-12-10", title: "Neu", author: "", kind: "finished", rating: null, review: "schön" } });
});

test("goodreads updates: page and percent become progress, your own entry of the day wins", () => {
  const entries = [
    { id: "page:5:2026-12-08:121", day: "2026-12-08", who: "1", kind: "page", page: 121, pages: 268, title: "Offene See" },
    { id: "percent:5:2026-12-06:20", day: "2026-12-06", who: "1", kind: "percent", percent: 20, title: "Offene See" },
  ];
  const settings = { own_progress: { offenesee: [["2026-12-08", 130, "page"]] } };
  applyUpdates(settings, entries);
  assert.deepEqual(settings.gr_progress.offenesee, [["2026-12-06", 20, "percent", "goodreads"], ["2026-12-08", 45, "percent", "goodreads"]]);
  assert.deepEqual(mergeProgress(settings.own_progress, settings.gr_progress).offenesee,
    [["2026-12-06", 20, "percent", "goodreads"], ["2026-12-08", 130, "page"]]);
});

test("friends: stored updates count without waiting for that person to open captra", async () => {
  const { prepareBooks } = await import("../../public/js/stats/profile_books.js");
  const { DEFAULTS } = await import("../../public/js/ui/state.js");
  const settings = { ...structuredClone(DEFAULTS), goodreads_id: "5" };
  const updates = [{ id: "finished:1:2026-12-30", kind: "finished", day: "2026-12-30", title: "Momo", author: "Michael Ende", bookId: "1", reviewId: "11" }];
  const { books } = prepareBooks({ exportBooks: [], gdpr: null, settings, live: null, updates, today: "2026-12-31" });
  assert.deepEqual(books.map((b) => [b.title, b.shelf, b.dateRead]), [["Momo", "read", "2026-12-30"]]);
});

test("friends: the newer look at a shelf wins, the stored one of their own device or the one on the server", async () => {
  const { prepareBooks } = await import("../../public/js/stats/profile_books.js");
  const { DEFAULTS } = await import("../../public/js/ui/state.js");
  const item = (id, title) => ({ reviewId: id, title, shortTitle: title, author: "A. Autorin", rating: null, review: "" });
  const live = { fetched: 1000, items: [item("1", "Altes Buch")], read: [] };
  const widget = { "started|2": { kind: "started", reviewId: "2", title: "Neues Buch", author: "A. Autorin", date: "2026-12-30", position: 0 },
    "finished|1": { kind: "finished", reviewId: "1", title: "Altes Buch", author: "A. Autorin", date: "2026-12-30", position: 0 } };
  const run = (checked) => prepareBooks({ exportBooks: [], gdpr: null, settings: { ...structuredClone(DEFAULTS), goodreads_id: "5" }, live, widget, checked, today: "2026-12-31" });
  const newer = run({ started: 2000, finished: 2000 });
  assert.deepEqual(newer.current.map((b) => [b.title, b.dateStarted]), [["Neues Buch", "2026-12-30"]]);
  assert.deepEqual(newer.books.map((b) => [b.title, b.dateRead]), [["Altes Buch", "2026-12-30"]]);
  assert.deepEqual(run({ started: 500, finished: 500 }).current.map((b) => b.title), ["Altes Buch"]);
});
