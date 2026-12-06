// Live shelf from the Goodreads widget (books not yet in the export).
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeBook, titleKey } from "../../public/js/data/books.js";
import { sameSeries, seriesGate, seriesOf } from "../../public/js/stats/series.js";
import { enjoyment } from "../../public/js/stats/taste.js";
import { finished, merge, newestRated, parseWidget, withLiveRatings } from "../../public/js/stats/live_shelf.js";

const readBook = (title, author, rating, extra = {}) => makeBook({ id: title, title, author, rating, shelf: "read", dateRead: "2026-11-01", ...extra });

test("settings of a widget book move to the export book", async () => {
  const { carryOver } = await import("../../public/js/stats/live_shelf.js");
  const formats = { "gr-review-9": "audio", "123": "book" };
  const languages = { "gr-review-9": "de" };
  const titles = { "gr-review-9": "pippilangstrumpf", "gr-review-7": "nochnichtda" };
  const books = [makeBook({ id: "555", title: "Pippi Langstrumpf (Pippi Langstrumpf, #1)", author: "Astrid Lindgren" })];
  assert.equal(carryOver({ formats, languages }, titles, books), true);
  assert.deepEqual(formats, { "123": "book", "555": "audio" });
  assert.deepEqual(languages, { "555": "de" });
  assert.deepEqual(titles, { "gr-review-7": "nochnichtda" });
  assert.equal(carryOver({ formats }, titles, books), false);
});

test("a book in the export without a page count (audiobook) takes the looked-up one", () => {
  const books = [makeBook({ id: "k", title: "Kafka am Strand", author: "Haruki Murakami", shelf: "currently-reading", pages: null })];
  const live = [{ reviewId: "1", title: "Kafka am Strand", shortTitle: "Kafka am Strand" }];
  const info = { [titleKey("Kafka am Strand")]: { pages: 467, author: "Haruki Murakami", v: 7 } };
  const result = merge(books, live, {}, "2026-12-06", info);
  assert.equal(result.reading[0].pages, 467);
  assert.equal(result.new.length, 0);
  const withPages = [makeBook({ id: "k", title: "Kafka am Strand", author: "Haruki Murakami", shelf: "currently-reading", pages: 640 })];
  assert.equal(merge(withPages, live, {}, "2026-12-06", info).reading[0].pages, 640, "the export's own count wins");
});

// The "Custom Widget" as Goodreads sends it (shortened, invented books): stars as pictures, review as text
const CUSTOM = `<div class="gr_custom_container_captra"><h2 class="gr_custom_header_captra"><a href="https://www.goodreads.com/review/list/1-anna?shelf=read">read</a></h2>
  <div class="gr_custom_each_container_captra">
    <div class="gr_custom_book_container_captra"><a title="Der Fluss (Die Reihe, #1)" rel="nofollow" href="https://www.goodreads.com/review/show/111?utm_medium=api"><img alt="Der Fluss" border="0" src="https://i.gr-assets.com/images/S/x/1l/1._SY75_.jpg"></a></div>
    <div class="gr_custom_rating_captra"><span class=" staticStars notranslate"><img src="https://s.gr-assets.com/images/layout/gr_flat_red_star_active.png"><img src="https://s.gr-assets.com/images/layout/gr_flat_red_star_active.png"><img src="https://s.gr-assets.com/images/layout/gr_flat_red_star_active.png"><img src="https://s.gr-assets.com/images/layout/gr_flat_red_star_75pct.png"><img src="https://s.gr-assets.com/images/layout/gr_flat_red_star_inactive.png"></span></div>
    <div class="gr_custom_title_captra"><a href="https://www.goodreads.com/review/show/111">Der Fluss</a></div>
    <div class="gr_custom_author_captra">by <a href="https://www.goodreads.com/author/show/1.Eva_Muster">Eva Muster</a></div>
    <div class="gr_custom_review_captra">paar Kapitel fand ich richtig cool &amp; manche langweilig<br>zweite Zeile</div>
  </div>
  <div class="gr_custom_each_container_captra">
    <div class="gr_custom_book_container_captra"><a title="Ohne Sterne" rel="nofollow" href="https://www.goodreads.com/review/show/222"><img alt="Ohne Sterne" border="0" src="https://i.gr-assets.com/2._SY75_.jpg"></a></div>
    <div class="gr_custom_rating_captra"><span class=" staticStars notranslate"><img src="https://s.gr-assets.com/images/layout/gr_flat_red_star_inactive.png"><img src="https://s.gr-assets.com/images/layout/gr_flat_red_star_inactive.png"><img src="https://s.gr-assets.com/images/layout/gr_flat_red_star_inactive.png"><img src="https://s.gr-assets.com/images/layout/gr_flat_red_star_inactive.png"><img src="https://s.gr-assets.com/images/layout/gr_flat_red_star_inactive.png"></span></div>
    <div class="gr_custom_author_captra">by <a href="https://www.goodreads.com/author/show/2.X">Max Muster</a></div>
  </div>
</div>`;

