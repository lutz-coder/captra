// Tests: forecasts (js/stats/forecast.js and js/stats/reading_forecast.js)
import assert from "node:assert/strict";
import { test } from "node:test";
import { addDays } from "../../public/js/data/dates.js";
import { makeBook } from "../../public/js/data/books.js";
import { chooseMethod, forecast, finishesPerMonth, monthForecast, monthsAhead, rateAt, dailyCounts, SHORT_HISTORY, withMonteCarlo } from "../../public/js/stats/forecast.js";
import { conditionalRange, entryRange, openBooks, progressCheckpoints, readingForecast, simulate, withPaceRange } from "../../public/js/stats/reading_forecast.js";
import { readPeriods, readingSamples } from "../../engine/python_input.mjs";
import { goalChartSeries, goalProgress } from "../../public/js/stats/goal.js";
import { sameSeries, seriesGate, seriesOf } from "../../public/js/stats/series.js";
import { enjoyment } from "../../public/js/stats/taste.js";

// A book every nth day, backwards from "until"
function steadyBooks(until, days, every, extra = {}) {
  const books = [];
  for (let d = 0; d < days; d += every) {
    books.push(makeBook({ id: `b${d}`, title: `Buch ${d}`, shelf: "read", dateRead: addDays(until, -d), pages: 300, ...extra }));
  }
  return books;
}

const readBook = (title, author, rating, extra = {}) => makeBook({ id: title, title, author, rating, shelf: "read", dateRead: "2026-11-01", ...extra });

