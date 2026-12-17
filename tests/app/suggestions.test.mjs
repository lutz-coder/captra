// Tests for the taste model and the suggestions
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeBook } from "../../public/js/data/books.js";
import { FEATURES, featureVector, TAGS, inSeries, popularity, setReadersLookup, usable, useNewTags } from "../../public/js/stats/dna.js";
import { candidateKey, coreTitle, knownWork, readByAuthor, sameTitleWithoutAuthor, titleWithoutAuthor } from "../../public/js/stats/recommend.js";
import { backtest, enjoyment, fitTaste, predict, readerNorms, solve, spearman, tasteProfile, trainingRows, rowWeight } from "../../public/js/stats/taste.js";
import { axesByYear, likedByPeriod, tagShift } from "../../public/js/stats/taste_change.js";
import { readFileSync } from "node:fs";
import { findMine, remember } from "../../public/js/stats/search_mine.js";
import { groupsOf } from "../../public/js/stats/stack_groups.js";
import { formulaNumbers } from "../../public/js/stats/rec_formulas.js";
import { checkFraction, fractionToPercent, prefill } from "../../public/js/stats/own_progress.js";
import { sameSeries, seriesGate, seriesOf } from "../../public/js/stats/series.js";

// random, but the same every time
function random(seed) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
}

// A made-up reader: likes humour and characters, does not like dark books
function fakeReader(count) {
  const rnd = random(7);
  const books = [];
  const dna = {};
  for (let i = 0; i < count; i++) {
    const axes = Array.from({ length: 7 }, () => 1 + Math.round(rnd() * 4));
    const tags = rnd() < 0.3 ? ["feministisch"] : [];
    const joy = 0.8 * (axes[5] - 3) / 2 + 0.6 * (axes[2] - 3) / 2 + 0.5 * (axes[4] - 3) / 2 + (rnd() - 0.5) * 0.4;
    const rating = Math.max(1, Math.min(5, Math.round(3.8 + joy * 1.5)));
    const day = `20${String(10 + Math.floor(i / 12)).padStart(2, "0")}-${String((i % 12) + 1).padStart(2, "0")}-15`;
    books.push(makeBook({ id: String(i), title: `Buch ${i}`, author: `Autorin ${i}`, shelf: "read", rating, pages: 300, dateRead: day }));
    dna[String(i)] = { known: true, axes, tags };
  }
  return { books, dna };
}

const PUBLIC = new URL("../../public/", import.meta.url);

const read = (name) => readFileSync(new URL(name, PUBLIC), "utf8");

const index = (key) => FEATURES.findIndex(([k]) => k === key);

const readBook = (title, author, rating, extra = {}) => makeBook({ id: title, title, author, rating, shelf: "read", dateRead: "2026-11-01", ...extra });

test("system of equations and rank correlation", () => {
  assert.deepEqual(solve([[2, 1], [1, 3]], [3, 5]).map((v) => Math.round(v * 1000) / 1000), [0.8, 1.4]);
  assert.equal(spearman([1, 2, 3, 4], [10, 20, 30, 40]), 1);
  assert.equal(spearman([1, 2, 3, 4], [4, 3, 2, 1]), -1);
});

test("enjoyment score: stars against your own average, plus pace, break, rereading, abandoning", () => {
  const books = [
    makeBook({ id: "1", shelf: "read", rating: 5, pages: 300, dateStarted: "2026-01-01", dateRead: "2026-01-03", readCount: 2 }),
    makeBook({ id: "2", shelf: "read", rating: 3, pages: 300, dateStarted: "2026-02-01", dateRead: "2026-02-28",
      progress: [["2026-02-02", 0.2], ["2026-02-25", 0.5]] }),
    makeBook({ id: "3", shelf: "read", rating: 4, pages: 300, dateStarted: "2026-03-01", dateRead: "2026-03-10" }),
    makeBook({ id: "4", shelf: "did-not-finish" }),
  ];
  const norms = readerNorms(books);
  assert.equal(norms.avg, 4);
  const fast = enjoyment(books[0], norms);
  assert.ok(fast.signals.some(([t]) => t === "schneller gelesen als sonst"));
  assert.ok(fast.signals.some(([t]) => t === "wiedergelesen"));
  const slow = enjoyment(books[1], norms);
  assert.ok(slow.signals.some(([t]) => t.includes("Tage Pause")));
  assert.ok(slow.value < -1);
  assert.equal(enjoyment(books[3], norms).value, -2);
  assert.equal(enjoyment(makeBook({ shelf: "to-read" }), norms), null);
});

