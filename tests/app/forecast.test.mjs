// Tests: forecasts (js/stats/forecast.js and js/stats/reading_forecast.js)
import assert from "node:assert/strict";
import { test } from "node:test";

import { addDays } from "../../public/js/data/dates.js";
import { makeBook } from "../../public/js/data/books.js";
import { chooseMethod, forecast, monthForecast, rateAt, dailyCounts, YEAR_AVERAGE } from "../../public/js/stats/forecast.js";
import { readingForecast, simulate } from "../../public/js/stats/reading_forecast.js";
import { goalChartSeries, goalProgress } from "../../public/js/stats/goal.js";

// A book every nth day, backwards from "until"
function steadyBooks(until, days, every, extra = {}) {
  const books = [];
  for (let d = 0; d < days; d += every) {
    books.push(makeBook({ id: `b${d}`, title: `Buch ${d}`, shelf: "read", dateRead: addDays(until, -d), pages: 300, ...extra }));
  }
  return books;
}

test("Gleichmäßiges Tempo: jede Gewichtung kommt auf dasselbe", () => {
  const books = steadyBooks("2026-11-22", 900, 2);
  const fc = forecast(books, "2026-11-23");
  assert.ok(Math.abs(fc.rate - 0.5) < 0.05, `Tempo ${fc.rate}`);
  assert.equal(fc.daysLeft, 38);
  assert.equal(fc.horizon, 38);
  assert.ok(fc.tests >= 8);
  assert.equal(fc.fallback, false);
  assert.ok(Math.abs(fc.total - (fc.done + 19)) <= 1);
  assert.ok(fc.low <= fc.total && fc.total <= fc.high);
});

test("Gewichtung: jüngere Tage zählen mehr", () => {
  // earlier a book every 4th day, for 60 days every day
  const books = [...steadyBooks("2026-09-23", 700, 4), ...steadyBooks("2026-11-22", 60, 1).map((b) => ({ ...b, id: "n" + b.id }))];
  const series = dailyCounts(books, "2026-11-23");
  const t = series.first + series.counts.length - 1;
  assert.ok(rateAt(series, t, 7) > rateAt(series, t, 365));
  const fc = forecast(books, "2026-11-23");
  assert.ok(fc.results.length === 8);
  assert.ok(fc.results[0].error <= fc.results[fc.results.length - 1].error);   // sortiert, bester zuerst
});

test("Die bisherige Wahl bleibt, solange sie höchstens 10 % schlechter ist", () => {
  const results = [{ method: 30, error: 10 }, { method: 60, error: 10.5 }, { method: 90, error: 12 }];
  assert.equal(chooseMethod(results, 60).method, 60);
  assert.equal(chooseMethod(results, 90).method, 30);
  assert.equal(chooseMethod(results, null).method, 30);
});

test("Zu wenig Lesegeschichte: alte Rechnung (Schnitt seit 1. Januar)", () => {
  const books = steadyBooks("2026-11-20", 40, 2);
  const fc = forecast(books, "2026-11-23");
  assert.equal(fc.fallback, true);
  assert.equal(fc.method, YEAR_AVERAGE);
  assert.equal(fc.low, null);
});

test("Monatsprognose und Ziel", () => {
  const books = steadyBooks("2026-11-22", 900, 2);
  const fc = forecast(books, "2026-11-23");
  const m = monthForecast(books, "2026-11-23", fc.rate);
  assert.equal(m.daysLeft, 7);
  assert.ok(m.forecast >= m.done);
  const g = goalProgress(books, 150, "2026-11-23", fc);
  assert.equal(g.forecast, fc.total);
  const series = goalChartSeries(books, 150, "2026-11-23", fc);
  assert.equal(series.actual[10], null);         // November is still running
  assert.equal(series.forecast[9], series.actual[9]);   // Prognose beginnt am Ende Oktober
  assert.ok(series.low[11] <= series.forecast[11] && series.forecast[11] <= series.high[11]);
});

test("Vorausrechnen: wird ein Buch fertig, gehen die anderen schneller", () => {
  // 100 pages per day for two books: 50 + 300 pages
  const done = simulate([{ id: "a", remaining: 50 }, { id: "b", remaining: 300 }], 100);
  assert.equal(done.a, 0);   // finished today (50 pages = half of 100)
  assert.equal(done.b, 3);   // today 50, then alone 100 per day: 150, 250, 350 → on the third day after
});

