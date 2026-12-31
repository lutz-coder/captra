// Hardcover data: library, moods, popularity, search.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { READ, READING, TO_READ, makeBook, withoutEdition } from "../../public/js/data/books.js";
import { moodKey } from "../../public/js/stats/community.js";
import { matchLibrary } from "../../public/js/stats/hardcover_library.js";
import { candidateKey } from "../../public/js/stats/recommend.js";
import { genreMoodStats, moodsOf, pageHistogram, seriesProgress, strictVsOthers } from "../../public/js/stats/shelf_stats.js";
import { FEATURES, featureVector, inSeries, popularity, usable } from "../../public/js/stats/dna.js";

const dna = (weight = 3, tags = []) => ({ known: true, axes: [weight, 3, 3, 3, 3, 3, 3, 3], tags });

const index = (key) => FEATURES.findIndex(([k]) => k === key);

test("Hardcover library: matching by ISBN, edition title and original title", () => {
  const books = [
    makeBook({ id: "1", title: "Ein wenig Leben", author: "Hanya Yanagihara", isbn: "9783446254718" }),
    makeBook({ id: "2", title: "Die drei Musketiere", author: "Alexandre Dumas" }),
    makeBook({ id: "3", title: "Mittagsstunde", author: "Dörte Hansen" }),
    makeBook({ id: "4", title: "Unbekannt", author: "Niemand" }),
  ];
  const library = [
    { id: 10, title: "A Little Life", edition: "Ein wenig Leben", isbn: "9783446254718", author: "Hanya Yanagihara" },
    { id: 11, title: "The Three Musketeers", edition: "", isbn: "", author: "Alexandre Dumas" },
    { id: 12, title: "Mittagsstunde", edition: "Mittagsstunde", isbn: "", author: "Dörte Hansen" },
  ];
  const result = matchLibrary(books, library, (b) => (b.id === "2" ? "The Three Musketeers" : ""));
  assert.equal(result[candidateKey("Ein wenig Leben", "Hanya Yanagihara")].id, 10);
  assert.equal(result[candidateKey("Die drei Musketiere", "Alexandre Dumas")].id, 11);
  assert.equal(result[candidateKey("Mittagsstunde", "Dörte Hansen")].id, 12);
  assert.equal(Object.keys(result).length, 3);
});

test("Hardcover moods: other spellings", () => {
  assert.equal(moodKey("Light-hearted"), "lighthearted");
  assert.equal(moodKey("thought-provoking"), "reflective");
});

test("popularity from Hardcover reader counts: unknown = middle", () => {
  assert.ok(popularity({ hc: { readers: 50000 } }) > 0.9);
  assert.ok(popularity({ hc: { readers: 30 } }) < -0.9);
  assert.equal(popularity({}), 0);
});
