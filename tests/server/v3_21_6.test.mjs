// Tests: titles from the brief connect languages, author also for books from the app.
import assert from "node:assert/strict";
import { test } from "node:test";

import { workGroups } from "../../server/work_groups.js";
import { fillMissingAuthors } from "../../engine/compute.mjs";
import { candidateKey } from "../../public/js/stats/recommend.js";

test("the English title from the brief links \"Der Fall Collini\" with \"The Collini Case\"", () => {
  const de = candidateKey("Der Fall Collini", "Ferdinand von Schirach");
  const en = candidateKey("The Collini Case", "Ferdinand von Schirach");
  const g = workGroups({ [de]: { work: "w-collini", known: true, original: "Der Fall Collini", en: "The Collini Case", de: "Der Fall Collini" } }, []);
  assert.equal(g.of(de), g.of(en));
});

test("an unknown brief links nothing", () => {
  const de = candidateKey("Der Fall Collini", "Ferdinand von Schirach");
  const en = candidateKey("The Collini Case", "Ferdinand von Schirach");
  const g = workGroups({ [de]: { work: "w", known: false, en: "The Collini Case" } }, []);
  assert.notEqual(g.of(de), g.of(en));
});

test("missing author also for entries from the app", () => {
  const appBook = { title: "Die schönste Version" };
  const n = fillMissingAuthors([appBook], [appBook, { title: "Die schönste Version", author: "Ruth-Maria Thomas" }]);
  assert.equal(n, 1);
  assert.equal(appBook.author, "Ruth-Maria Thomas");
});