test("taste model finds the preferences again and beats chance in the look-back", () => {
  const { books, dna } = fakeReader(160);
  const rows = trainingRows(books, dna, readerNorms(books));
  const model = fitTaste(rows);
  const weight = (key) => model.weights[FEATURES.findIndex(([k]) => k === key)];
  assert.ok(weight("axis:humor") > 0.2);
  assert.ok(weight("axis:focus") > 0.1);
  assert.ok(weight("axis:mood") > 0.1);
  assert.ok(Math.abs(weight("axis:tempo")) < 0.15);
  const profile = tasteProfile(model, rows);
  assert.equal(profile.likes[0].key, "axis:humor");
  const test = backtest(rows);
  assert.ok(test.correlation > 0.5);
  assert.ok(test.hits / test.picks > test.baseRate / 100);
  assert.equal(fitTaste(rows.slice(0, 10)), null);   // too few books
  const funny = predict(model, featureVector({ axes: [3, 3, 5, 3, 5, 5, 1], tags: [] }, { pages: 300 })).value;
  const grim = predict(model, featureVector({ axes: [3, 3, 1, 3, 1, 1, 1], tags: [] }, { pages: 300 })).value;
  assert.ok(funny > grim);
});

test("recognising already read books, also in another edition or language", () => {
  const read = readByAuthor([
    makeBook({ title: "Moby-Dick oder Der Wal", author: "Herman Melville", shelf: "read", year: 1851 }),
    makeBook({ title: "Die Glasglocke", author: "Sylvia Plath", shelf: "did-not-finish", year: 1963 }),
    makeBook({ title: "Kairos", author: "Jenny Erpenbeck", shelf: "to-read", year: 2021 }),
  ]);
  assert.equal(coreTitle("Moby Dick; or, The Whale"), "mobydick");
  assert.equal(knownWork({ title: "Moby Dick; or, The Whale", author: "Herman Melville", year: 1851 }, read), true);
  assert.equal(knownWork({ title: "Moby-Dick", author: "Herman Melville" }, read), true);
  assert.equal(knownWork({ title: "The Bell Jar", author: "Sylvia Plath", year: 1963 }, read), true);
  assert.equal(knownWork({ title: "Bartleby, the Scrivener", author: "Herman Melville", year: 1853 }, read), false);
  assert.equal(knownWork({ title: "Kairos", author: "Jenny Erpenbeck", year: 2021 }, read), false);   // wish list: may be suggested
});

test("a title that names the author is the same book as the title without the name", () => {
  assert.deepEqual(titleWithoutAuthor("Das Tagebuch der Anne Frank", "Anne Frank"), { key: "tagebuch", named: true });
  assert.equal(sameTitleWithoutAuthor("Tagebuch", "Das Tagebuch der Anne Frank", "Anne Frank"), true);
  assert.equal(sameTitleWithoutAuthor("Stefan Zweig: Sternstunden der Menschheit", "Sternstunden der Menschheit", "Stefan Zweig"), true);
  assert.equal(sameTitleWithoutAuthor("Train by Danny M. Cohen (2015-01-13)", "Train", "Danny M. Cohen"), true);
  // neither title names the author: left to the other rules ("Der Prozess" ≠ "Prozess" is not decided here)
  assert.equal(sameTitleWithoutAuthor("Der Prozess", "Prozess", "Franz Kafka"), false);
  // a title that is only the name says nothing
  assert.equal(sameTitleWithoutAuthor("Kafka", "Franz Kafka", "Franz Kafka"), false);
  assert.equal(sameTitleWithoutAuthor("Das Urteil", "Das Tagebuch der Anne Frank", "Anne Frank"), false);
  const read = readByAuthor([makeBook({ title: "Tagebuch", author: "Anne Frank", shelf: "currently-reading" })]);
  assert.equal(knownWork({ title: "Das Tagebuch der Anne Frank", author: "Anne Frank" }, read), true);
});

