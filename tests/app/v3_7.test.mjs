// Tests: fraction calculator, "Passt das zu dir?", explanation of similar features.
import assert from "node:assert/strict";
import { test } from "node:test";

import { makeBook } from "../../public/js/data/books.js";
import { TAGS } from "../../public/js/stats/dna.js";
import { checkFraction, fractionToPercent, prefill } from "../../public/js/stats/own_progress.js";
import { readerNorms, trainingRows } from "../../public/js/stats/taste.js";

test("Bruch-Rechner: 123 / 412 wird zu Prozent, Fehler bei unsinnigen Zahlen", () => {
  assert.equal(fractionToPercent(123, 412), 30);
  assert.equal(fractionToPercent(412, 412), 100);
  assert.equal(fractionToPercent(500, 412), null);
  assert.equal(fractionToPercent(3, 0), null);
  assert.equal(checkFraction(123, 412), "");
  assert.match(checkFraction(5, NaN), /Gesamtzahl/);
  assert.match(checkFraction(500, 412), /nicht größer/);
});

test("Lesestand vorausfüllen: letzter Eintrag im gewählten Modus", () => {
  const entry = ["2026-11-20", 50, "percent"];
  assert.equal(prefill(entry, "percent", 400, 0), "50");
  assert.equal(prefill(entry, "page", 400, 0), "200");
  assert.equal(prefill(entry, "fraction", 400, 600), "300");
  assert.equal(prefill(entry, "page", 0, 0), "");   // without a page count it does not work
  assert.equal(prefill(["2026-11-20", 100, "page"], "page", 400, 0), "100");
  assert.equal(prefill(null, "percent", 400, 0), "");
});

test("Neue Schlagwörter sind in der Liste", () => {
  for (const tag of ["dystopie", "mythen", "krimi", "schwere-themen", "satire"]) assert.ok(TAGS.includes(tag), tag);
});

