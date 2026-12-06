// Tests: book titles in the language of the interface (public/js/ui/titles.js)
import assert from "node:assert/strict";
import { test } from "node:test";
import { shownTitle, translated } from "../../public/js/ui/titles.js";

const wing = { title: "Fourth Wing (The Empyrean, #1)", author: "Rebecca Yarros", titles: { de: "Flammengeküsst", en: "Fourth Wing" } };

test("the title follows the language, without series addition", () => {
  assert.equal(shownTitle(wing, "de"), "Flammengeküsst");
  assert.equal(shownTitle(wing, "en"), "Fourth Wing");
  assert.equal(translated(wing, "de"), true);
  assert.equal(translated(wing, "en"), false);   // the same as the book's own title: same cover
});

test("unknown other title: the book keeps its own", () => {
  const momo = { title: "Momo", author: "Michael Ende" };
  assert.equal(shownTitle(momo, "en"), "Momo");
  assert.equal(shownTitle({ ...wing, titles: { en: "Fourth Wing" } }, "de"), "Fourth Wing");
  assert.equal(shownTitle("Die Mitternachtsbibliothek (German Edition)"), "Die Mitternachtsbibliothek");
});
