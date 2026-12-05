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

test("Regale zählen", () => {
  assert.deepEqual(overview.shelfCounts(sampleBooks()),
    { read: 5, reading: 1, toRead: 2, dnf: 1, total: 9, readWithoutDate: 1 });
});

test("Kennzahlen der Bibliothek", () => {
  const facts = overview.libraryFacts(sampleBooks());
  assert.equal(facts.pagesTotal, 1150);
  assert.equal(facts.ratingAvg, 3.63);   // (5 + 4 + 3.5 + 2) / 4 = 3.625
  assert.equal(facts.rereads, 1);
  assert.equal(facts.longest.title, "Odyssee");
});

test("Zuletzt gelesen: neueste zuerst", () => {
  const dates = overview.recentlyRead(sampleBooks(), 3).map((b) => b.dateRead);
  assert.deepEqual(dates, ["2026-02-05", "2026-01-20", "2026-01-10"]);
});

test("Lesejahr", () => {
  const y = overview.yearNumbers(sampleBooks(), 2026, TODAY);
  assert.equal(y.books, 3);
  assert.equal(y.pages, 900);
  assert.equal(y.pagesPerDay, 900 / 41);
});

test("Seiten pro Tag in den letzten 30 Tagen", () => {
  assert.equal(pace.pagesPerDay(sampleBooks(), 30, TODAY), 500 / 30);   // book A and book B
  assert.equal(pace.pagesPerDay(sampleBooks(), 1, TODAY), null);
});

test("Seiten pro Tag: auf die Lesetage verteilt, mit Fortschritt", () => {
  const b = { ...sampleBooks()[2], dateStarted: "2026-02-01", progress: [["2026-02-02", 0.5]] };   // 200 Seiten, 1.–5.2.
  const days = pace.pagesByDay(b);
  assert.equal(Math.round(days["2026-02-01"] + days["2026-02-02"]), 100);   // the first half in two days
  assert.equal(Math.round(days["2026-02-05"]), 33);                           // the rest over three days
});

test("Autor:innen", () => {
  const top = authors.topAuthors(sampleBooks());
  assert.equal(top[0].author, "Anna Autorin");
  assert.equal(top[0].books, 2);
  assert.deepEqual(authors.topAuthors(sampleBooks(), "rating").map((r) => r.author), ["Anna Autorin"]);
  assert.deepEqual(authors.ratingDistribution(sampleBooks()), [0, 1, 0, 2, 1]);   // 3,5 → 4
});

test("Wunschliste: am längsten wartend zuerst", () => {
  assert.deepEqual(tbr.waitingList(sampleBooks(), TODAY).map((r) => r.book.title), ["Wunsch alt", "Wunsch neu"]);
});

test("Rückblick Januar", () => {
  const r = recap.recap(sampleBooks(), "month", 2026, 1, TODAY);
  assert.equal(r.books, 2);
  assert.equal(r.previousBooks, 1);
  assert.equal(r.previousLabel, "Dezember 2025");
  assert.equal(r.oldest.title, "Odyssee");
  assert.equal(r.newAuthors, 2);
  assert.equal(r.highlight.rating, 5);
  assert.equal(recap.recap(sampleBooks(), "month", 2026, 3, TODAY), null);
});

test("KI-Anfrage enthält Bücher, Kommentare und Wunschliste", () => {
  const text = ai.feedbackMessages(sampleBooks(), "month", 2026, 1, TODAY)[1].content;
  assert.match(text, /„Odyssee“ von Homer/);
  assert.match(text, /großartig wirklich/);
  assert.match(text, /Wunsch alt/);
  assert.doesNotMatch(text, /Buch C/);
  assert.equal(ai.feedbackMessages(sampleBooks(), "month", 2026, 3, TODAY), null);
});

test("Verlauf: lückenlose Monate, aufgeteilt nach Format", () => {
  assert.deepEqual(timeline.readOverTime(sampleBooks()), [["Dez 25", 1], ["Jan 26", 2], ["Feb 26", 1]]);
  const rows = timeline.splitOverTime(sampleBooks(), { 1: "audio" });
  assert.deepEqual(rows[1], ["Jan 26", { book: 0, audio: 1, open: 1 }]);
  assert.deepEqual(timeline.cumulative([2, 0, 3]), [2, 2, 5]);
});

test("Erscheinungsjahr: Ausreißer, Jahrzehnte, lineare Achse", () => {
  const read = common.readBooks(sampleBooks());
  const [normal, outliers] = publication.splitOutliers(read);
  assert.deepEqual(outliers.map((b) => b.title), ["Odyssee"]);
  assert.deepEqual(publication.publicationGroups(normal), [["1990er", 1], ["2000er", 1], ["2010er", 0], ["2020er", 2]]);
  const axes = publication.scatterAxes(publication.publicationVsRead(normal));
  assert.equal(axes.yearMin, 1995);
  assert.equal(axes.yearMax, 2025);
  assert.deepEqual(axes.yearTicks, [1995, 2000, 2005, 2010, 2015, 2020, 2025]);   // equal gaps
});

test("Wiederholungen ohne Datum: schätzen und selbst wählen", () => {
  const books = sampleBooks().map((b) => (b.title === "Ohne Datum" ? { ...b, readCount: 2 } : b));
  assert.deepEqual(corrections.undatedRereads(books).map((b) => b.title), ["Ohne Datum"]);
  // Neighbours: book C (24.12.2025) before, no book with a date after → no estimate
  assert.deepEqual(corrections.estimateRereadDates(books), {});
  const chosen = corrections.applyReadDates(books, { 5: "2026-01" });
  assert.equal(chosen.find((b) => b.id === "5").dateRead, "2026-01-01");
});

test("Buch oder Hörbuch: Zählen, Filtern, Spiel, Auswertung", () => {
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

test("Zahlen auf Deutsch", () => {
  assert.equal(common.formatNumber(12345.6, 1), "12.345,6");
  assert.equal(common.formatYear(-800), "ca. 800 v. Chr.");
});