test("newer books count more (3 years = half as much, never below a fifth)", () => {
  const row = (day) => ({ book: makeBook({ dateRead: day }) });
  assert.equal(rowWeight(row("2026-11-25"), "2026-11-25"), 1);
  assert.ok(Math.abs(rowWeight(row("2023-11-25"), "2026-11-25") - 0.5) < 0.01);
  assert.equal(rowWeight(row("2000-01-01"), "2026-11-25"), 0.2);
  assert.equal(rowWeight(row("2020-01-01"), ""), 1);
  // Taste has turned: liked humour earlier, not any more → the weighted model follows the new one
  const rnd = random(3);
  const rows = [];
  for (let i = 0; i < 120; i++) {
    const axes = Array.from({ length: 7 }, () => 1 + Math.round(rnd() * 4));
    const recent = i >= 80;
    const y = (recent ? -1 : 1) * (axes[5] - 3) / 2;
    const day = recent ? `2026-0${1 + (i % 9)}-10` : `20${10 + Math.floor(i / 10)}-05-10`;
    rows.push({ book: makeBook({ id: String(i), dateRead: day }), x: featureVector({ known: true, axes, tags: [] }, { pages: 300, year: 2000 }), y });
  }
  const humor = FEATURES.findIndex(([k]) => k === "axis:humor");
  assert.ok(fitTaste(rows).weights[humor] > 0);                       // unweighted: old books prevail
  assert.ok(fitTaste(rows, { today: "2026-11-25" }).weights[humor] < 0);   // weighted: today's taste
});

test("taste over the years: axes per year, tags, sections", () => {
  const books = [];
  const dna = {};
  for (let i = 0; i < 60; i++) {
    const year = 2021 + Math.floor(i / 12);   // 2021 to 2025, 12 books each
    books.push(makeBook({ id: String(i), title: `B${i}`, author: `A${i}`, shelf: "read", rating: 1 + (i % 5), dateRead: `${year}-06-0${1 + (i % 9)}` }));
    dna[String(i)] = { known: true, axes: [year - 2020, 3, 3, 3, 3, 3, 3], tags: year >= 2025 ? ["feministisch"] : ["fantasy"] };
  }
  const axes = axesByYear(books, dna);
  assert.deepEqual(axes.years, [2021, 2022, 2023, 2024, 2025]);
  assert.deepEqual(axes.series.find((s) => s.axis === "weight").values, [1, 2, 3, 4, 5]);
  const shift = tagShift(books, dna, "2026-01-10");
  assert.equal(shift.more[0].tag, "feministisch");
  assert.equal(shift.less[0].tag, "fantasy");
  const norms = readerNorms(books);
  const periods = likedByPeriod(trainingRows(books, dna, norms));
  assert.ok(periods.every((p) => p.count >= 20 || periods.length === 1));
});

test("suggestions: saved list at the top, \"better not read any more\" before the grey part", () => {
  const html = read("index.html");
  const saved_entry = html.indexOf('id="recs-stack-card"');
  const lanes = html.indexOf('id="recs-lanes"');
  const nicht = html.indexOf('id="recs-notmore-card"');
  const grau = html.indexOf("recs-grey");
  const fits = html.indexOf('id="recs-check-card"');
  assert.ok(saved_entry > 0 && saved_entry < lanes && lanes < nicht && nicht < grau && grau < fits);
  assert.match(html, /id="book-search-recent"/);
  assert.match(html, /id="book-search-mine"/);
});

test("new tags are in the list", () => {
  for (const tag of ["dystopie", "mythen", "krimi", "schwere-themen", "satire"]) assert.ok(TAGS.includes(tag), tag);
});

test("features: language, popularity, series; old DNA with seven axes counts (language = middle)", () => {
  const old = { known: true, axes: [3, 3, 3, 3, 3, 3, 3], tags: ["emotional"] };
  assert.ok(usable(old));
  const x = featureVector(old, { title: "Rubinrot (Edelstein-Trilogie, #1)", hc: { readers: 100000 } });
  assert.equal(x.length, FEATURES.length);
  assert.equal(x[index("axis:language")], 0);
  assert.equal(x[index("series")], 1);
  assert.equal(x[index("popular")], 1);
  assert.equal(x[index("tag:emotional")], 1);
  useNewTags(false);
  assert.equal(featureVector(old, {})[index("tag:emotional")], 0);   // without the new tags in the model
  useNewTags(true);
  assert.equal(featureVector({ known: true, axes: [3, 3, 3, 3, 3, 3, 3, 5], tags: [] }, {})[index("axis:language")], 1);
});

test("what you are reading is no longer suggested (also in another language)", async () => {
  const { knownWork, readByAuthor } = await import("../../public/js/stats/recommend.js");
  const reading = makeBook({ id: "r", title: "A Little Life", author: "Hanya Yanagihara", shelf: "currently-reading", year: 2015 });
  const byAuthor = readByAuthor([reading]);
  assert.ok(knownWork({ title: "Ein wenig Leben", author: "Hanya Yanagihara", year: 2015 }, byAuthor));
  assert.ok(knownWork({ title: "A Little Life", author: "Hanya Yanagihara" }, byAuthor));
});

