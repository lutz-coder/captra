// Tests: statistics (js/stats/)
import assert from "node:assert/strict";
import { test } from "node:test";
import * as authors from "../../public/js/stats/authors.js";
import * as ai from "../../public/js/stats/ai.js";
import * as common from "../../public/js/stats/common.js";
import * as corrections from "../../public/js/stats/corrections.js";
import * as formats from "../../public/js/stats/formats.js";
import * as overview from "../../public/js/stats/overview.js";
import * as pace from "../../public/js/stats/pace.js";
import * as publication from "../../public/js/stats/publication.js";
import * as recap from "../../public/js/stats/recap.js";
import * as tbr from "../../public/js/stats/tbr.js";
import * as timeline from "../../public/js/stats/timeline.js";
import { TODAY, sampleBooks } from "./helpers.mjs";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { makeBook, READ, READING, TO_READ, withoutEdition } from "../../public/js/data/books.js";
import { highlights } from "../../public/js/stats/highlights.js";
import { GENRES, candidateKey } from "../../public/js/stats/recommend.js";
import { firstYear, setSeriesLookup } from "../../public/js/stats/series.js";
import { ERAS, FEATURES, eraWeights } from "../../public/js/stats/dna.js";
import { enjoyment, paceModel, readerNorms } from "../../public/js/stats/taste.js";
import { moodKey } from "../../public/js/stats/community.js";
import { matchLibrary } from "../../public/js/stats/hardcover_library.js";
import { genreMoodStats, moodsOf, pageHistogram, seriesProgress, strictVsOthers } from "../../public/js/stats/shelf_stats.js";

const PUBLIC = fileURLToPath(new URL("../../public", import.meta.url));

const html = readFileSync(join(PUBLIC, "index.html"), "utf8");

const read = (name) => readFileSync(join(PUBLIC, name), "utf8");

// pagesRange is in charts/lines.js (needs the browser): cut the function out and run it here
function pagesRangeFn() {
  const src = read("js/ui/charts/lines.js");
  const start = src.indexOf("export function pagesRange");
  const body = src.slice(start, src.indexOf("\n}\n", start) + 2).replace("export ", "");
  return new Function("PAGES_ABOVE", `${body}; return pagesRange;`)(0.1);
}

const viewsOf = (id) => (html.match(new RegExp(`id="${id}"[^>]*data-views="([^"]+)"`)) || [])[1];

const dna = (weight = 3, tags = []) => ({ known: true, axes: [weight, 3, 3, 3, 3, 3, 3, 3], tags });

test("counting shelves", () => {
  assert.deepEqual(overview.shelfCounts(sampleBooks()),
    { read: 5, reading: 1, toRead: 2, dnf: 1, total: 9, readWithoutDate: 1 });
});

test("library figures", () => {
  const facts = overview.libraryFacts(sampleBooks());
  assert.equal(facts.pagesTotal, 1150);
  assert.equal(facts.ratingAvg, 3.63);   // (5 + 4 + 3.5 + 2) / 4 = 3.625
  assert.equal(facts.rereads, 1);
  assert.equal(facts.longest.title, "Odyssee");
});

test("recently read: newest first", () => {
  const dates = overview.recentlyRead(sampleBooks(), 3).map((b) => b.dateRead);
  assert.deepEqual(dates, ["2026-02-05", "2026-01-20", "2026-01-10"]);
});

test("reading year", () => {
  const y = overview.yearNumbers(sampleBooks(), 2026, TODAY);
  assert.equal(y.books, 3);
  assert.equal(y.pages, 900);
  assert.equal(y.pagesPerDay, 900 / 41);
});

test("pages per day in the last 30 days", () => {
  assert.equal(pace.pagesPerDay(sampleBooks(), 30, TODAY), 500 / 30);   // book A and book B
  assert.equal(pace.pagesPerDay(sampleBooks(), 1, TODAY), null);
});

test("pages per day: spread over the reading days, with progress", () => {
  const b = { ...sampleBooks()[2], dateStarted: "2026-02-01", progress: [["2026-02-02", 0.5]] };   // 200 pages, 1–5 Feb
  const days = pace.pagesByDay(b);
  assert.equal(Math.round(days["2026-02-01"] + days["2026-02-02"]), 100);   // the first half in two days
  assert.equal(Math.round(days["2026-02-05"]), 33);                           // the rest over three days
});

