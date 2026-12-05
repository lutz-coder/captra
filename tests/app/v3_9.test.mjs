// Tests (app): series, hit record, stars as percent, reviews in the enjoyment value.
import assert from "node:assert/strict";
import { test } from "node:test";

import { makeBook } from "../../public/js/data/books.js";
import { sameSeries, seriesGate, seriesOf } from "../../public/js/stats/series.js";
import { enjoyment } from "../../public/js/stats/taste.js";

const read = (title, author, rating, extra = {}) => makeBook({ id: title, title, author, rating, shelf: "read", dateRead: "2026-11-01", ...extra });

test("Reihe: Band-Nummer aus Goodreads-Titel, Buch-DNA oder 'Band 2'", () => {
  assert.deepEqual(seriesOf({ title: "Die Novizin (Die Gilde der Schwarzen Magier, #2)" }), { name: "Die Gilde der Schwarzen Magier", n: 2 });
  assert.deepEqual(seriesOf({ title: "Der König von Narnia (Die Chroniken von Narnia #2)" }), { name: "Die Chroniken von Narnia", n: 2 });
  assert.deepEqual(seriesOf({ title: "Sterne und Schwerter" }, { series: { name: "Das Reich der sieben Höfe", n: 3 } }), { name: "Das Reich der sieben Höfe", n: 3 });
  assert.equal(seriesOf({ title: "Die Zwerge Band 2" }).n, 2);
  assert.equal(seriesOf({ title: "Circe" }), null);
  assert.ok(sameSeries({ name: "Das Reich der sieben Höfe" }, { name: "Reich der Sieben Höfe" }));
  assert.ok(!sameSeries({ name: "Throne of Glass" }, { name: "Das Reich der sieben Höfe" }));
});

test("Reihe: späterer Band nur, wenn dir der Band davor gefallen hat", () => {
  const books = [
    read("Dornen und Rosen (Das Reich der sieben Höfe, #1)", "Sarah J. Maas", 3),
    read("Flammen und Finsternis (Das Reich der sieben Höfe, #2)", "Sarah J. Maas", 4),
    read("Die Insel der besonderen Kinder (Miss Peregrine, #1)", "Ransom Riggs", 3),
  ];
  const dna = (name, n) => ({ series: { name, n } });
  // Volume 3: volume 2 read with 4 stars → yes, with a hint at the volume before
  const ok = seriesGate({ title: "Sterne und Schwerter", author: "Sarah J. Maas" }, dna("Das Reich der sieben Höfe", 3), books);
  assert.equal(ok.ok, true);
  assert.equal(ok.previous.title, "Flammen und Finsternis (Das Reich der sieben Höfe, #2)");
  // Band 4: Band 3 fehlt → nein
  assert.equal(seriesGate({ title: "Silbernes Feuer", author: "Sarah J. Maas" }, dna("Das Reich der sieben Höfe", 4), books).ok, false);
  // Volume 2, volume 1 with 3 stars → yes, but without a boost (liked false)
  const three = seriesGate({ title: "Die Stadt der besonderen Kinder (Miss Peregrine, #2)", author: "Ransom Riggs" }, null, books);
  assert.equal(three.ok, true);
  assert.equal(three.liked, false);
  // Volume 2 of a series you do not know → no ("Biss zur Mittagsstunde")
  assert.equal(seriesGate({ title: "Biss zur Mittagsstunde (Twilight, #2)", author: "Stephenie Meyer" }, null, books).ok, false);
  // Volume 1 and single books → always
  assert.equal(seriesGate({ title: "Biss zum Morgengrauen (Twilight, #1)", author: "Stephenie Meyer" }, null, books).ok, true);
});

test("Rezension, die begeisterter klingt als die Sterne, hebt den Freude-Wert", () => {
  const norms = { avg: 4, sd: 1, pace: null, tones: { a: 2, b: -1 } };
  const plain = enjoyment(read("A", "X", 4, { id: "c" }), norms).value;
  const better = enjoyment(read("A", "X", 4, { id: "a" }), norms);
  const worse = enjoyment(read("B", "X", 4, { id: "b" }), norms);
  assert.ok(better.value > plain);
  assert.ok(worse.value < plain);
  assert.ok(better.signals.some(([text]) => text.includes("begeisterter")));
});

test("3.9.1: älterer Eintrag wird mit der Erwartung von jetzt verglichen", async () => {
  const { compareProgress, compareText } = await import("../../public/js/stats/own_progress.js");
  const book = makeBook({ id: "p", title: "Die Partie seines Lebens", author: "Walter Tevis", pages: 251, shelf: "currently-reading", dateStarted: "2026-11-27" });
  const item = { book, pages: 251, started: true, expectedOn: (day) => ({ "2026-11-26": 0.2, "2026-11-27": 0.45, "2026-11-28": 0.65 })[day] || 0 };
  // 66 % on 27.11., today 65 % expected: at most "as expected", no longer "46 % ahead"
  const ahead = compareProgress(item, [["2026-11-27", 66, "percent"]], "2026-11-29");
  assert.equal(ahead.diff, 1);
  assert.match(compareText(ahead), /66 % \(27\.11\.\), wie erwartet/);
  // 30 % on 27.11., today 65 % expected: no statement, maybe read on
  const old = compareProgress(item, [["2026-11-27", 30, "percent"]], "2026-11-29");
  assert.equal(old.diff, null);
  assert.match(compareText(old), /seitdem nichts eingetragen/);
  // 90 % on 28.11.: at least 25 % ahead
  assert.match(compareText(compareProgress(item, [["2026-11-28", 90, "percent"]], "2026-11-29")), /mindestens 25 % vor der Prognose/);
});

test("3.10: Bücher pro Tag aufgeschlüsselt, die Beiträge ergeben genau die Rate", async () => {
  const { dailyCounts, rateAt, rateBreakdown } = await import("../../public/js/stats/forecast.js");
  const { dayNumber } = await import("../../public/js/data/dates.js");
  const books = [];
  for (let i = 1; i <= 28; i++) books.push(makeBook({ id: `b${i}`, title: `B${i}`, author: "X", shelf: "read", dateRead: `2026-${String(1 + (i % 11)).padStart(2, "0")}-${String(1 + i).padStart(2, "0")}` }));
  const today = "2026-11-29";
  const series = dailyCounts(books, today);
  const rows = rateBreakdown(series, dayNumber(today), 30);
  const sum = rows.reduce((a, r) => a + r.contribution, 0);
  assert.ok(Math.abs(sum - rateAt(series, dayNumber(today), 30)) < 1e-9);
  assert.ok(Math.abs(rows.reduce((a, r) => a + r.share, 0) - 1) < 1e-9);
  assert.equal(rows[0].label, "letzte 7 Tage");
});

test("3.10: Einstellungen eines Widget-Buchs wandern zum Export-Buch", async () => {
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

