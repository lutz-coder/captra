// Tests for the taste model and the suggestions
import assert from "node:assert/strict";
import { test } from "node:test";

import { makeBook } from "../../public/js/data/books.js";
import { FEATURES, featureVector } from "../../public/js/stats/dna.js";
import { candidateKey, coreTitle, knownWork, readByAuthor } from "../../public/js/stats/recommend.js";
import { backtest, enjoyment, fitTaste, predict, readerNorms, solve, spearman, tasteProfile, trainingRows } from "../../public/js/stats/taste.js";

// Zufall, aber jedes Mal gleich
function random(seed) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
}

test("Gleichungssystem und Rangkorrelation", () => {
  assert.deepEqual(solve([[2, 1], [1, 3]], [3, 5]).map((v) => Math.round(v * 1000) / 1000), [0.8, 1.4]);
  assert.equal(spearman([1, 2, 3, 4], [10, 20, 30, 40]), 1);
  assert.equal(spearman([1, 2, 3, 4], [4, 3, 2, 1]), -1);
});

test("Freude-Wert: Sterne im Vergleich zum eigenen Schnitt, dazu Tempo, Pause, Wiederlesen, Abbruch", () => {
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

test("Geschmacksmodell findet die Vorlieben wieder und schlägt im Rückblick den Zufall", () => {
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

test("Schon gelesen erkennen, auch in anderer Ausgabe oder Sprache", () => {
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
  assert.equal(knownWork({ title: "Kairos", author: "Jenny Erpenbeck", year: 2021 }, read), false);   // Wunschliste: darf vorgeschlagen werden
});

// ============================================================
// Taste that changes over time
// ============================================================

import { rowWeight } from "../../public/js/stats/taste.js";
import { axesByYear, likedByPeriod, tagShift } from "../../public/js/stats/taste_change.js";

test("Neuere Bücher zählen mehr (3 Jahre = halb so viel, nie unter ein Fünftel)", () => {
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

test("Geschmack über die Jahre: Achsen pro Jahr, Schlagwörter, Abschnitte", () => {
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