test("authors", () => {
  const top = authors.topAuthors(sampleBooks());
  assert.equal(top[0].author, "Anna Autorin");
  assert.equal(top[0].books, 2);
  assert.deepEqual(authors.topAuthors(sampleBooks(), "rating").map((r) => r.author), ["Anna Autorin"]);
  assert.deepEqual(authors.ratingDistribution(sampleBooks()), [0, 1, 0, 2, 1]);   // 3,5 → 4
});

test("wish list: longest waiting first", () => {
  assert.deepEqual(tbr.waitingList(sampleBooks(), TODAY).map((r) => r.book.title), ["Wunsch alt", "Wunsch neu"]);
});

test("January review", () => {
  const r = recap.recap(sampleBooks(), "month", 2026, 1, TODAY);
  assert.equal(r.books, 2);
  assert.equal(r.previousBooks, 1);
  assert.equal(r.previousLabel, "Dezember 2025");
  assert.equal(r.oldest.title, "Odyssee");
  assert.equal(r.newAuthors, 2);
  assert.equal(r.highlight.rating, 5);
  assert.equal(recap.recap(sampleBooks(), "month", 2026, 3, TODAY), null);
});

test("AI request contains books, comments and wish list", () => {
  const text = ai.feedbackMessages(sampleBooks(), "month", 2026, 1, TODAY)[1].content;
  assert.match(text, /„Odyssee“ von Homer/);
  assert.match(text, /großartig wirklich/);
  assert.match(text, /Wunsch alt/);
  assert.doesNotMatch(text, /Buch C/);
  assert.equal(ai.feedbackMessages(sampleBooks(), "month", 2026, 3, TODAY), null);
});

test("history: months without gaps, split by format", () => {
  assert.deepEqual(timeline.readOverTime(sampleBooks()), [["Dez 25", 1], ["Jan 26", 2], ["Feb 26", 1]]);
  const rows = timeline.splitOverTime(sampleBooks(), { 1: "audio" });
  assert.deepEqual(rows[1], ["Jan 26", { book: 0, audio: 1, open: 1 }]);
  assert.deepEqual(timeline.cumulative([2, 0, 3]), [2, 2, 5]);
});

test("publication year: short periods for new books, long ones for old books", () => {
  const books = [-700, 1813, 1899, 1949, 2014, 2015, 2026, null].map((year, i) => makeBook({ id: String(i), title: `Buch ${i}`, year }));
  const periods = publication.publicationPeriods(books, 2026);
  assert.deepEqual(periods.map((p) => [p.label, p.books.length]), [["vor 1800", 1], ["1800–99", 2], ["1900–49", 1], ["1950–79", 0], ["1980–89", 0],
    ["1990–99", 0], ["2000–09", 0], ["2010–14", 1], ["2015–19", 1], ["2020–24", 0], ["2025–26", 1]]);
  assert.deepEqual([periods[0].era, periods[1].era, periods[2].era, periods[3].era, periods.at(-1).era], ["old", "old", "early", "mid", "late"]);
  assert.deepEqual(publication.publicationPeriods(books.slice(1, 2), 2026).map((p) => p.label), ["1800–99"], "no empty bars at the edges");
  assert.deepEqual(publication.publicationPeriods([], 2026), []);
});

test("publication year: time line keeps every book, compressed age, monthly band", () => {
  const read = common.readBooks(sampleBooks());
  const data = publication.ageTimeline(read);
  assert.equal(data.points.length, read.filter((b) => b.dateRead && b.year != null).length, "no book left out, also the Odyssey");
  assert.equal(data.oldest.title, "Odyssee");
  assert.deepEqual(data.points.map((p) => p.t), [...data.points.map((p) => p.t)].sort((a, b) => a - b));
  assert.equal(publication.agePosition(0), 0);
  assert.equal(publication.agePosition(250), 1);
  assert.equal(publication.agePosition(2800), 1, "older than 250 years: at the edge");
  assert.ok(publication.agePosition(1) > 0.1 && publication.agePosition(10) < 0.5, "new books get room");
  assert.deepEqual([publication.eraOf(2026, 0), publication.eraOf(1780, 246), publication.eraOf(1925, 100), publication.eraOf(1985, 40), publication.eraOf(2015, 11)],
    ["new", "old", "early", "mid", "late"]);
  const month = (n, pos) => Array.from({ length: n }, (_, i) => ({ id: `${pos}${i}`, title: "x", author: "y", year: 2026 - pos, dateRead: "2026-03-1" + i }));
  const band = publication.ageTimeline([...month(3, 0), ...month(1, 50)]).months;
  assert.equal(band.length, 1);
  assert.deepEqual([band[0].key, band[0].low, band[0].mid], ["2026-03", 0, 0]);
  assert.equal(publication.ageTimeline(month(2, 0)).months.length, 0, "fewer than 3 books in a month: no band");
});