test("Aktuelle Bücher: Hörbücher zählen getrennt, parallele Bücher teilen sich das Tempo", () => {
  const today = "2026-11-23";
  const history = [];
  // 10 books, 200 pages each in 4 days, one after another: solo pace 50 pages per day
  for (let i = 0; i < 10; i++) {
    const end = addDays(today, -1 - i * 5);
    history.push(makeBook({ id: `r${i}`, title: `Gelesen ${i}`, shelf: "read", pages: 200, dateRead: end, dateStarted: addDays(end, -3) }));
  }
  // 5 audiobooks, 400 pages each in 2 days: 200 pages per day
  for (let i = 0; i < 5; i++) {
    const end = addDays(today, -2 - i * 5);
    history.push(makeBook({ id: `h${i}`, title: `Gehört ${i}`, shelf: "read", pages: 400, dateRead: end, dateStarted: addDays(end, -1) }));
  }
  const current = [
    makeBook({ id: "c1", title: "Dick", shelf: "currently-reading", pages: 500, dateStarted: today }),
    makeBook({ id: "c2", title: "Dünn", shelf: "currently-reading", pages: 100, dateStarted: today }),
    makeBook({ id: "c3", title: "Hörbuch", shelf: "currently-reading", pages: 400, dateStarted: today }),
  ];
  const formats = Object.fromEntries(history.filter((b) => b.id.startsWith("h")).map((b) => [b.id, "audio"]));
  formats.c3 = "audio";
  const rf = readingForecast([...history, ...current], current, formats, today, 300, 50);
  assert.equal(Math.round(rf.paces.book.pace), 50);
  assert.equal(Math.round(rf.paces.audio.pace), 200);
  assert.equal(rf.paces.book.open, 2);
  const item = (id) => rf.items.find((i) => i.book.id === id);
  assert.equal(item("c2").daysLeft, 3);    // 25 Seiten pro Tag, 100 Seiten
  assert.equal(item("c3").daysLeft, 1);    // audiobook alone: 200 per day
  // Dick: 4 Tage zu 25, danach allein 50 pro Tag: 100 + 50·8 = 500 → Tag 11
  assert.equal(item("c1").daysLeft, 11);
});

test("Spanne in Büchern: eine Lesepause bläht sie nicht auf", () => {
  // a book every 2nd day, but a 120-day break from March to July
  const books = steadyBooks("2026-11-22", 900, 2)
    .filter((b) => !(b.dateRead >= "2026-03-01" && b.dateRead <= "2026-06-28"));
  const fc = forecast(books, "2026-11-23");
  assert.ok(fc.low <= fc.total && fc.total <= fc.high);
  assert.ok(fc.low >= fc.done);
  // at most ~10 books above the forecast (with factors it would be a multiple)
  assert.ok(fc.high - fc.total <= 12, `Spanne ${fc.low} bis ${fc.high}, Prognose ${fc.total}`);
});

test("Fortschritt ändert die Prognose nicht (ab 3.5), expectedOn wächst mit den Tagen", () => {
  const today = "2026-11-24";
  const history = [];
  for (let i = 0; i < 10; i++) {
    const end = addDays(today, -30 - i * 5);
    history.push(makeBook({ id: `r${i}`, title: `Gelesen ${i}`, shelf: "read", pages: 200, dateRead: end, dateStarted: addDays(end, -3) }));
  }
  const without = makeBook({ id: "ohne", title: "Ohne", shelf: "currently-reading", pages: 500, dateStarted: addDays(today, -2) });
  const withP = makeBook({ id: "mit", title: "Mit", shelf: "currently-reading", pages: 500, dateStarted: addDays(today, -2), progress: [[addDays(today, -1), 0.9]] });
  const rf = readingForecast([...history, without, withP], [without, withP], {}, today, 300, 50);
  const item = (id) => rf.items.find((i) => i.book.id === id);
  assert.equal(Math.round(item("ohne").read), Math.round(item("mit").read));
  assert.equal(item("mit").daysLeft, item("ohne").daysLeft);
  const e = item("ohne");
  assert.ok(e.expectedOn(addDays(today, -2)) < e.expectedOn(today));
  assert.ok(e.expectedOn(today) <= 1);
});

test("Allein-Tempo: alle Seiten ÷ alle Lesetage, kein Median", () => {
  const today = "2026-11-24";
  const history = [];
  // 6 thin books: 150 pages each in 1 day; 4 thick ones: 700 pages each in 14 days (one after another)
  let end = addDays(today, -1);
  for (let i = 0; i < 6; i++) { history.push(makeBook({ id: `d${i}`, title: `Dünn ${i}`, shelf: "read", pages: 150, dateRead: end, dateStarted: end })); end = addDays(end, -1); }
  for (let i = 0; i < 4; i++) { history.push(makeBook({ id: `k${i}`, title: `Dick ${i}`, shelf: "read", pages: 700, dateRead: end, dateStarted: addDays(end, -13) })); end = addDays(end, -14); }
  const rf = readingForecast(history, [], {}, today, 300, 50);
  // (6·150 + 4·700) / (6 + 56) = 3700 / 62 ≈ 60 (the median would be 150)
  assert.equal(Math.round(rf.paces.book.pace), 60);
  const { low, pace, high } = rf.paces.book;
  assert.ok(low <= pace && pace <= high);
  assert.equal(Math.round(low), 50);   // weighted by reading days: the thick books (56 of 62 days) set the slow quarter
});

test("Gestern angefangen: Anfangstag halb, nicht gleich 'länger dran als üblich'", () => {
  const today = "2026-11-24";
  const history = [];
  for (let i = 0; i < 10; i++) {
    const end = addDays(today, -10 - i * 4);
    history.push(makeBook({ id: `r${i}`, title: `Gelesen ${i}`, shelf: "read", pages: 300, dateRead: end, dateStarted: addDays(end, -1) }));   // 150 am Tag
  }
  const c = makeBook({ id: "c", title: "Kurz", shelf: "currently-reading", pages: 150, dateStarted: addDays(today, -1) });
  const rf = readingForecast([...history, c], [c], {}, today, 300, 50);
  const item = rf.items[0];
  assert.equal(item.overdue, false);
  assert.ok(Math.abs(item.read - 75) < 1, `bisher ${item.read}`);   // halber Tag zu 150
});
