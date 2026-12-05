// Tests (app): language axis, popularity, series, new moods, old DNA with seven axes.
import assert from "node:assert/strict";
import { test } from "node:test";

import { makeBook } from "../../public/js/data/books.js";
import { FEATURES, featureVector, inSeries, popularity, setReadersLookup, usable, useNewTags } from "../../public/js/stats/dna.js";

const index = (key) => FEATURES.findIndex(([k]) => k === key);

test("Reihe aus dem Goodreads-Titel", () => {
  assert.equal(inSeries({ title: "Rubinrot (Edelstein-Trilogie, #1)" }), 1);
  assert.equal(inSeries({ title: "Magie (Die Gilde der Schwarzen Magier, #0.5)" }), 1);
  assert.equal(inSeries({ title: "Circe (Roman)" }), 0);
  assert.equal(inSeries({ title: "Kairos" }), 0);
});

test("Bekanntheit aus Hardcover-Leserzahlen: Pool-Bücher direkt, eigene über die Nachschlage-Funktion", () => {
  assert.ok(popularity({ hc: { readers: 50000 } }) > 0.9);
  assert.ok(popularity({ hc: { readers: 30 } }) < -0.9);
  assert.equal(popularity({}), 0);
  setReadersLookup((b) => (b.title === "Bekannt" ? 20000 : null));
  assert.ok(popularity({ title: "Bekannt" }) > 0.5);
  assert.equal(popularity({ title: "Unbekannt" }), 0);
  setReadersLookup(null);
});

test("Merkmale: Sprache, Bekanntheit, Reihe; alte DNA mit sieben Achsen zählt (Sprache = Mitte)", () => {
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

test("3.8.1: was du gerade liest, wird nicht mehr vorgeschlagen (auch in anderer Sprache)", async () => {
  const { knownWork, readByAuthor } = await import("../../public/js/stats/recommend.js");
  const reading = makeBook({ id: "r", title: "A Little Life", author: "Hanya Yanagihara", shelf: "currently-reading", year: 2015 });
  const byAuthor = readByAuthor([reading]);
  assert.ok(knownWork({ title: "Ein wenig Leben", author: "Hanya Yanagihara", year: 2015 }, byAuthor));
  assert.ok(knownWork({ title: "A Little Life", author: "Hanya Yanagihara" }, byAuthor));
});

test("3.10: erwartet wird um Mitternacht gesetzt: heute angefangen = 0 %, sonst Stand bis gestern Abend", async () => {
  const { compareProgress } = await import("../../public/js/stats/own_progress.js");
  const item = { started: true, pages: 400, book: { dateStarted: "2026-11-27" },
    expectedOn: (d) => (d < "2026-11-27" ? 0 : d === "2026-11-27" ? 0.03 : 0.1) };
  assert.equal(compareProgress(item, [], "2026-11-27").expected, 0);
  assert.equal(compareProgress(item, [], "2026-11-28").expected, 0.03);
  assert.equal(compareProgress(item, [], "2026-11-29").expected, 0.1);
});

test("3.8.4: Eintrag von heute wird mit der Erwartung von heute verglichen", async () => {
  const { compareProgress, compareText } = await import("../../public/js/stats/own_progress.js");
  const item = { started: true, pages: 400, book: { dateStarted: "2026-11-26" },
    expectedOn: (d) => (d < "2026-11-26" ? 0 : d === "2026-11-26" ? 0.015 : 0.045) };
  const c = compareProgress(item, [["2026-11-27", 1, "percent"]], "2026-11-27");
  assert.equal(Math.round(100 * c.expected), 2);
  assert.equal(c.diff, -1);
  assert.match(compareText(c), /wie erwartet/);
});