test("publication year: points that would cover each other move along the time axis", () => {
  const moved = publication.spread([{ a: 10, b: 5 }, { a: 10, b: 5 }, { a: 10, b: 50 }], 4, 12);
  assert.equal(moved[0], 10);
  assert.ok(Math.abs(moved[1] - 10) >= 8 && Math.abs(moved[1] - 10) <= 12, "second one moved by at least one diameter");
  assert.equal(moved[2], 10, "far away on the age axis: stays");
});

test("rereads without a date: estimate and choose yourself", () => {
  const books = sampleBooks().map((b) => (b.title === "Ohne Datum" ? { ...b, readCount: 2 } : b));
  assert.deepEqual(corrections.undatedRereads(books).map((b) => b.title), ["Ohne Datum"]);
  // Neighbours: book C (24.12.2025) before, no book with a date after → no estimate
  assert.deepEqual(corrections.estimateRereadDates(books), {});
  const chosen = corrections.applyReadDates(books, { 5: "2026-01" });
  assert.equal(chosen.find((b) => b.id === "5").dateRead, "2026-01-01");
});

test("book or audiobook: counting, filtering, game, analysis", () => {
  const books = sampleBooks();
  const f = { 1: "audio", 2: "book" };
  assert.deepEqual(formats.formatCounts(common.readBooks(books), f), { book: 1, audio: 1, open: 3 });
  assert.equal(formats.relevantBooks(books)[0].title, "Gerade dran");
  assert.deepEqual(formats.filterBooks(books, f, "review").map((b) => b.title), ["Odyssee", "Buch B (Reihe, #2)"]);
  const queue = formats.gameQueue(books, f, ["3"]);
  assert.equal(queue[queue.length - 1].id, "3");   // skipped: to the end
  const report = formats.formatReport(books, f);
  assert.equal(report.audioShare, 50);
  assert.equal(report.bestAudio.title, "Odyssee");
});

test("numbers in German", () => {
  assert.equal(common.formatNumber(12345.6, 1), "12.345,6");
  assert.equal(common.formatYear(-800), "ca. 800 v. Chr.");
});

test("the pages line lies exactly 10 % above the books line at the start AND the end", () => {
  const pagesRange = pagesRangeFn();
  const cases = [[0, 0.86, 0, 102568], [0.15, 0.86, 3000, 102568], [0.02, 0.5, 120, 9000]];
  for (const [bFirst, bLast, pFirst, pLast] of cases) {
    const { min, max } = pagesRange(bFirst, bLast, pFirst, pLast);
    const height = (pages) => (pages - min) / (max - min);
    assert.ok(Math.abs(height(pFirst) - (bFirst + 0.1)) < 1e-9, "Anfang");
    assert.ok(Math.abs(height(pLast) - (bLast + 0.1)) < 1e-9, "Ende");
  }
});

test("highlights: this month, best month, pages per book", () => {
  const books = [];
  let n = 0;
  for (const [month, count, pages] of [["2026-01", 3, 300], ["2026-02", 5, 300], ["2026-03", 4, 300], ["2026-04", 4, 300],
    ["2026-05", 4, 600], ["2026-06", 4, 600], ["2026-07", 4, 600], ["2026-08", 10, 600]]) {
    for (let i = 0; i < count; i++) books.push(makeBook({ id: String(n++), shelf: "read", dateRead: `${month}-10`, pages }));
  }
  const list = highlights(books, "2026-08-31");
  const by = Object.fromEntries(list.map((h) => [h.title, h]));
  assert.equal(by["Dieser Monat"].value, 10);
  assert.match(by["Dieser Monat"].text, /mehr gelesen/);
  assert.equal(by["Stärkster Monat"].value, 10);
  assert.match(by["Seiten pro Buch"].text, /dicker/);
  assert.deepEqual(highlights(books.slice(0, 2), "2026-08-31"), [], "zu wenig Bücher: keine Highlights");
});

