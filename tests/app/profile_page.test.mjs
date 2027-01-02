// Profile page and following (stats/follow.js, stats/profile_page.js)
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeBook } from "../../public/js/data/books.js";
import { personal } from "../../public/js/stats/highlights.js";
import { everyone, findPeople, followNews, followedIds, newFollowers, thereBefore, toggled } from "../../public/js/stats/follow.js";
import { cleanAbout, defaultTip, goalOf, makeTip, progressFrom, progressOf, readInYear, readerType, times, topGenres } from "../../public/js/stats/profile_page.js";

const ids = ["anna", "ben", "clara", "david"];
const at = (day) => new Date(`${day}T12:00:00`).getTime();

test("following: never chosen = everyone from before, a list of your own counts from then on", () => {
  assert.deepEqual(followedIds(null, ids, "anna", ids), ["ben", "clara", "david"]);
  assert.deepEqual(followedIds({}, ids, "anna", ids), []);
  assert.deepEqual(followedIds({ ben: 0, gone: 5 }, ids, "anna", ids), ["ben"]);
  assert.deepEqual(everyone(ids, "anna"), { ben: 0, clara: 0, david: 0 });
});

test("someone new is followed only by those who chose to", () => {
  // Anna opened the app since, Ben and Clara never did, David is new and Anna follows him
  const people = [{ id: "anna", following: { ben: 0, clara: 0, david: 7 } }, { id: "ben", following: null }, { id: "clara", following: null }, { id: "david", following: {} }];
  const before = thereBefore(people);
  assert.deepEqual(before, ["anna", "ben", "clara"]);
  assert.deepEqual(followedIds(null, ids, "clara", before), ["anna", "ben"]);
  assert.deepEqual(followedIds(people[0].following, ids, "anna", before), ["ben", "clara", "david"]);
  assert.deepEqual(everyone(before, "clara"), { anna: 0, ben: 0 });
  // Ben unfollowed everyone since: Anna's undated entry still tells that he was there
  assert.deepEqual(thereBefore(people.map((p) => (p.id === "ben" ? { ...p, following: {} } : p))), ["anna", "ben", "clara"]);
});

test("follow and unfollow leave the old list alone", () => {
  const before = { ben: 0 };
  assert.deepEqual(toggled(before, ids, "anna", "clara", 7), { ben: 0, clara: 7 });
  assert.deepEqual(toggled(before, ids, "anna", "ben", 7), {});
  assert.deepEqual(before, { ben: 0 });
  assert.deepEqual(toggled(null, ids, "anna", "ben", 7), { clara: 0, david: 0 });   // "everyone" without Ben
  assert.deepEqual(toggled({}, ids, "anna", "anna", 7), {});                         // never yourself
});

test("news: who follows you, without those from the start", () => {
  const people = [{ id: "ben", following: { anna: 5 } }, { id: "clara", following: { anna: 9 } }, { id: "david", following: { anna: 0 } }, { id: "anna", following: null }];
  assert.deepEqual(newFollowers(people, "anna"), [{ id: "clara", at: 9 }, { id: "ben", at: 5 }]);
});

test("overview: one line per person and day, only the last two weeks and existing profiles", () => {
  const people = [{ id: "ben", following: { anna: at("2026-12-30"), clara: at("2026-12-30"), david: at("2026-12-01"), gone: at("2026-12-30") } },
    { id: "clara", following: { david: at("2026-12-31"), ben: 0 } }];
  assert.deepEqual(followNews(people, ids, "2026-12-31"), [
    { id: "clara", day: "2026-12-31", whom: ["david"] }, { id: "ben", day: "2026-12-30", whom: ["anna", "clara"] }]);
});

test("search: the start of any word of the name, accents do not matter", () => {
  const people = [{ name: "Anna Maria" }, { name: "Márc" }, { name: "Ben" }];
  assert.deepEqual(findPeople(people, "ma").map((p) => p.name), ["Anna Maria", "Márc"]);
  assert.deepEqual(findPeople(people, "anna m").map((p) => p.name), ["Anna Maria"]);
  assert.deepEqual(findPeople(people, "nna"), []);
  assert.deepEqual(findPeople(people, " "), []);
});

