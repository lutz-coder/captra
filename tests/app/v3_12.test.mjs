// Tests: highlights, genre rows, Insgesamt axes, Verlauf filter,
// ticking off rereads, mini bars, pull to refresh.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { makeBook } from "../../public/js/data/books.js";
import { highlights } from "../../public/js/stats/highlights.js";
import { GENRES } from "../../public/js/stats/recommend.js";

const PUBLIC = fileURLToPath(new URL("../../public", import.meta.url));
const html = readFileSync(join(PUBLIC, "index.html"), "utf8");
const read = (name) => readFileSync(join(PUBLIC, name), "utf8");

test("3.12: neue Stellen gibt es in index.html", () => {
  for (const id of ["reread-done-note", "tl-range", "tl-hero", "tl-highlights", "ov-highlights", "ov-highlights-list",
    "recs-genres"]) {
    assert.ok(html.includes(`id="${id}"`), `fehlt: ${id}`);
  }
});

test("3.12: neue Dateien stehen im Service Worker", () => {
  const sw = read("sw.js");
  for (const f of ["js/stats/highlights.js", "js/ui/highlights.js", "js/ui/pull_refresh.js"]) assert.ok(sw.includes(`"${f}"`), f);
  assert.match(sw, /VERSION = "(3\.(1[2-9]|[2-9]\d)|[4-9]\.\d+)(\.\d+)?"/);
});

// pagesRange is in charts/lines.js (needs the browser): cut the function out and run it here
function pagesRangeFn() {
  const src = read("js/ui/charts/lines.js");
  const start = src.indexOf("export function pagesRange");
  const body = src.slice(start, src.indexOf("\n}\n", start) + 2).replace("export ", "");
  return new Function("PAGES_ABOVE", `${body}; return pagesRange;`)(0.1);
}

test("3.12: Seiten-Linie liegt am Anfang UND am Ende genau 10 % über der Bücher-Linie", () => {
  const pagesRange = pagesRangeFn();
  const cases = [[0, 0.86, 0, 102568], [0.15, 0.86, 3000, 102568], [0.02, 0.5, 120, 9000]];
  for (const [bFirst, bLast, pFirst, pLast] of cases) {
    const { min, max } = pagesRange(bFirst, bLast, pFirst, pLast);
    const height = (pages) => (pages - min) / (max - min);
    assert.ok(Math.abs(height(pFirst) - (bFirst + 0.1)) < 1e-9, "Anfang");
    assert.ok(Math.abs(height(pLast) - (bLast + 0.1)) < 1e-9, "Ende");
  }
});

test("3.12: Highlights: dieser Monat, stärkster Monat, Seiten pro Buch", () => {
  const books = [];
  let n = 0;
  for (const [month, count, pages] of [["2026-01", 3, 300], ["2026-02", 5, 300], ["2026-03", 4, 300], ["2026-04", 4, 300],
    ["2026-05", 4, 600], ["2026-06", 4, 600], ["2026-07", 4, 600], ["2026-08", 6, 600]]) {
    for (let i = 0; i < count; i++) books.push(makeBook({ id: String(n++), shelf: "read", dateRead: `${month}-10`, pages }));
  }
  const list = highlights(books, "2026-08-31");
  const by = Object.fromEntries(list.map((h) => [h.title, h]));
  assert.equal(by["Dieser Monat"].value, 6);
  assert.match(by["Dieser Monat"].text, /mehr gelesen/);
  assert.equal(by["Stärkster Monat"].value, 6);
  assert.match(by["Seiten pro Buch"].text, /dicker/);
  assert.deepEqual(highlights(books.slice(0, 2), "2026-08-31"), [], "zu wenig Bücher: keine Highlights");
});

test("3.12: Wiedergelesen abhaken und Verlauf-Filter sind gespeicherte Einstellungen", () => {
  const state = read("js/ui/state.js");
  // timeline_only existed only briefly and is gone again
  for (const key of ["reread_done: {}", "rec_genres: []"]) assert.ok(state.includes(key), key);
});