test("custom widget: stars (also quarter stars), review and author per book", () => {
  const items = parseWidget(CUSTOM);
  assert.equal(items.length, 2);
  assert.equal(items[0].reviewId, "111");
  assert.equal(items[0].title, "Der Fluss (Die Reihe, #1)");
  assert.equal(items[0].shortTitle, "Der Fluss");
  assert.equal(items[0].rating, 3.75);
  assert.equal(items[0].author, "Eva Muster");
  assert.equal(items[0].review, "paar Kapitel fand ich richtig cool & manche langweilig\nzweite Zeile");
  assert.equal(items[1].rating, null);   // not rated
  assert.equal(items[1].review, "");
});

test("custom widget: newer stars and review win over the export, new books bring them along", () => {
  const books = [
    makeBook({ id: "1", title: "Der Fluss", author: "Eva Muster", shelf: "read", rating: 3, dateRead: "2026-11-01", review: "" }),
    makeBook({ id: "2", title: "Alt", author: "A", shelf: "read", rating: 5, dateRead: "2026-10-01" }),
  ];
  const items = parseWidget(CUSTOM);
  const out = withLiveRatings(books, items);
  assert.equal(out[0].rating, 3.75);
  assert.match(out[0].review, /richtig cool/);
  assert.equal(out[1], books[1]);   // untouched
  // finished: a book only in the widget gets stars, review and author
  const fresh = finished([], [{ ...items[0], title: "Neu", shortTitle: "Neu" }], {}, "2026-12-06");
  assert.equal(fresh.finished[0].rating, 3.75);
  assert.equal(fresh.finished[0].author, "Eva Muster");
});

test("friends: the newer look at their shelf wins, stars from opening their profile count too", () => {
  const seen = { fetched: 100, items: {
    "finished|1": { kind: "finished", reviewId: "1", title: "Dune", rating: 3 },
    "finished|2": { kind: "finished", reviewId: "2", title: "Momo" },             // seen before 4.6: no stars
    "started|3": { kind: "started", reviewId: "3", title: "Emma" },
  } };
  const live = { fetched: 200, read: [{ reviewId: "1", title: "Dune", rating: 4.25, review: "gut" }, { reviewId: "2", title: "Momo", rating: 5, review: "" }] };
  const result = newestRated(seen, live);
  assert.deepEqual(result.map((x) => [x.reviewId, x.rating]), [["1", 4.25], ["2", 5]]);
  // own look newer: its stars win, the stored shelf only adds what is missing
  const older = newestRated({ ...seen, fetched: 300 }, live);
  assert.deepEqual(older.map((x) => [x.reviewId, x.rating]), [["1", 3], ["2", 5]]);
  assert.deepEqual(newestRated(null, null), []);
});