test("partial stars instead of ½", async () => {
  // dom.js needs no browser for starIcons
  const { starIcons } = await import("../../public/js/ui/dom.js");
  assert.ok(!starIcons(3.5).includes("½"));
  assert.match(starIcons(3.25), /★★★<span class="star-part" style="--fill:25%">★<\/span>/);
  assert.match(starIcons(3.75), /--fill:75%/);
  assert.ok(!starIcons(4).includes("star-part"));
});

test("pace: measured against equally heavy books", () => {
  // light books (weight 1) fast, heavy ones (weight 5) slow
  const books = [];
  const dnaById = {};
  for (let i = 0; i < 12; i++) {
    const heavy = i % 2 === 1;
    const id = String(i);
    books.push(makeBook({ id, shelf: "read", rating: 4, pages: 300, dateStarted: "2026-01-01", dateRead: heavy ? "2026-01-30" : "2026-01-06" }));
    dnaById[id] = { known: true, axes: [heavy ? 5 : 1, 3, 3, 3, 3, 3, 3, 3], tags: [] };
  }
  const model = paceModel(books, dnaById);
  assert.ok(model && model.b < -1, "schwer = deutlich langsamer");
  const norms = { ...readerNorms(books), paceModel: model };
  // a heavy book as slow as the other heavy ones: no "read more slowly"
  const slowHeavy = makeBook({ id: "x", shelf: "read", rating: 4, pages: 300, dateStarted: "2026-02-01", dateRead: "2026-03-01" });
  const signals = enjoyment(slowHeavy, norms, {}, dnaById["1"]).signals.map(([t]) => t);
  assert.ok(!signals.some((t) => t.includes("langsamer")), signals.join(", "));
  // without pace (when the look-back test is better that way)
  const fast = makeBook({ id: "y", shelf: "read", rating: 4, pages: 300, dateStarted: "2026-02-01", dateRead: "2026-02-02" });
  assert.ok(enjoyment(fast, norms, {}, dnaById["0"]).signals.some(([t]) => t.includes("schneller")));
  assert.ok(!enjoyment(fast, { ...norms, usePace: false }, {}, dnaById["0"]).signals.some(([t]) => t.includes("schneller")));
});

test("genre row \"Fiction\": prose without a classic genre, no non-fiction", () => {
  const fiktion = GENRES.find(([id]) => id === "fiktion");
  assert.ok(fiktion);
  const test = fiktion[2];
  assert.ok(test({ known: true, tags: ["emotional"] }));
  assert.ok(!test({ known: true, tags: ["krimi"] }));
  assert.ok(!test({ known: true, tags: ["sachbuch"] }));
});

test("strictness meter: you against the others on Hardcover", () => {
  const books = [
    makeBook({ id: "1", title: "A", author: "X", shelf: READ, rating: 5 }),
    makeBook({ id: "2", title: "B", author: "Y", shelf: READ, rating: 2 }),
    makeBook({ id: "3", title: "C", author: "Z", shelf: READ, rating: 4 }),
  ];
  const hc = { 1: { rating: 4, ratings: 100 }, 2: { rating: 4, ratings: 100 }, 3: { rating: 4.5, ratings: 5 } };
  const result = strictVsOthers(books, (b) => hc[b.id]);
  assert.equal(result.count, 2, "C hat zu wenige Bewertungen");
  assert.equal(result.mine, 3.5);
  assert.equal(result.diff, -0.5);
  assert.equal(result.higher[0].book.id, "1");
  assert.equal(result.lower[0].book.id, "2");
  assert.equal(strictVsOthers(books, () => null).count, 0);
});

test("genres & moods: bars and genre × mood", () => {
  const books = [1, 2, 3, 4].map((i) => makeBook({ id: String(i), title: `T${i}`, author: "A", shelf: READ, rating: i <= 2 ? 5 : 3 }));
  const byId = { 1: dna(3, ["krimi", "spannung"]), 2: dna(3, ["krimi"]), 3: dna(3, ["fantasy"]), 4: dna(3, ["krimi"]) };
  const hc = { 1: { moods: ["tense"] }, 2: { moods: ["Tense", "dark"] }, 3: null, 4: { moods: [] } };
  assert.deepEqual(moodsOf(byId[1], hc[1]), ["angespannt"], "Hardcover und DNA zusammen, ohne doppelt");
  const stats = genreMoodStats(books, byId, (b) => hc[b.id]);
  const krimi = stats.genres.find((g) => g.id === "krimi");
  assert.equal(krimi.books, 3);
  assert.equal(krimi.stars, 4.33);
  assert.equal(stats.moods[0].label, "angespannt");
  assert.equal(stats.moods[0].books, 2);
  const row = stats.grid.genres.indexOf("Krimi & Thriller");
  const col = stats.grid.moods.indexOf("angespannt");
  assert.deepEqual(stats.grid.cells[row][col], { books: 2, stars: 5 });
});

