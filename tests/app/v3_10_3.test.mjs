// Always the year of first publication, never one of a newer edition
import { test } from "node:test";
import assert from "node:assert/strict";
import { firstYear, setSeriesLookup, withFirstYear } from "../../public/js/stats/series.js";
import { parseSeries } from "../../server/series_check.js";

test("AI answer: reading the first edition year, nonsense becomes 0", () => {
  const answer = parseSeries('[{"n": 1, "o": "A Little Life", "j": 2015, "r": "", "b": 0}, {"n": 2, "o": "x", "j": 3020, "r": "", "b": 0}, {"n": 3, "o": "y", "j": "?", "r": "", "b": 0}]', 3, 2026);
  assert.equal(answer[1].year, 2015);
  assert.equal(answer[2].year, 0);
  assert.equal(answer[3].year, 0);
});

test("first publication: the AI's year counts, otherwise Goodreads/pool", () => {
  setSeriesLookup((b) => ({ "Ein wenig Leben": { name: "", n: 0, original: "A Little Life", year: 2015 },
    "Stolz und Vorurteil": { name: "", n: 0, original: "Pride and Prejudice", year: 1813 },
    "Neu": { name: "", n: 0, original: "", year: 0 } })[b.title] || null);
  const edition = { id: "1", title: "Stolz und Vorurteil", author: "Jane Austen", year: 2014 };
  assert.equal(firstYear(edition), 1813);
  assert.deepEqual(withFirstYear(edition), { ...edition, year: 1813, editionYear: 2014 });
  // the AI counts before a too early year from Open Library ("New Moon" 2001 instead of 2006)
  setSeriesLookup((b) => ({ "Bis zum Mond": { name: "The Twilight Saga", n: 2, original: "New Moon", year: 2006 },
    "Ein wenig Leben": { name: "", n: 0, original: "A Little Life", year: 2015 },
    "Neu": { name: "", n: 0, original: "", year: 0 } })[b.title] || null);
  assert.equal(firstYear({ title: "Bis zum Mond", author: "Stephenie Meyer", year: 2001 }), 2006);
  // Goodreads already knows the right year: stays the same object
  const right = { id: "2", title: "Ein wenig Leben", author: "Hanya Yanagihara", year: 2015 };
  assert.equal(withFirstYear(right), right);
  // the AI does not know: the year from Goodreads stays, without a year it stays empty
  assert.equal(firstYear({ title: "Neu", author: "A B", year: 2020 }), 2020);
  assert.equal(firstYear({ title: "Neu", author: "A B", year: null }), null);
  // without a year on Goodreads: the AI's
  assert.equal(firstYear({ title: "Ein wenig Leben", author: "Hanya Yanagihara" }), 2015);
  setSeriesLookup(null);
});
