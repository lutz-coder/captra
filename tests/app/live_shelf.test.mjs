// Live shelf from the Goodreads widget (books not yet in the export).
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeBook, titleKey } from "../../public/js/data/books.js";
import { sameSeries, seriesGate, seriesOf } from "../../public/js/stats/series.js";
import { enjoyment } from "../../public/js/stats/taste.js";
import { finished, merge, newestRated, parseWidget, trackLeft, withFeedFinished, withLeft, withLiveRatings } from "../../public/js/stats/live_shelf.js";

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

test("another edition whose title leaves out the author's name is the same book (\"Tagebuch\" = \"Das Tagebuch der Anne Frank\")", () => {
  const books = [makeBook({ id: "1210534", title: "Das Tagebuch der Anne Frank", author: "Anne Frank", shelf: "to-read" })];
  const live = [{ reviewId: "9", title: "Tagebuch", shortTitle: "Tagebuch" }];
  const info = { [titleKey("Tagebuch")]: { pages: 333, author: "Anne Frank" } };
  const result = merge(books, live, {}, "2026-12-12", info);
  assert.equal(result.new.length, 0);
  assert.equal(result.reading[0].id, "1210534");
  assert.equal(result.reading[0].shelf, "currently-reading");
  // without a known author no guess
  assert.equal(merge(books, live, {}, "2026-12-12").new.length, 1);
  // finished: the to-read book becomes read, no second book
  const done = finished(books, [{ reviewId: "9", title: "Tagebuch", shortTitle: "Tagebuch" }], {}, "2026-12-20", info);
  assert.equal(done.books.length, 1);
  assert.equal(done.books[0].shelf, "read");
  // the edition on the shelf counts: its pages, and its stars from the widget
  const export320 = [{ ...books[0], pages: 320 }];
  assert.equal(merge(export320, live, {}, "2026-12-12", info).reading[0].pages, 333);
  const rated = finished(export320, [{ reviewId: "9", title: "Tagebuch", shortTitle: "Tagebuch", rating: 4.5 }], {}, "2026-12-20", info);
  assert.equal(rated.books[0].pages, 333);
  assert.equal(rated.books[0].rating, 4.5);
});