test("page counts", () => {
  const books = [150, 250, 260, 800].map((pages, i) => makeBook({ id: String(i), title: `T${i}`, author: "A", shelf: READ, pages, rating: 4 + (i % 2) }));
  const hist = pageHistogram(books);
  assert.deepEqual(hist.map((b) => b.books), [1, 2, 0, 0, 0, 1]);
  assert.equal(hist[1].stars, 4.5);
});

test("new year's goal: asked in January until answered or skipped", async () => {
  const { goalQuestion } = await import("../../public/js/stats/goal.js");
  assert.deepEqual(goalQuestion({ goal: 200, goal_year: 2026 }, "2027-01-01", 231), { year: 2027, lastBooks: 231, lastGoal: 200, suggestion: 200 });
  assert.equal(goalQuestion({ goal: 0, goal_year: 0 }, "2027-01-20", 40).suggestion, 40);
  assert.equal(goalQuestion({ goal: 200, goal_year: 2027 }, "2027-01-01", 231), null);
  assert.equal(goalQuestion({ goal: 200, goal_year: 2026, goal_skipped: 2027 }, "2027-01-01", 231), null);
  assert.equal(goalQuestion({ goal: 200, goal_year: 2026 }, "2027-02-01", 231), null);
  assert.equal(goalQuestion({ goal: 200, goal_year: 2026 }, "2026-12-31", 231), null);
});

test("highlights: other readers get other highlights, only what stands out", async () => {
  const { SHOWN } = await import("../../public/js/stats/highlights.js");
  const make = (extra) => Array.from({ length: 48 }, (_, i) => makeBook({ id: String(i), title: `Buch ${i}`, author: `Autor ${i}`, shelf: "read", pages: 300, year: 2015,
    dateRead: `${2024 + Math.floor(i / 24)}-${String(1 + (Math.floor(i / 2) % 12)).padStart(2, "0")}-${i % 2 ? "20" : "07"}`, ...extra(i) }));
  const names = (books, options) => highlights(books, "2025-12-31", options).map((h) => h.title);
  const loyal = names(make((i) => (i < 20 ? { author: "Lieblingsautorin" } : {})));
  assert.ok(loyal.includes("Treueste Leseliebe"));
  const thick = names(make((i) => (i === 5 ? { pages: 1400, year: 1605 } : {})), { period: true });
  assert.ok(thick.includes("Dickster Brocken") && thick.includes("Weiteste Zeitreise") && !thick.includes("Treueste Leseliebe"));
  // without a chosen period the records look at the last half year; one of all time counts for 30 days
  const thickest = (at) => (highlights(make((i) => (at[i] ? { pages: at[i] } : {})), "2025-12-31").find((h) => h.title === "Dickster Brocken") || {}).text;
  assert.equal(thickest({ 5: 1400 }), undefined);
  assert.equal(thickest({ 5: 1400, 40: 900 }), "Buch 40 war dein dickstes Buch im letzten halben Jahr.");
  assert.equal(thickest({ 5: 1400, 40: 900, 47: 1500 }), "Buch 47 war dein dickstes Buch überhaupt.");
  const formats = Object.fromEntries(make(() => ({})).map((b, i) => [b.id, i >= 36 ? "audio" : "book"]));
  assert.ok(names(make(() => ({})), { formats }).includes("Hören oder lesen"));
  assert.ok(highlights(make((i) => ({ rating: i < 30 ? 3 : 5 })), "2025-12-31").length <= SHOWN + 1);
  assert.ok(names(make((i) => ({ rating: i < 36 ? 3 : 5 }))).includes("Gute Phase"));
});

test("the pace table leaves out the running year in January", () => {
  const books = [{ shelf: "read", dateRead: "2026-06-01", pages: 300 }, { shelf: "read", dateRead: "2027-01-01", pages: 400 }];
  assert.deepEqual(pace.paceWindows(books, "2027-01-02").map((w) => w.label), ["Letzte 30 Tage", "Seit 06/2026"]);
  assert.deepEqual(pace.paceWindows(books, "2027-02-01").map((w) => w.label), ["Seit Januar 2027", "Seit 06/2026"]);
});