const book = (id, more = {}) => makeBook({ id: String(id), title: `Book ${id}`, author: "Author", shelf: "read", dateRead: "2026-05-01", ...more });

test("Lesetyp needs a few books and stays inside the chart", () => {
  const books = [1, 2, 3, 4, 5].map((n) => book(n));
  const dna = Object.fromEntries(books.map((b) => [b.id, { known: true, axes: [5, 1, 3, 3, 3, 1, 1, 3], tags: ["fantasy"] }]));
  assert.equal(readerType(books.slice(0, 4), dna), null);
  const type = readerType(books, dna);
  assert.equal(type.length, 6);
  assert.equal(type.find((a) => a.axis === "weight").value, 1);
  assert.ok(type.every((a) => a.value > 0 && a.value <= 1));
  const middle = readerType(books, Object.fromEntries(books.map((b) => [b.id, { known: true, axes: [2.9, 3, 3, 2.9, 2.8, 1.85, 2.75, 3], tags: [] }])));
  assert.ok(middle.every((a) => Math.abs(a.value - 0.5) < 0.01), "every axis has its own scale");
  assert.deepEqual(topGenres(books, dna).map((g) => g.share), [100]);
});

test("times: the strongest decade, older books by century", () => {
  const modern = times([book(1, { year: 2011 }), book(2, { year: 2015 }), book(3, { year: 1813 })]);
  assert.deepEqual([modern.decade, modern.century], [2010, null]);
  const old = times([book(1, { year: 1813 }), book(2, { year: 1899 }), book(3, { year: 1999 })]);
  assert.deepEqual([old.decade, old.century], [null, 19]);
  assert.equal(times([]), null);
});

test("progress: only what was entered, not from an earlier time reading it", () => {
  const b = book(1, { shelf: "currently-reading", pages: 200, dateStarted: "2026-12-20", dateRead: null });
  const settings = { own_progress: { book1: [["2026-12-24", 50, "page"]] } };
  assert.equal(progressOf(b, progressFrom(settings, [b])), 0.25);
  assert.equal(progressOf({ ...b, dateStarted: "2026-12-26" }, progressFrom(settings, [b])), null);
  assert.equal(progressOf(b, {}), null);
});

test("recommendation: the chosen book, otherwise the best rated one read last", () => {
  const books = [book(1, { rating: 5, dateRead: "2026-01-01" }), book(2, { rating: 5, dateRead: "2026-06-01" }), book(3, { rating: 4, dateRead: "2026-12-01" })];
  assert.equal(defaultTip(books).title, "Book 2");
  assert.equal(defaultTip([book(1, { rating: 3 })]), null);
  assert.equal(defaultTip([book(1, { rating: 4, dateRead: null })]).title, "Book 1");
  assert.equal(makeTip(null), null);
  assert.equal(makeTip(books[0], "  so   good ").note, "so good");
  assert.equal(cleanAbout("x".repeat(500)).length, 120);
  assert.equal(readInYear(books, "2026"), 3);
});

test("reading goal: only the one of this year", () => {
  assert.equal(goalOf({ goal: 60, goal_year: 2026 }, "2026"), 60);
  assert.equal(goalOf({ goal: 60, goal_year: 2025 }, "2026"), 0);
  assert.equal(goalOf({}, "2026"), 0);
});

test("highlights on a profile: at most two, without \"du\"", () => {
  const books = Array.from({ length: 30 }, (_, i) => book(i, { author: i < 14 ? "Clara Example" : `Author ${i}`, pages: i === 3 ? 1400 : 300, year: 2000,
    dateRead: `2026-${String((i % 12) + 1).padStart(2, "0")}-10` }));
  const list = personal(books, "2026-12-31");
  assert.equal(list.length, 2);
  assert.ok(list.some((h) => h.text === "Am häufigsten gelesen: Clara Example."));
  assert.ok(list.every((h) => h.text && !/\b(du|dein\w*)\b/i.test(`${h.title} ${h.text} ${h.unit}`)));
  assert.deepEqual(personal([], "2026-12-31"), []);
});