test("steady pace: every weighting gives the same", () => {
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

test("weighting: recent days count more", () => {
  // earlier a book every 4th day, for 60 days every day
  const books = [...steadyBooks("2026-09-23", 700, 4), ...steadyBooks("2026-11-22", 60, 1).map((b) => ({ ...b, id: "n" + b.id }))];
  const series = dailyCounts(books, "2026-11-23");
  const t = series.first + series.counts.length - 1;
  assert.ok(rateAt(series, t, 7) > rateAt(series, t, 365));
  const fc = forecast(books, "2026-11-23");
  assert.ok(fc.results.length === 8);
  assert.ok(fc.results[0].error <= fc.results[fc.results.length - 1].error);   // sortiert, bester zuerst
});

test("the previous choice stays as long as it is at most 10 % worse", () => {
  const results = [{ method: 30, error: 10 }, { method: 60, error: 10.5 }, { method: 90, error: 12 }];
  assert.equal(chooseMethod(results, 60).method, 60);
  assert.equal(chooseMethod(results, 90).method, 30);
  assert.equal(chooseMethod(results, null).method, 30);
});

test("too little reading history: average since the first book, also across New Year's Eve", () => {
  // 4 books since the end of August, none in the new year yet: not 0
  const books = ["2026-08-30", "2026-09-10", "2026-10-06", "2026-11-08"].map((day, i) => makeBook({ id: `k${i}`, title: `Buch ${i}`, shelf: "read", dateRead: day, pages: 200 }));
  const fc = forecast(books, "2027-01-02");
  assert.equal(fc.fallback, true);
  assert.equal(fc.method, SHORT_HISTORY);
  assert.equal(fc.low, null);
  assert.deepEqual([fc.historyBooks, fc.historyDays, fc.total], [4, 126, 12]);
  // one book yesterday does not promise 180 more
  const start = forecast(books.slice(0, 1).map((b) => ({ ...b, dateRead: "2027-01-01" })), "2027-01-02");
  assert.deepEqual([start.historyDays, start.total], [60, 7]);
});

test("month forecast and goal", () => {
  const books = steadyBooks("2026-11-22", 900, 2);
  const fc = forecast(books, "2026-11-23");
  const m = monthForecast(books, "2026-11-23", fc.rate);
  assert.equal(m.daysLeft, 7);
  assert.ok(m.forecast >= m.done);
  const g = goalProgress(books, 150, "2026-11-23", fc);
  assert.equal(g.forecast, fc.total);
  const series = goalChartSeries(books, 150, "2026-11-23", fc);
  assert.equal(series.actual[10], null);         // November is still running
  assert.equal(series.forecast[9], series.actual[9]);   // forecast starts at the end of October
  assert.deepEqual([series.low[11], series.forecast[11], series.high[11]], [fc.low, fc.total, fc.high]);
  // with the engine's numbers the dashed line ends at the number in the text too, not at the pace
  const engine = goalChartSeries(books, 150, "2026-11-23", { ...fc, low: fc.total - 30, total: fc.total - 20, high: fc.total - 10 });
  assert.deepEqual([engine.low[11], engine.forecast[11], engine.high[11]], [fc.total - 30, fc.total - 20, fc.total - 10]);
});

test("forecasting: when a book is finished, the others go faster", () => {
  // 100 pages per day for two books: 50 + 300 pages
  const done = simulate([{ id: "a", remaining: 50 }, { id: "b", remaining: 300 }], 100);
  assert.equal(done.a, 0);   // finished today (50 pages = half of 100)
  assert.equal(done.b, 3);   // today 50, then alone 100 per day: 150, 250, 350 → on the third day after
});

test("current books: audiobooks count separately, parallel books share the pace", () => {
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
  assert.equal(item("c2").daysLeft, 3);    // 25 pages a day, 100 pages
  assert.equal(item("c3").daysLeft, 1);    // audiobook alone: 200 per day
  // thick one: 4 days at 25, then alone 50 a day: 100 + 50·8 = 500 → Tag 11
  assert.equal(item("c1").daysLeft, 11);
});

test("range in books: a reading break does not inflate it", () => {
  // a book every 2nd day, but a 120-day break from March to July
  const books = steadyBooks("2026-11-22", 900, 2)
    .filter((b) => !(b.dateRead >= "2026-03-01" && b.dateRead <= "2026-06-28"));
  const fc = forecast(books, "2026-11-23");
  assert.ok(fc.low <= fc.total && fc.total <= fc.high);
  assert.ok(fc.low >= fc.done);
  // at most ~10 books above the forecast (with factors it would be a multiple)
  assert.ok(fc.high - fc.total <= 12, `Spanne ${fc.low} bis ${fc.high}, Prognose ${fc.total}`);
});

test("progress does not change the forecast, expectedOn grows with the days", () => {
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

test("solo pace: all pages ÷ all reading days, no median", () => {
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

test("started yesterday: first day counts half, not 'longer than usual' right away", () => {
  const today = "2026-11-24";
  const history = [];
  for (let i = 0; i < 10; i++) {
    const end = addDays(today, -10 - i * 4);
    history.push(makeBook({ id: `r${i}`, title: `Gelesen ${i}`, shelf: "read", pages: 300, dateRead: end, dateStarted: addDays(end, -1) }));   // 150 a day
  }
  const c = makeBook({ id: "c", title: "Kurz", shelf: "currently-reading", pages: 150, dateStarted: addDays(today, -1) });
  const rf = readingForecast([...history, c], [c], {}, today, 300, 50);
  const item = rf.items[0];
  assert.equal(item.overdue, false);
  assert.ok(Math.abs(item.read - 75) < 1, `bisher ${item.read}`);   // halber Tag zu 150
});

test("Monte Carlo from the engine: range and middle for today, chance for the goal, only when fresh", () => {
  const fc = { year: 2026, done: 230, daysLeft: 25, remaining: 15, total: 245, low: 238, high: 250 };
  const mc = { today: "2026-12-06", days_left: 25, p10: 10, p50: 16, p90: 22, histogram: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.5, 0, 0, 0, 0, 0, 0.3, 0, 0, 0, 0, 0, 0.2],
    method: "Monte Carlo, Wochen, alle Tage gleich", coverage: 0.78, tests: 52, horizon: 25,
    calibration: [{ name: "Monte Carlo, Wochen, alle Tage gleich", block: 7, coverage: 0.78 }, { name: "Bisher in der App: Tempo + Spanne aus alten Fehlern", block: 0, coverage: 0.6 }] };
  const same = withMonteCarlo(fc, mc, "2026-12-06", 246);
  assert.deepEqual([same.low, same.total, same.high], [240, 246, 252]);
  assert.equal(Math.round(same.mc.chance * 100), 50);   // 230 + 16 and 230 + 22 reach 246
  assert.equal(same.mc.calibration.length, 2);
  // a day later with one more book read: scaled to 24 days
  const later = withMonteCarlo({ ...fc, done: 231, daysLeft: 24 }, mc, "2026-12-07", 0);
  assert.equal(later.mc.scaled, true);
  assert.equal(later.mc.chance, null);
  assert.equal(later.high, Math.round(231 + 22 * 24 / 25));
  // too old, last year or missing: the app's own range stays
  assert.equal(withMonteCarlo(fc, mc, "2026-12-10"), fc);
  assert.equal(withMonteCarlo(fc, { ...mc, today: "2025-12-06" }, "2026-12-06"), fc);
  assert.equal(withMonteCarlo(fc, null, "2026-12-06"), fc);
  assert.equal(withMonteCarlo(fc, { note: "Noch keine gelesenen Bücher mit Datum." }, "2026-12-06"), fc);
});

test("reading now: the engine's Monte Carlo range is used when fresh and better, otherwise the quarters", () => {
  const paces = { book: { pace: 40, low: 30, high: 50, source: "own" }, audio: { pace: 60, low: 50, high: 70, source: "book" } };
  const mc = { today: "2026-12-05", groups: { book: { p10: 20, p50: 38, p90: 65, keep_app_range: false }, audio: { p10: 1, p50: 2, p90: 3 } } };
  const out = withPaceRange(paces, mc, "2026-12-06");
  assert.equal(out.book.rangeLow, 20);
  assert.equal(out.book.rangeHigh, 65);
  assert.equal(out.book.low, 30);   // "länger dran als üblich" keeps using the slow quarter
  assert.equal(out.audio.rangeLow, 50);   // audio borrows the book pace: no engine range
  const keep = withPaceRange(paces, { ...mc, groups: { book: { ...mc.groups.book, keep_app_range: true } } }, "2026-12-06");
  assert.equal(keep.book.rangeLow, 30);
  assert.equal(keep.book.mc.keepApp, true);
  const old = withPaceRange(paces, mc, "2026-12-20");   // too old
  assert.equal(old.book.rangeHigh, 50);
  assert.equal(old.book.mc, null);
});

test("reading now: the late date comes from the slow pace of the range", () => {
  const books = [];
  for (let i = 0; i < 8; i++) {
    const start = addDays("2026-09-01", i * 10);
    books.push(makeBook({ id: `b${i}`, title: `B${i}`, author: "A", shelf: "read", pages: 300, dateStarted: start, dateRead: addDays(start, 9), dateAdded: start }));
  }
  const current = [makeBook({ id: "now", title: "Now", author: "A", shelf: "currently-reading", pages: 600, dateStarted: "2026-12-06", dateAdded: "2026-12-06" })];
  const mc = { today: "2026-12-06", groups: { book: { p10: 10, p50: 30, p90: 60, keep_app_range: false } } };
  const without = readingForecast(books, current, {}, "2026-12-06", 300, 30).items[0];
  const withMc = readingForecast(books, current, {}, "2026-12-06", 300, 30, mc).items[0];
  assert.equal(withMc.daysLeft, without.daysLeft);   // the middle stays
  assert.ok(withMc.daysLeftHigh > without.daysLeftHigh);
  assert.ok(withMc.daysLeftLow <= without.daysLeftLow);
  // what the engine gets: the same solo paces, with start and end
  const samples = readingSamples(books, current, {}, "2026-12-06");
  assert.equal(samples.length, 8);
  assert.deepEqual(Object.keys(samples[0]).sort(), ["eff_days", "end", "group", "pages", "real_start", "solo", "start"]);
  assert.ok(samples.every((s) => s.start <= s.end && s.real_start));
});

test("reading now: the longer a book is open without being finished, the narrower its range", () => {
  const grid = Array.from({ length: 99 }, (_, i) => 5 + i);   // paces 5 … 103 pages/day
  const all = conditionalRange(grid, Infinity);
  assert.ok(Math.abs(all.low - 14.8) < 0.01 && Math.abs(all.high - 93.2) < 0.01);
  const narrow = conditionalRange(grid, 40);   // finished already with more than 40 pages/day
  assert.ok(narrow.high < 40 && narrow.low < all.low && narrow.kept < 0.4);
  assert.equal(conditionalRange(grid, 10), null);   // almost nothing left: "länger dran als üblich"
  // in the forecast: a book open for 16 days narrows (fast paces would have finished it)
  const books = [];
  for (let i = 0; i < 8; i++) {
    const start = addDays("2026-09-01", i * 10);
    books.push(makeBook({ id: `b${i}`, title: `B${i}`, author: "A", shelf: "read", pages: 300, dateStarted: start, dateRead: addDays(start, 9), dateAdded: start }));
  }
  const mc = { today: "2026-12-06", groups: { book: { p10: 10, p50: 30, p90: 100, grid: Array.from({ length: 99 }, (_, i) => 5 + i), keep_app_range: false } } };
  const fresh = makeBook({ id: "new", title: "New", author: "A", shelf: "currently-reading", pages: 600, dateStarted: "2026-12-06", dateAdded: "2026-12-06" });
  const older = { ...fresh, id: "old", title: "Old", dateStarted: "2026-11-20", dateAdded: "2026-11-20" };
  const [a] = readingForecast(books, [fresh], {}, "2026-12-06", 300, 30, mc).items;
  const [b] = readingForecast(books, [older], {}, "2026-12-06", 300, 30, mc).items;
  assert.equal(a.range.kept, 1);   // just started: nothing known yet
  assert.ok(b.range.kept < 1 && b.range.high < a.range.high);
  assert.ok(b.daysLeftLow >= 1);
});

test("reading now: your entry is where you are, and its pace picks the fast or slow part of the range", () => {
  const grid = Array.from({ length: 99 }, (_, i) => 5 + i);   // paces 5 … 103 pages/day
  // no entry: the same as the plain range
  assert.deepEqual(entryRange(grid, Infinity, 0, 0), conditionalRange(grid, Infinity));
  // an entry pulls the middle towards its pace, more days pull harder and narrow the range
  const oneDay = entryRange(grid, Infinity, 20, 1);
  const tenDays = entryRange(grid, Infinity, 20, 10);
  const plainMid = conditionalRange(grid, Infinity).mid;
  assert.ok(oneDay.mid < plainMid && tenDays.mid < oneDay.mid && Math.abs(tenDays.mid - 20) <= 2);
  assert.ok(tenDays.high - tenDays.low < oneDay.high - oneDay.low);
  // faster than every book: the fastest values, never an error
  assert.ok(entryRange(grid, Infinity, 500, 5).mid >= 95);
  const books = [];
  for (let i = 0; i < 8; i++) {
    const start = addDays("2026-09-01", i * 10);
    books.push(makeBook({ id: `b${i}`, title: `B${i}`, author: "A", shelf: "read", pages: 300, dateStarted: start, dateRead: addDays(start, 9), dateAdded: start }));
  }
  const mc = { today: "2026-12-06", groups: { book: { p10: 10, p50: 30, p90: 100, grid, keep_app_range: false } } };
  const book = makeBook({ id: "n", title: "Now", author: "A", shelf: "currently-reading", pages: 1000, dateStarted: "2026-11-30", dateAdded: "2026-11-30" });
  const run = (progress) => readingForecast(books, [book], {}, "2026-12-06", 300, 30, mc, progress).items[0];
  const plain = run(null);
  // page 60 on 4 Dec (4.5 reading days since 30 Nov): a slow book. Page 450: a fast one.
  const slow = run({ now: [["2026-12-04", 60, "page"]] });
  const fast = run({ now: [["2026-12-04", 450, "page"]] });
  assert.ok(slow.range.mid < plain.range.mid && fast.range.mid > plain.range.mid);
  assert.ok(Math.abs(slow.range.entryPace - 60 / 4.5) < 1e-9 && slow.range.entryDays === 4.5);
  // read so far = your entry + the middle pace × the one reading day after it (5 Dec)
  assert.ok(Math.abs(slow.read - (60 + slow.range.mid)) < 1e-9);
  assert.ok(Math.abs(fast.read - (450 + fast.range.mid)) < 1e-9);
  // the slow entry lowers what is read so far: the forecast no longer runs ahead of you
  assert.ok(slow.read < plain.read && slow.daysLeft > plain.daysLeft && fast.daysLeft < plain.daysLeft);
  // "erwartet" does not move with your entries: faster than usual = ahead of it
  assert.equal(slow.expectedOn("2026-12-05"), plain.expectedOn("2026-12-05"));
  assert.equal(fast.expectedOn("2026-12-05"), plain.expectedOn("2026-12-05"));
  assert.ok(fast.read / 1000 > fast.expectedOn("2026-12-05"));
  // an entry today: nothing added on top
  const todayEntry = run({ now: [["2026-12-06", 300, "page"]] });
  assert.equal(todayEntry.read, 300);
  // almost at the end: not "longer than usual", just the rest
  const end = run({ now: [["2026-12-05", 990, "page"]] });
  assert.equal(end.overdue, false);
  assert.ok(end.remaining <= 50 && end.daysLeft <= 1);
});

test("engine input for the year forecast: open books with reading units and entries, periods of read books", () => {
  const read = makeBook({ id: "r", title: "R", author: "A", shelf: "read", pages: 300, dateStarted: "2026-11-01", dateRead: "2026-11-10", dateAdded: "2026-11-01" });
  const noPages = makeBook({ id: "x", title: "X", author: "A", shelf: "read", dateRead: "2026-11-20" });
  const now = makeBook({ id: "n", title: "Now", author: "A", shelf: "currently-reading", pages: 400, dateStarted: "2026-12-01", dateAdded: "2026-12-01" });
  const [o] = openBooks([read, noPages, now], [now], {}, "2026-12-06", 300, { now: [["2026-12-03", 100, "page"]] });
  assert.equal(o.group, "book");
  assert.equal(o.units, 4.5);   // 1 Dec half, 2–5 Dec whole
  assert.equal(o.entered, 100);
  assert.equal(o.entry_units, 2.5);   // 1 Dec half, 2–3 Dec whole
  const periods = readPeriods([read, noPages, now], [now], {}, "2026-12-06");
  assert.deepEqual(periods.map((p) => [p.start, p.end]), [["2026-11-01", "2026-11-10"], ["2026-11-20", "2026-11-20"]]);
});

test("engine input for the entry test: points per book (reading days, pages), the finishing day with all pages", () => {
  const read = makeBook({ id: "r", title: "R", author: "A", shelf: "read", pages: 300, dateStarted: "2026-11-01", dateRead: "2026-11-10", dateAdded: "2026-11-01" });
  const now = makeBook({ id: "n", title: "Now", author: "A", shelf: "currently-reading", pages: 400, dateStarted: "2026-12-01", dateAdded: "2026-12-01" });
  const progress = { r: [["2026-11-03", 50, "percent"], ["2026-10-01", 10, "percent"]], now: [["2026-12-03", 100, "page"]] };
  const points = progressCheckpoints([read, now], [now], {}, "2026-12-06", progress);
  const byStart = Object.fromEntries(points.map((p) => [p.start, p]));
  assert.deepEqual(byStart["2026-12-01"].points, [[2.5, 100]]);
  assert.deepEqual(byStart["2026-11-01"].points, [[2.5, 150], [9.5, 300]]);   // entry before the start left out
  assert.ok(points.every((p) => !("title" in p)));
  assert.deepEqual(progressCheckpoints([read], [], {}, "2026-12-06", null), []);
});

test("reading now: the engine's factor for the pace after your entry", () => {
  const grid = Array.from({ length: 99 }, (_, i) => 5 + i);
  const books = [];
  for (let i = 0; i < 8; i++) {
    const start = addDays("2026-09-01", i * 10);
    books.push(makeBook({ id: `b${i}`, title: `B${i}`, author: "A", shelf: "read", pages: 300, dateStarted: start, dateRead: addDays(start, 9), dateAdded: start }));
  }
  const book = makeBook({ id: "n", title: "Now", author: "A", shelf: "currently-reading", pages: 1000, dateStarted: "2026-11-30", dateAdded: "2026-11-30" });
  const progress = { now: [["2026-12-03", 60, "page"]] };
  const mc = (entry) => ({ today: "2026-12-06", entry, groups: { book: { p10: 10, p50: 30, p90: 100, grid, keep_app_range: false } } });
  const plain = readingForecast(books, [book], {}, "2026-12-06", 300, 30, mc({ sigma: 0.3, factor: 1 }), progress).items[0];
  const faster = readingForecast(books, [book], {}, "2026-12-06", 300, 30, mc({ sigma: 0.3, factor: 1.5 }), progress).items[0];
  assert.ok(Math.abs(faster.range.mid - 1.5 * plain.range.mid) < 1e-9);
  assert.ok(faster.read > plain.read && faster.daysLeft <= plain.daysLeft);
  assert.equal(faster.expectedOn("2026-12-05"), plain.expectedOn("2026-12-05"));   // "erwartet" stays without entries
});

test("coming months: all bars of the year add up to the year forecast", () => {
  const counts = [5, 7, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const month = { done: 2, forecast: 6 };   // March: 2 read so far, about 6 at the end
  const sum = (list) => list.reduce((a, b) => a + b, 0);
  const none = new Array(12).fill(0);
  const even = monthsAhead(100, 2027, counts, 3, month, none);
  assert.equal(Math.round(12 + sum(even)), 100);
  assert.deepEqual(even.slice(0, 3), [0, 0, 6]);
  // three open books end in April: they raise April, the rest of the year gets less, the sum stays
  const open = finishesPerMonth(["2027-04-02", "2027-04-11", "2027-04-30", "2028-01-03", null], 2027);
  assert.equal(open[3], 3);
  const withOpen = monthsAhead(100, 2027, counts, 3, month, open);
  assert.equal(Math.round(12 + sum(withOpen)), 100);
  assert.ok(withOpen[3] > even[3] && withOpen[4] < even[4]);
  // never fewer this month than are read and nearly finished, never below zero, December has no months ahead
  assert.equal(monthsAhead(100, 2027, counts, 3, month, finishesPerMonth(new Array(7).fill("2027-03-20"), 2027))[2], 9);
  assert.equal(monthsAhead(10, 2027, counts, 3, month, none)[5], 0);
  assert.equal(monthsAhead(100, 2027, counts, 12, month, none)[11], 6);
});
