// Tests: nearly equal titles by the same author are one work ("Der zerbrochene Krug" was
// suggested although "Der zerbrochne Krug" was read).
import assert from "node:assert/strict";
import { test } from "node:test";

import { editDistance, linkSimilarTitles, similarTitles, WorkGroups } from "../../server/work_groups.js";
import { workOf } from "../../engine/python_input.mjs";
import { candidateKey } from "../../public/js/stats/recommend.js";

test("fast gleiche Titel: ein, zwei Buchstaben Unterschied", () => {
  assert.equal(editDistance("zerbrochne", "zerbrochene"), 1);
  assert.ok(similarTitles("Der zerbrochne Krug", "Der zerbrochene Krug"));
});

test("verschiedene Bücher bleiben verschieden", () => {
  assert.equal(similarTitles("Die Verwandlung", "Die Verwandlung"), false, "gleich ist nicht „fast gleich“");
  assert.equal(similarTitles("Harry Potter 1", "Harry Potter 2"), false);
  assert.equal(similarTitles("Das Sams Teil I", "Das Sams Teil II"), false);
  assert.equal(similarTitles("Momo", "Mama"), false, "zu kurz");
  assert.equal(similarTitles("Der Prozess", "Der Process"), true);
  assert.equal(similarTitles("Die Wand", "Die Hand"), false, "zu kurz");
  assert.equal(similarTitles("Der Fänger im Roggen", "Der Fänger im Regen"), false, "kurzes Wort weicht um 2 ab");
  assert.equal(similarTitles("Die Brüder Karamasow", "Die Brüder Karamasow Band"), false, "andere Wortzahl");
});

test("Werk-Gruppe verbindet Kleists Krug, aber nicht über Autor:innen hinweg", () => {
  const g = new WorkGroups();
  const books = [
    { key: candidateKey("Der zerbrochne Krug", "Heinrich von Kleist"), title: "Der zerbrochne Krug", author: "Heinrich von Kleist" },
    { key: candidateKey("Der zerbrochene Krug", "Heinrich von Kleist"), title: "Der zerbrochene Krug", author: "Heinrich von Kleist" },
    { key: candidateKey("Der zerbrochene Krug", "Jemand Anders"), title: "Der zerbrochene Krug", author: "Jemand Anders" },
  ];
  assert.equal(linkSimilarTitles(g, books), 1);
  assert.equal(g.of(books[0].key), g.of(books[1].key));
  assert.notEqual(g.of(books[0].key), g.of(books[2].key));
  assert.equal(workOf(books[0], {}, g), workOf(books[1], {}, g), "Python bekommt dasselbe Werk");
});