test("a review that sounds more excited than the stars raises the enjoyment score", () => {
  const norms = { avg: 4, sd: 1, pace: null, tones: { a: 2, b: -1 } };
  const plain = enjoyment(readBook("A", "X", 4, { id: "c" }), norms).value;
  const better = enjoyment(readBook("A", "X", 4, { id: "a" }), norms);
  const worse = enjoyment(readBook("B", "X", 4, { id: "b" }), norms);
  assert.ok(better.value > plain);
  assert.ok(worse.value < plain);
  assert.ok(better.signals.some(([text]) => text.includes("begeisterter")));
});

test("\"Will ich lesen\" in groups by reason: list order kept, ungrouped books in the last group", () => {
  const books = ["a", "b", "c", "d"].map((key) => ({ key }));
  const groups = [{ id: "friends", name: "Freund:innen lieben", keys: ["c", "a"] }, { id: "rest", name: "Weitere", keys: ["b"] }];
  assert.deepEqual(groupsOf(books, groups).map((g) => [g.name, g.books.map((b) => b.key)]),
    [["Freund:innen lieben", ["a", "c"]], ["Weitere", ["b", "d"]]]);
  assert.deepEqual(groupsOf(books, []).map((g) => g.books.length), [4], "computed before: one group");
  assert.deepEqual(groupsOf([], []), []);
});

test("Wie wird das berechnet?: your numbers from the engine's last run", () => {
  assert.equal(formulaNumbers(null), null);
  const n = formulaNumbers({
    candidates: 812,
    estimate: { deviation: -0.18, mean: 3.81, online_books: 97 },
    lanes: [{ name: "Reihe weiterlesen", factor: 3.04 }, { name: "Neu erschienen", factor: null }],
  });
  assert.equal(n.estimate, "Deine Abweichung von der Online-Bewertung: −0,18 ★ (aus 97 Büchern). Dein Ø: 3,81 ★.");
  assert.equal(n.candidates, "Kandidaten im letzten Rechenlauf: 812");
  assert.equal(n.weights, "");
  const weighed = formulaNumbers({ lanes: [], weights: { five: 2, saved: 0.5, fame: 0.6, order: "lane" } });
  assert.equal(weighed.weights,
    "Gewichte aus deiner Zeitreise: 5 ★ zählt 2,0× so viel wie 4 ★, gemerkte Bücher zählen 0,5× als Lieblinge, bei Klassikern zählt die Bekanntheit 60 %.");
  assert.equal(weighed.order, "Reihenfolge in den Wegen: nach der Regel des Wegs; die Sterne-Schätzung steht nur als Info dabei.");
  assert.match(formulaNumbers({ lanes: [], weights: { five: 1, saved: 0, fame: 0.6, order: "tie" } }).order, /nur bei fast gleichen Büchern/);
  assert.equal(n.order, "");
  assert.deepEqual(n.lanes, ["Reihe weiterlesen: 3,0× so viele Treffer wie Zufall", "Neu erschienen: noch nicht gemessen"]);
  const mixed = formulaNumbers({ lanes: [
    { name: "Freund:innen lieben", factor: 6.1, measured: { own: 9.3, own_low: 4.1, own_high: 21, group: 3.2, weight: 0.6 } },
    { name: "Klassiker für dich", factor: 7.2, measured: { group: 7.2, weight: 0 } },
    { name: "Reihe weiterlesen", factor: 9.8, measured: { own: 9.8, own_low: 5.1, own_high: 18.6, group: 7.8, weight: 1 } },
  ] });
  assert.deepEqual(mixed.lanes, [
    "Freund:innen lieben: 6,1× so viele Treffer wie Zufall (deine Messung 9,3×, 90 %: 4,1–21,0×; andere Profile 3,2×; deine Messung zählt 60 %)",
    "Klassiker für dich: 7,2× so viele Treffer wie Zufall (Wert der anderen Profile, noch nicht selbst gemessen)",
    "Reihe weiterlesen: 9,8× so viele Treffer wie Zufall (deine Messung, 90 %: 5,1–18,6×; andere Profile zum Vergleich 7,8×)",
  ]);
  assert.equal(formulaNumbers({ lanes: [], estimate: { deviation: 0, mean: 3.8, online_books: 0 } }, ".").estimate,
    "Dein Ø: 3.80 ★ (noch keine Bücher mit Online-Bewertung).");
});