// The "Custom Widget" as Goodreads sends it (shortened, invented books): stars as pictures, review as text
const CUSTOM = `<div class="gr_custom_container_captra"><h2 class="gr_custom_header_captra"><a href="https://www.goodreads.com/review/list/1-person-1?shelf=read">read</a></h2>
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

test("custom widget: review HTML is removed completely, entities decoded once", () => {
  const html = CUSTOM.replace("paar Kapitel fand ich richtig cool &amp; manche langweilig<br>zweite Zeile",
    "gut<scr<i>ipt>x</scr</i>ipt> &amp;lt;b&amp;gt; &#252;<br>zweite Zeile");
  assert.equal(parseWidget(html)[0].review, "gutx &lt;b&gt; ü\nzweite Zeile");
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

test("live shelves (4.14): did-not-finish, to-read, favorites", async () => {
  const { withLiveShelves } = await import("../../public/js/stats/live_shelf.js");
  const { DNF, READ, READING, TO_READ, makeBook } = await import("../../public/js/data/books.js");
  const books = [
    makeBook({ id: "1", title: "Gelesen", shelf: READ, rating: 4 }),
    makeBook({ id: "2", title: "Angefangen", shelf: READING }),
    makeBook({ id: "3", title: "Gemerkt (Reihe, #1)", shelf: TO_READ }),
  ];
  const item = (reviewId, title, extra = {}) => ({ reviewId, title, shortTitle: title, author: "A", rating: null, ...extra });
  const out = withLiveShelves(books, {
    dnf: [item("10", "Angefangen"), item("11", "Gelesen"), item("12", "Neu abgebrochen")],
    toRead: [item("20", "Gemerkt"), item("21", "Neu gemerkt")],
    favorites: [item("30", "Gelesen"), item("31", "Alter Liebling", { rating: 5 })],
  });
  const by = (title) => out.find((b) => b.title === title);
  assert.equal(by("Angefangen").shelf, DNF);
  assert.equal(by("Gelesen").shelf, READ);                 // read stays read
  assert.equal(by("Gelesen").favorite, true);
  assert.deepEqual([by("Neu abgebrochen").shelf, by("Neu abgebrochen").dateRead, by("Neu abgebrochen").id], [DNF, null, "gr-review-12"]);
  assert.equal(out.filter((b) => b.title.startsWith("Gemerkt")).length, 1);   // matched without the series part
  assert.deepEqual([by("Neu gemerkt").shelf, by("Neu gemerkt").dateAdded], [TO_READ, null]);
  assert.deepEqual([by("Alter Liebling").shelf, by("Alter Liebling").undated, by("Alter Liebling").rating], [READ, true, 5]);
  assert.equal(books[1].shelf, READING);                   // copies, the export stays
  assert.equal(withLiveShelves(books, null), books);
});

test("profile without an export (4.14): the read shelf is the book list, first look without dates", async () => {
  const { prepareBooks } = await import("../../public/js/stats/profile_books.js");
  const { DEFAULTS } = await import("../../public/js/ui/state.js");
  const read = [{ reviewId: "1", title: "Neu", shortTitle: "Neu", author: "A", rating: 4 }, { reviewId: "2", title: "Alt", shortTitle: "Alt", author: "B", rating: 3 }];
  const settings = { ...structuredClone(DEFAULTS), goodreads_id: "5", live_read_seen: { 1: "2026-12-04", 2: "" } };
  const live = { fetched: 1, items: [], read, shelves: { fetched: 1, toRead: [{ reviewId: "3", title: "Später", shortTitle: "Später", author: "C" }] } };
  const { books } = prepareBooks({ exportBooks: [], gdpr: null, settings, live, today: "2026-12-08" });
  assert.deepEqual(books.map((b) => [b.title, b.shelf, b.dateRead]), [["Neu", "read", "2026-12-04"], ["Alt", "read", null], ["Später", "to-read", null]]);
});

test("favorites are a taste signal for the engine (python_input starsOf)", async () => {
  const { starsOf } = await import("../../engine/python_input.mjs");
  assert.equal(starsOf({ shelf: "read", rating: 4, favorite: true }), 4.25);
  assert.equal(starsOf({ shelf: "read", rating: 5, favorite: true }), 5);
  assert.equal(starsOf({ shelf: "read", rating: null, favorite: true }), 5);
  assert.equal(starsOf({ shelf: "read", rating: 3 }), 3);
  assert.equal(starsOf({ shelf: "to-read", favorite: true }), null);
  assert.equal(starsOf({ shelf: "did-not-finish" }), 1.5);
});

test("updates feed: a finished book counts as read before the widget \"read\" shows it (4.18.2)", () => {
  const books = [
    makeBook({ id: "10", title: "Der große Entwurf: Eine neue Erklärung des Universums", shelf: "currently-reading", pages: 200 }),
    makeBook({ id: "11", title: "Die Phantasie der Schildkröte", shelf: "read", dateRead: "2026-12-09" }),
    makeBook({ id: "12", title: "Alt gelesen", shelf: "read", dateRead: "2020-01-01" }),
  ];
  const widget = [{ reviewId: "1", title: "Die Phantasie der Schildkröte", shortTitle: "Die Phantasie der Schildkröte" }];
  const feed = {
    9168026156: { day: "2026-12-12", title: "Der große Entwurf: Eine neue Erklärung des Universums", kind: "rated", rating: null, review: "voller liebe" },
    "book-7": { day: "2026-12-11", title: "Alt gelesen", kind: "rated", rating: 4 },        // an old book rated again
    "book-8": { day: "2026-12-10", title: "Ganz neu (Reihe, #2)", author: "B", kind: "finished", rating: null },
    "book-9": { day: "2026-12-12", title: "Noch dran", kind: "rated", review: "bis hier gut" },   // review while reading
  };
  const reading = [{ reviewId: "99", title: "Noch dran", shortTitle: "Noch dran" }];
  const seen = {};
  const read = withFeedFinished(widget, feed, seen, reading);
  assert.deepEqual(read.map((x) => x.reviewId), ["9168026156", "book-7", "book-8", "1"]);
  const result = finished(books, read, seen, "2026-12-12");
  const byTitle = Object.fromEntries(result.books.map((b) => [b.title, b]));
  assert.equal(byTitle["Der große Entwurf: Eine neue Erklärung des Universums"].shelf, "read");
  assert.equal(byTitle["Der große Entwurf: Eine neue Erklärung des Universums"].dateRead, "2026-12-12");
  assert.equal(byTitle["Der große Entwurf: Eine neue Erklärung des Universums"].review, "voller liebe");
  assert.equal(byTitle["Alt gelesen"].dateRead, "2020-01-01");          // known as read: untouched, the loop goes on
  assert.equal(byTitle["Ganz neu (Reihe, #2)"].dateRead, "2026-12-10");  // only in the feed: added
  assert.equal(byTitle["Noch dran"], undefined);                         // still on "currently-reading"
  assert.deepEqual(result.finished.map((b) => b.title).sort(), ["Der große Entwurf: Eine neue Erklärung des Universums", "Ganz neu (Reihe, #2)"]);
  // the widget catches up: no second book, the feed day stays the read day (also over "" = not fresh)
  const later = [{ reviewId: "9168026156", title: "Der große Entwurf: Eine neue Erklärung des Universums", shortTitle: "Der große Entwurf: Eine neue Erklärung des Universums", rating: 5 }, ...widget];
  const seen2 = { 9168026156: "" };
  const again = finished(books, withFeedFinished(later, feed, seen2, reading), seen2, "2026-12-14");
  const entwurf = again.books.filter((b) => b.title.startsWith("Der große Entwurf"));
  assert.equal(entwurf.length, 1);
  assert.equal(entwurf[0].dateRead, "2026-12-12");
  assert.equal(entwurf[0].rating, 5);
});

test("a book that leaves currently-reading counts as read until the widget read shows it", () => {
  const shadow = { reviewId: "77", title: "Der Schatten des Windes", shortTitle: "Der Schatten des Windes" };
  const other = { reviewId: "78", title: "Momo", shortTitle: "Momo" };
  const left = {};
  const firstSeen = {};
  // finished on Goodreads: gone from currently-reading, the widget read does not show it yet
  assert.ok(trackLeft(left, { before: [shadow, other], items: [other], read: [], firstSeen, today: "2026-12-17" }));
  assert.deepEqual(Object.keys(left), ["77"]);
  const books = [readBook("Krabat", "Otfried Preußler", 5)];
  const read = withFeedFinished([], withLeft({}, left), firstSeen, [other]);
  const result = finished(books, read, firstSeen, "2026-12-18", { [titleKey(shadow.title)]: { author: "Carlos Ruiz Zafón", v: 9 } });
  const added = result.books.find((b) => b.title === shadow.title);
  assert.equal(added.shelf, "read");
  assert.equal(added.dateRead, "2026-12-17", "the day it left the shelf");
  assert.ok(books.every((b) => result.books.some((x) => x.id === b.id)), "nothing else is lost");
  // two days later the widget read has it (another review number, same title): it takes over with the same day
  const seen = {};
  trackLeft(left, { items: [other], read: [{ reviewId: "90", title: "Der Schatten des Windes" }], firstSeen: seen, today: "2026-12-19" });
  assert.deepEqual(left, {});
  assert.equal(seen["90"], "2026-12-17");
});

test("a book that left currently-reading is forgotten when it was not finished", () => {
  const book = { reviewId: "5", title: "Zauberberg" };
  const back = { "5": { title: "Zauberberg", day: "2026-12-10" } };
  trackLeft(back, { items: [book], today: "2026-12-11" });
  assert.deepEqual(back, {}, "back on currently-reading");
  const paused = { "5": { title: "Zauberberg", day: "2026-12-10" } };
  trackLeft(paused, { shelves: { toRead: [{ reviewId: "5", title: "Zauberberg" }] }, today: "2026-12-11" });
  assert.deepEqual(paused, {}, "on to-read again");
  const dropped = { "5": { title: "Zauberberg", day: "2026-12-10" } };
  trackLeft(dropped, { shelves: { dnf: [{ reviewId: "6", title: "Zauberberg" }] }, today: "2026-12-11" });
  assert.deepEqual(dropped, {}, "did not finish");
  const quiet = { "5": { title: "Zauberberg", day: "2026-12-10" } };
  trackLeft(quiet, { today: "2026-12-17" });
  assert.equal(Object.keys(quiet).length, 1, "still within 7 days");
  trackLeft(quiet, { today: "2026-12-18" });
  assert.deepEqual(quiet, {}, "nothing from Goodreads after 7 days");
  assert.equal(withLeft({ "5": { title: "Feed", day: "2026-12-01", kind: "finished" } }, { "5": { title: "Left", day: "2026-12-02" } })["5"].title, "Feed",
    "the updates feed wins");
});

test("the widget's subtitle does not make a second book (same author only)", () => {
  const exportBook = readBook("Der Junge muss an die frische Luft", "Hape Kerkeling", 3, { dateRead: "2026-12-15" });
  const item = { reviewId: "91", title: "Der Junge muss an die frische Luft: Meine Kindheit und ich",
    shortTitle: "Der Junge muss an die frische Luft: Meine Kindheit und ich", author: "Hape Kerkeling", rating: 3 };
  const result = finished([exportBook], [item], {}, "2026-12-17");
  assert.equal(result.books.length, 1);
  const stranger = { ...item, reviewId: "92", author: "Someone Else" };
  assert.equal(finished([exportBook], [stranger], {}, "2026-12-17").books.length, 2, "another author is another book");
});
