// Tests: publication period as a curve, online rating weighted by count, pace compared with
// equally heavy books, "das wählst du oft", genre row "Fiktion".
import assert from "node:assert/strict";
import { test } from "node:test";

import { makeBook } from "../../public/js/data/books.js";
import { ERAS, FEATURES, choiceValue, eraWeights, setChoiceProfile } from "../../public/js/stats/dna.js";
import { GENRES } from "../../public/js/stats/recommend.js";
import { enjoyment, paceModel, readerNorms } from "../../public/js/stats/taste.js";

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
