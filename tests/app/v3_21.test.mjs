// Tests: "Schon früher gelesen" (read without a date), "Eintrag löschen" and the split:
// Python computes the suggestions, the app only displays.
import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, readFileSync } from "node:fs";

import { READ, TO_READ, makeBook } from "../../public/js/data/books.js";
import { appKey, applyAppBooks, forGoodreads, goodreadsCsv, setAppBook } from "../../public/js/stats/app_books.js";
import { readYears } from "../../public/js/stats/common.js";

const PUBLIC = new URL("../../public/", import.meta.url);
const read = (name) => readFileSync(new URL(name, PUBLIC), "utf8");
const book = (fields) => makeBook({ id: "1", title: "Die Verwandlung", author: "Franz Kafka", shelf: TO_READ, ...fields });

test("Schon früher gelesen: gelesen, aber ohne Datum (auch nicht heute)", () => {
  const found = { title: "Kairos", author: "Jenny Erpenbeck", pages: 416 };
  const own = setAppBook({}, found, { shelf: READ, undated: true }, "2026-12-03");
  const entry = own[appKey("Kairos", "Jenny Erpenbeck")];
  assert.equal(entry.undated, true);
  assert.equal(entry.dateRead, null);
  const out = applyAppBooks([book()], own);
  assert.equal(out[1].shelf, READ);
  assert.equal(out[1].dateRead, null);
  assert.equal(out[1].undated, true);
  assert.equal(out[1].rating, null, "Sterne sind freiwillig");
  assert.deepEqual(readYears(out), [], "zählt in keinem Jahr");
});

test("Schon früher gelesen: Sterne dazu bleibt ohne Datum, ein Datum macht es wieder normal", () => {
  let own = setAppBook({}, book(), { shelf: READ, undated: true }, "2026-12-03");
  own = setAppBook(own, book(), { rating: 4.25 }, "2026-12-03");
  let entry = own[appKey("Die Verwandlung", "Franz Kafka")];
  assert.equal(entry.undated, true);
  assert.equal(entry.dateRead, null);
  assert.equal(entry.rating, 4.25);
  own = setAppBook(own, book(), { dateRead: "2019-05-01" }, "2026-12-03");
  entry = own[appKey("Die Verwandlung", "Franz Kafka")];
  assert.equal(entry.undated, false);
  assert.equal(entry.dateRead, "2019-05-01");
});

test("Schon früher gelesen bei einem Buch aus dem Export: Datum aus Goodreads gilt nicht mehr", () => {
  const exp = [book({ shelf: READ, dateRead: "2024-01-01", rating: 3 })];
  const out = applyAppBooks(exp, setAppBook({}, exp[0], { shelf: READ, undated: true }, "2026-12-03"));
  assert.equal(out[0].dateRead, null);
  assert.equal(out[0].undated, true);
});

test("Goodreads-Datei: früher gelesen ohne Datum, kein Unterschied wenn Goodreads auch keins hat", () => {
  const exp = [book({ shelf: READ, dateRead: null, rating: 4 })];
  const own = setAppBook({}, exp[0], { shelf: READ, undated: true, rating: 4 }, "2026-12-03");
  assert.equal(forGoodreads(own, exp).length, 0);
  const rows = forGoodreads(own, []);
  assert.equal(rows.length, 1);
  const line = goodreadsCsv(rows).trim().split("\n")[1].split(",");
  assert.equal(line[5], "", "Date Read leer");
});

test("Buch-Fenster: „Schon früher“ und „Eintrag löschen“ für Bücher nur aus der App", () => {
  const popup = read("js/ui/book_popup.js");
  assert.match(popup, /data-bp-undated/);
  assert.match(popup, /Eintrag löschen/);
  assert.match(popup, /Wieder wie Goodreads/);
});

test("Vorschläge: die Seite rechnet nichts mehr selbst, jede benutzte Stelle gibt es in index.html", () => {
  const recs = read("js/ui/pages/recs.js");
  const html = read("index.html");
  for (const gone of ["rechenkern", "estimate.js", "stack_check", "fit_check", "hit_list", "choice.js"]) {
    assert.ok(!recs.includes(`/${gone}`) || recs.indexOf(`/${gone}`) < recs.indexOf("import "), `importiert noch ${gone}`);
    if (gone.endsWith(".js")) assert.ok(!existsSync(new URL(`js/stats/${gone}`, PUBLIC)), `${gone} liegt noch da`);
  }
  for (const [, id] of recs.matchAll(/el\("([\w-]+)"\)/g)) assert.ok(html.includes(`id="${id}"`), `fehlt in index.html: ${id}`);
  assert.match(recs, /button\("read"/);
});

test("Service Worker 3.21: keine gelöschten Dateien mehr in der Liste", () => {
  const sw = read("sw.js");
  assert.match(sw, /VERSION = "(3\.21|[4-9]\.\d+)(\.\d+)?"/);
  for (const f of ["rechenkern", "estimate", "stack_check", "fit_check", "hit_list", "choice"]) assert.ok(!sw.includes(`js/stats/${f}.js`), f);
  for (const [, f] of sw.matchAll(/"(js\/[^"]+\.js)"/g)) assert.ok(existsSync(new URL(f, PUBLIC)), `fehlt: ${f}`);
});
