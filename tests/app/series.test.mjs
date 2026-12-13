// Series: volumes, order, what comes next.
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeBook, READ, READING, TO_READ, withoutEdition } from "../../public/js/data/books.js";
import { readByAuthor, sameWorkByDna, candidateKey } from "../../public/js/stats/recommend.js";
import { seriesGate, seriesOf, setSeriesLookup, sameSeries } from "../../public/js/stats/series.js";
import { cachedSeries, parseSeries } from "../../server/series_check.js";
import { readFileSync } from "node:fs";
import { blendAll, blendDna, communityShare, MAX_SHARE, moodKey } from "../../public/js/stats/community.js";
import { matchLibrary, warningList } from "../../public/js/stats/hardcover_library.js";
import { genreMoodStats, moodsOf, pageHistogram, popularityTaste, seriesProgress, strictVsOthers } from "../../public/js/stats/shelf_stats.js";
import { FEATURES, featureVector, inSeries, popularity, setReadersLookup, usable, useNewTags } from "../../public/js/stats/dna.js";
import { enjoyment } from "../../public/js/stats/taste.js";

const readBookIn2020 = (title, author, rating) => makeBook({ id: title, title, author, rating, shelf: "read", dateRead: "2020-01-01" });

const dna = (weight = 3, tags = []) => ({ known: true, axes: [weight, 3, 3, 3, 3, 3, 3, 3], tags });

const index = (key) => FEATURES.findIndex(([k]) => k === key);

const readBook = (title, author, rating, extra = {}) => makeBook({ id: title, title, author, rating, shelf: "read", dateRead: "2026-11-01", ...extra });

test("series from the AI: New Moon is volume 2, Twilight with 2 stars → stays out; from 3 stars yes", () => {
  setSeriesLookup((b) => (b.title === "Biss zur Mittagsstunde" ? { name: "The Twilight Saga", n: 2 } : null));
  const candidate = { title: "Biss zur Mittagsstunde", author: "Stephenie Meyer" };
  assert.deepEqual(seriesOf(candidate), { name: "The Twilight Saga", n: 2 });
  assert.equal(seriesGate(candidate, null, [readBookIn2020("Twilight (The Twilight Saga, #1)", "Stephenie Meyer", 2)]).ok, false);
  const ok = seriesGate(candidate, null, [readBookIn2020("Twilight (The Twilight Saga, #1)", "Stephenie Meyer", 3)]);
  assert.equal(ok.ok, true);
  assert.equal(ok.liked, false);
  assert.equal(seriesGate(candidate, null, [readBookIn2020("Twilight (The Twilight Saga, #1)", "Stephenie Meyer", 4)]).liked, true);
  setSeriesLookup(null);
});

test("reading and remembering the AI's series answer", async () => {
  assert.deepEqual(parseSeries('```json\n[{"n": 1, "r": "The Twilight Saga", "b": 2}, {"n": 2, "r": "", "b": 0}, {"n": 9, "r": "x", "b": 1}]\n```', 2),
    { 1: { name: "The Twilight Saga", n: 2, original: "", year: 0, born: 0 }, 2: { name: "", n: 0, original: "", year: 0, born: 0 } });
  const rows = new Map();
  const db = {
    prepare: (sql) => ({
      bind: (...args) => ({
        all: async () => ({ results: [...rows.values()].filter((r) => args.includes(r.key)) }),
        sql, args,
      }),
    }),
    batch: async (list) => { for (const s of list) rows.set(s.args[0], { key: s.args[0], series: s.args[1], n: s.args[2], original: s.args[3], year: s.args[4], born: s.args[5] }); },
  };
  const env = { DB: db, GROQ_API_KEY: "test" };
  const chatFn = async () => ({ text: '[{"n": 1, "t": "Biss zur Mittagsstunde", "o": "New Moon", "j": 2006, "g": 1973, "r": "The Twilight Saga", "b": 2}, {"n": 2, "t": "Circe", "o": "Circe", "j": 2018, "g": 1978, "r": "", "b": 0}]' });   // with "t" and "g"
  const books = [{ key: "biss|meyer", title: "Biss zur Mittagsstunde", author: "Stephenie Meyer" }, { key: "circe|miller", title: "Circe", author: "Madeline Miller" }];
  const first = await cachedSeries(env, books, { chatFn });
  assert.deepEqual(first.series["biss|meyer"], { name: "The Twilight Saga", n: 2, original: "New Moon", year: 2006, born: 1973 });
  assert.equal(first.series["circe|miller"].n, 0);
  const again = await cachedSeries(env, books, { chatFn: async () => { throw new Error("nicht nochmal fragen"); } });
  assert.equal(again.series["biss|meyer"].n, 2);
});

test("series: how far you are, what comes next, paused after half a year", () => {
  const books = [
    makeBook({ id: "1", title: "Eragon (Eragon, #1)", author: "Christopher Paolini", shelf: READ, dateRead: "2026-10-01" }),
    makeBook({ id: "2", title: "Der Auftrag des Ältesten (Eragon, #2)", author: "Christopher Paolini", shelf: TO_READ }),
    makeBook({ id: "3", title: "Harry Potter 1 (Harry Potter, #1)", author: "J.K. Rowling", shelf: READ, dateRead: "2024-01-01" }),
    makeBook({ id: "4", title: "Harry Potter 2 (Harry Potter, #2)", author: "J.K. Rowling", shelf: READ, dateRead: "2024-02-01" }),
    makeBook({ id: "5", title: "Mitte (Saga, #3)", author: "Anna B", shelf: READING }),
    makeBook({ id: "6", title: "Anfang (Saga, #1)", author: "Anna B", shelf: READ, dateRead: "2026-11-01" }),
    makeBook({ id: "7", title: "Nur gewünscht (Andere, #1)", author: "C D", shelf: TO_READ }),
  ];
  const list = seriesProgress(books, {}, "2026-11-30");
  assert.equal(list.length, 2, "Eragon: nur ein Band gelesen und Bandzahl unbekannt → noch nicht gezeigt");
  assert.equal(list[0].name, "Saga");
  assert.equal(list[0].status, "liest du gerade");
  const hp = list.find((s) => s.name === "Harry Potter");
  assert.deepEqual([hp.read, hp.next, hp.status], [[1, 2], null, "pausiert"]);
});

test("series are merged by names from the title and the AI, volume count limited", async () => {
  const { setSeriesLookup, seriesSizeKey } = await import("../../public/js/stats/series.js");
  const asked = {
    "Die Insel der besonderen Kinder": { name: "Miss Peregrine's Peculiar Children", n: 1 },
    "Die Stadt der besonderen Kinder": { name: "Miss Peregrine's Peculiar Children", n: 2 },
    "Library of Souls": { name: "Miss Peregrine's Peculiar Children", n: 3 },
  };
  setSeriesLookup((b) => asked[b.title.replace(/\s*\(.*$/, "")] || null);
  const books = [
    makeBook({ id: "1", title: "Die Insel der besonderen Kinder (Die besonderen Kinder, #1)", author: "Ransom Riggs", shelf: READ, dateRead: "2026-01-01" }),
    makeBook({ id: "2", title: "Die Stadt der besonderen Kinder (Miss Peregrine, #2)", author: "Ransom Riggs", shelf: READ, dateRead: "2026-02-01" }),
    makeBook({ id: "3", title: "Library of Souls (Miss Peregrine's Peculiar Children, #3)", author: "Ransom Riggs", shelf: READ, dateRead: "2026-03-01" }),
    makeBook({ id: "4", title: "Der Mann ohne Eigenschaften (Der Mann ohne Eigenschaften, #1)", author: "Robert Musil", shelf: READ, dateRead: "2026-04-01" }),
    makeBook({ id: "5", title: "The Handmaid's Tale (The Handmaid's Tale, #1)", author: "Margaret Atwood", shelf: READ, dateRead: "2026-05-01" }),
    makeBook({ id: "6", title: "The Testaments (The Handmaid's Tale, #2)", author: "Margaret Atwood", shelf: READ, dateRead: "2026-06-01" }),
  ];
  const sizes = { [seriesSizeKey("Der Mann ohne Eigenschaften", "Robert Musil")]: { total: 0, finished: true },
    [seriesSizeKey("The Handmaid's Tale", "Margaret Atwood")]: { total: 2, finished: true },
    [seriesSizeKey("Miss Peregrine's Peculiar Children", "Ransom Riggs")]: { total: 6, finished: true } };
  const list = seriesProgress(books, {}, "2026-11-30", (name, author) => sizes[seriesSizeKey(name, author)] || null);
  setSeriesLookup(null);
  assert.equal(list.length, 2, "Musil ist keine echte Reihe");
  const riggs = list.find((s) => s.author === "Ransom Riggs");
  assert.notEqual(riggs.name, "Miss Peregrine's Peculiar Children", "angezeigt wird der Goodreads-Name deiner Bücher");
  assert.equal(riggs.sizeName, "Miss Peregrine's Peculiar Children", "nachgefragt wird mit dem KI-Namen");
  assert.deepEqual(riggs.read, [1, 2, 3]);
  assert.equal(riggs.next, 4);
  const atwood = list.find((s) => s.author === "Margaret Atwood");
  assert.equal(atwood.next, null);
  assert.equal(atwood.status, "fertig gelesen");
});

test("volumes without a number in the title via the title list, missing ones with names", async () => {
  const { seriesSizeKey } = await import("../../public/js/stats/series.js");
  const books = [
    makeBook({ id: "1", title: "Das Wunder von Narnia", author: "C.S. Lewis", shelf: READ, dateRead: "2026-09-26" }),
    makeBook({ id: "2", title: "Der König von Narnia (Die Chroniken von Narnia #2)", author: "C.S. Lewis", shelf: READ, dateRead: "2026-10-05" }),
    makeBook({ id: "3", title: "Der Ritt nach Narnia (Die Chroniken von Narnia, #3)", author: "C.S. Lewis", shelf: READ, dateRead: "2026-11-03" }),
  ];
  const titles = [["The Magician's Nephew", "Das Wunder von Narnia"], ["The Lion, the Witch and the Wardrobe", "Der König von Narnia"],
    ["The Horse and His Boy", "Der Ritt nach Narnia"], ["Prince Caspian", "Prinz Kaspian von Narnia"]];
  const size = { total: 4, finished: true, titles };
  const list = seriesProgress(books, {}, "2026-11-30", (name, author) => (seriesSizeKey(name, author) === seriesSizeKey("Die Chroniken von Narnia", "C.S. Lewis") ? size : null));
  assert.equal(list.length, 1);
  assert.deepEqual(list[0].read, [1, 2, 3]);
  assert.equal(list[0].next, 4);
  assert.equal(list[0].titleOf(4), "Prinz Kaspian von Narnia");
});

test("same series with a co-author, titles decide the number, unclear ones are not hidden", async () => {
  const { seriesSizeKey } = await import("../../public/js/stats/series.js");
  const funke = (id, title, n) => makeBook({ id, title: `${title} (Die Wilden Hühner, #${n})`, author: "Cornelia Funke", shelf: READ, dateRead: "2025-07-01" });
  const books = [
    funke("1", "Die Wilden Hühner", 1), funke("2", "Die Wilden Hühner auf Klassenfahrt", 2), funke("3", "Die Wilden Hühner. Fuchsalarm", 3),
    funke("4", "Die Wilden Hühner und das Glück der Erde", 4), funke("5", "Die Wilden Hühner und die Liebe", 5),
    makeBook({ id: "6", title: "Die Wilden Hühner und das Leben (Die Wilden Hühner, #2)", author: "Thomas Schmid", shelf: READ, dateRead: "2025-07-02" }),
    makeBook({ id: "7", title: "Piccola Sicilia", author: "Daniel Speck", shelf: READ, dateRead: "2025-01-01" }),
    makeBook({ id: "8", title: "Jaffa Road (Piccola Sicilia, #2)", author: "Daniel Speck", shelf: READ, dateRead: "2025-08-01" }),
    makeBook({ id: "9", title: "Das Sams (Sams, #1)", author: "Paul Maar", shelf: READ, dateRead: "2020-01-01" }),
    makeBook({ id: "10", title: "Am Samstag kam das Sams zurück (Sams, #2)", author: "Paul Maar", shelf: READ, dateRead: "2020-02-01" }),
  ];
  const sizes = {
    [seriesSizeKey("Die Wilden Hühner", "Cornelia Funke")]: { total: 6, finished: true, titles: [["Die Wilden Hühner", ""], ["Die Wilden Hühner auf Klassenfahrt", ""],
      ["Die Wilden Hühner. Fuchsalarm", ""], ["Die Wilden Hühner und das Glück der Erde", ""], ["Die Wilden Hühner und die Liebe", ""], ["Die Wilden Hühner und das Leben", ""]] },
    [seriesSizeKey("Piccola Sicilia", "Daniel Speck")]: { total: 2, finished: true, titles: [["Piccola Sicilia", ""], ["Jaffa Road", ""]] },
    [seriesSizeKey("Sams", "Paul Maar")]: { total: 0, finished: false, titles: [] },
  };
  const list = seriesProgress(books, {}, "2026-11-30", (name, author) => sizes[seriesSizeKey(name, author)] || null);
  const huehner = list.filter((s) => s.name === "Die Wilden Hühner");
  assert.equal(huehner.length, 1, "nur eine Reihe Die Wilden Hühner");
  assert.deepEqual([huehner[0].read, huehner[0].status, huehner[0].next], [[1, 2, 3, 4, 5, 6], "fertig gelesen", null]);
  const speck = list.find((s) => s.name === "Piccola Sicilia");
  assert.deepEqual([speck.read, speck.status], [[1, 2], "fertig gelesen"]);
  const sams = list.find((s) => s.name === "Sams");
  assert.equal(sams, undefined, "ab 3.14.6: laut KI keine Reihe → weg (die KI wird einzeln nachgefragt)");
});

test("the Goodreads number beats shifted AI titles, partial titles match, finished only when all is read", async () => {
  const { seriesSizeKey } = await import("../../public/js/stats/series.js");
  const books = [
    makeBook({ id: "1", title: "Das Vermächtnis der Drachenreiter", author: "Christopher Paolini", shelf: READ, dateRead: "2026-01-01" }),
    makeBook({ id: "2", title: "Der Auftrag des Ältesten (Eragon, #2)", author: "Christopher Paolini", shelf: READ, dateRead: "2026-02-01" }),
    makeBook({ id: "3", title: "Die Weisheit des Feuers (Eragon, #3)", author: "Christopher Paolini", shelf: READ, dateRead: "2026-03-01" }),
    makeBook({ id: "4", title: "Inheritance (The Inheritance Cycle, #4)", author: "Christopher Paolini", shelf: READ, dateRead: "2026-11-01" }),
    makeBook({ id: "5", title: "Göttlich verloren (Göttlich, #2)", author: "Josephine Angelini", shelf: READ, dateRead: "2026-01-01" }),
    makeBook({ id: "6", title: "Göttlich verliebt (Göttlich, #3)", author: "Josephine Angelini", shelf: READ, dateRead: "2026-02-01" }),
  ];
  const sizes = {
    [seriesSizeKey("Eragon", "Christopher Paolini")]: { total: 4, finished: true, titles: [["Eragon", "Eragon – Das Vermächtnis der Drachenreiter"],
      ["Eldest", "Eragon – Der Auftrag des Ältesten"], ["Brisingr", "Brisingr – Das Vermächtnis"], ["Inheritance", "Eragon – Die Weisheit des Feuers"]] },
    [seriesSizeKey("Göttlich", "Josephine Angelini")]: { total: 3, finished: true, titles: [["Starcrossed", "Göttlich verdammt"], ["Dreamless", "Göttlich verloren"], ["Goddess", "Göttlich verliebt"]] },
  };
  const list = seriesProgress(books, {}, "2026-11-30", (name, author) => sizes[seriesSizeKey(name, author)] || null);
  const eragon = list.find((s) => s.author === "Christopher Paolini");
  assert.deepEqual([eragon.read, eragon.status], [[1, 2, 3, 4], "fertig gelesen"]);
  const angelini = list.find((s) => s.author === "Josephine Angelini");
  assert.deepEqual([angelini.read, angelini.next], [[2, 3], 1]);
  assert.notEqual(angelini.status, "fertig gelesen");
});

test("prequels (#0) and volumes the AI does not know count extra; finished when all main volumes are read", async () => {
  const { seriesSizeKey } = await import("../../public/js/stats/series.js");
  const hg = (id, title) => makeBook({ id, title, author: "Suzanne Collins", shelf: READ, dateRead: "2025-05-01" });
  const books = [hg("1", "The Hunger Games (The Hunger Games, #1)"), hg("2", "Catching Fire (The Hunger Games, #2)"),
    hg("3", "Mockingjay (The Hunger Games, #3)"), hg("4", "The Ballad of Songbirds and Snakes (The Hunger Games, #0)"),
    hg("5", "Sunrise on the Reaping (The Hunger Games, #0.5)")];
  const sizes = { [seriesSizeKey("The Hunger Games", "Suzanne Collins")]: { total: 4, finished: true, titles: [["The Hunger Games", ""], ["Catching Fire", ""], ["Mockingjay", ""], ["The Ballad of Songbirds and Snakes", ""]] } };
  const [s] = seriesProgress(books, {}, "2026-11-30", (name, author) => sizes[seriesSizeKey(name, author)] || null);
  assert.deepEqual([s.status, s.next, s.extras], ["fertig gelesen", null, 1]);
});

test("a book with a Goodreads number keeps its place, the other counts as another volume; Gruffalo & co. gone", async () => {
  const { seriesSizeKey, setSeriesLookup } = await import("../../public/js/stats/series.js");
  setSeriesLookup((b) => (b.title.startsWith("Die Legenden") ? { name: "Miss Peregrine's Peculiar Children", n: 1 } : null));
  const riggs = (id, title) => makeBook({ id, title, author: "Ransom Riggs", shelf: READ, dateRead: "2026-08-01" });
  const books = [riggs("1", "Die Legenden der besonderen Kinder (Miss Peregrine)"), riggs("2", "Die Insel der besonderen Kinder (Miss Peregrine, #1)"),
    riggs("3", "Die Stadt der besonderen Kinder (Miss Peregrine, #2)"),
    makeBook({ id: "4", title: "Das Grüffelokind (The Gruffalo, #2)", author: "Julia Donaldson", shelf: READ, dateRead: "2026-08-01" })];
  const sizes = { [seriesSizeKey("Miss Peregrine", "Ransom Riggs")]: { total: 6, finished: true, titles: [] },
    [seriesSizeKey("The Gruffalo", "Julia Donaldson")]: { total: 0, finished: true, titles: [] } };
  const list = seriesProgress(books, {}, "2026-11-30", (name, author) => sizes[seriesSizeKey(name, author)] || null);
  setSeriesLookup(null);
  assert.equal(list.length, 1);
  const first = list[0].volumes.find((v) => v.n === 1);
  assert.equal(first.book.id, "2");
  assert.equal(list[0].extras, 1);
});

test("series from the Goodreads title", () => {
  assert.equal(inSeries({ title: "Rubinrot (Edelstein-Trilogie, #1)" }), 1);
  assert.equal(inSeries({ title: "Magie (Die Gilde der Schwarzen Magier, #0.5)" }), 1);
  assert.equal(inSeries({ title: "Circe (Roman)" }), 0);
  assert.equal(inSeries({ title: "Kairos" }), 0);
});

test("series: volume number from the Goodreads title, book DNA or 'Band 2'", () => {
  assert.deepEqual(seriesOf({ title: "Die Novizin (Die Gilde der Schwarzen Magier, #2)" }), { name: "Die Gilde der Schwarzen Magier", n: 2 });
  assert.deepEqual(seriesOf({ title: "Der König von Narnia (Die Chroniken von Narnia #2)" }), { name: "Die Chroniken von Narnia", n: 2 });
  assert.deepEqual(seriesOf({ title: "Sterne und Schwerter" }, { series: { name: "Das Reich der sieben Höfe", n: 3 } }), { name: "Das Reich der sieben Höfe", n: 3 });
  assert.equal(seriesOf({ title: "Die Zwerge Band 2" }).n, 2);
  assert.equal(seriesOf({ title: "Circe" }), null);
  assert.ok(sameSeries({ name: "Das Reich der sieben Höfe" }, { name: "Reich der Sieben Höfe" }));
  assert.ok(!sameSeries({ name: "Throne of Glass" }, { name: "Das Reich der sieben Höfe" }));
});

test("series: a later volume only if you liked the one before", () => {
  const books = [
    readBook("Dornen und Rosen (Das Reich der sieben Höfe, #1)", "Sarah J. Maas", 3),
    readBook("Flammen und Finsternis (Das Reich der sieben Höfe, #2)", "Sarah J. Maas", 4),
    readBook("Die Insel der besonderen Kinder (Miss Peregrine, #1)", "Ransom Riggs", 3),
  ];
  const dna = (name, n) => ({ series: { name, n } });
  // Volume 3: volume 2 read with 4 stars → yes, with a hint at the volume before
  const ok = seriesGate({ title: "Sterne und Schwerter", author: "Sarah J. Maas" }, dna("Das Reich der sieben Höfe", 3), books);
  assert.equal(ok.ok, true);
  assert.equal(ok.previous.title, "Flammen und Finsternis (Das Reich der sieben Höfe, #2)");
  // Band 4: Band 3 fehlt → nein
  assert.equal(seriesGate({ title: "Silbernes Feuer", author: "Sarah J. Maas" }, dna("Das Reich der sieben Höfe", 4), books).ok, false);
  // Volume 2, volume 1 with 3 stars → yes, but without a boost (liked false)
  const three = seriesGate({ title: "Die Stadt der besonderen Kinder (Miss Peregrine, #2)", author: "Ransom Riggs" }, null, books);
  assert.equal(three.ok, true);
  assert.equal(three.liked, false);
  // Volume 2 of a series you do not know → no ("Biss zur Mittagsstunde")
  assert.equal(seriesGate({ title: "Biss zur Mittagsstunde (Twilight, #2)", author: "Stephenie Meyer" }, null, books).ok, false);
  // Volume 1 and single books → always
  assert.equal(seriesGate({ title: "Biss zum Morgengrauen (Twilight, #1)", author: "Stephenie Meyer" }, null, books).ok, true);
});

test("Narnia counted two ways (story vs publication): one order per series, no volume twice", async () => {
  const { seriesSizeKey, consistentVolumes } = await import("../../public/js/stats/series.js");
  // Goodreads counts by story (König = 2), the AI by publication (Prinz Kaspian = 2)
  setSeriesLookup((b) => (b.title.startsWith("Prinz Kaspian") ? { name: "The Chronicles of Narnia", n: 2 }
    : b.title.startsWith("Der König") ? { name: "The Chronicles of Narnia", n: 1 } : null));
  const books = [
    makeBook({ id: "1", title: "Der König von Narnia (Die Chroniken von Narnia, #2)", author: "C.S. Lewis", shelf: READ, dateRead: "2026-10-05" }),
    makeBook({ id: "2", title: "Prinz Kaspian von Narnia", author: "C.S. Lewis", shelf: READ, dateRead: "2026-11-03" }),
  ];
  // by source: the Goodreads number collides, the lookup's does not
  assert.deepEqual(consistentVolumes(books.map((book) => ({ book }))), [1, 2]);
  const titles = [["The Lion, the Witch and the Wardrobe", "Der König von Narnia"], ["Prince Caspian", "Prinz Kaspian von Narnia"],
    ["The Voyage of the Dawn Treader", "Die Reise auf der Morgenröte"]];
  const size = { total: 7, finished: true, titles };
  const list = seriesProgress(books, {}, "2026-11-30", (name, author) => (seriesSizeKey(name, author) === seriesSizeKey("The Chronicles of Narnia", "C.S. Lewis") ? size : null));
  setSeriesLookup(null);
  assert.equal(list.length, 1);
  assert.deepEqual(list[0].read, [1, 2]);
  assert.equal(list[0].next, 3);
});

test("Narnia: a volume without number that collides with a numbered one moves to the free slot", async () => {
  const { consistentVolumes } = await import("../../public/js/stats/series.js");
  // every source puts "Das Wunder von Narnia" on 2, next to "Der König von Narnia #2"
  setSeriesLookup((b) => ({ "Das Wunder": 2, "Prinz Kaspian": 4, "Die Reise": 5, "Der silberne": 6 })[b.title.split(" ").slice(0, 2).join(" ")]
    ? { name: "Die Chroniken von Narnia", n: ({ "Das Wunder": 2, "Prinz Kaspian": 4, "Die Reise": 5, "Der silberne": 6 })[b.title.split(" ").slice(0, 2).join(" ")] } : null);
  const titles = ["Der König von Narnia (Die Chroniken von Narnia #2)", "Das Wunder von Narnia", "Der Ritt nach Narnia (Die Chroniken von Narnia, #3)",
    "Prinz Kaspian von Narnia", "Die Reise auf der Morgenröte", "Der silberne Sessel"];
  const list = titles.map((title, i) => ({ book: makeBook({ id: String(i), title, author: "C.S. Lewis" }) }));
  const numbers = consistentVolumes(list);
  setSeriesLookup(null);
  assert.deepEqual(numbers, [2, 1, 3, 4, 5, 6]);
});

test("an omnibus counts as all its volumes: '#1-3', the series' name as title, 'Trilogie'", async () => {
  const { omnibusOf, seriesSizeKey, setSeriesLookup } = await import("../../public/js/stats/series.js");
  setSeriesLookup((b) => (b.title === "Die New-York-Trilogie" ? { name: "The New York Trilogy", n: 1, original: "The New York Trilogy" } : null));
  assert.deepEqual(omnibusOf({ title: "The New York Trilogy (The New York Trilogy, #1-3)" }), { from: 1, to: 3 });
  assert.deepEqual(omnibusOf({ title: "Die New-York-Trilogie", author: "Paul Auster" }, ["The New York Trilogy"]), { from: 1, to: null });
  assert.equal(omnibusOf({ title: "Harry Potter und der Stein der Weisen (Harry Potter, #1)", author: "J.K. Rowling" }, ["Harry Potter"]), null);
  const books = [makeBook({ id: "1", title: "Die New-York-Trilogie", author: "Paul Auster", shelf: READ, dateRead: "2026-12-01" })];
  const sizes = { [seriesSizeKey("The New York Trilogy", "Paul Auster")]: { total: 3, finished: true } };
  const [s] = seriesProgress(books, {}, "2026-12-08", (name, author) => sizes[seriesSizeKey(name, author)] || null);
  assert.deepEqual(s.read, [1, 2, 3]);
  assert.equal(s.next, null);
  assert.equal(s.status, "fertig gelesen");
  setSeriesLookup(null);
});

test("a series named after its first volume: that book is volume 1, not an omnibus (Pippi, Fourth Wing)", async () => {
  const { omnibusOf, seriesSizeKey, setSeriesLookup } = await import("../../public/js/stats/series.js");
  setSeriesLookup((b) => (b.title === "Pippi Langstrumpf" ? { name: "Pippi Långstrump", n: 1, original: "Pippi Långstrump" } : null));
  const titles = [["Pippi Långstrump", "Pippi Langstrumpf"], ["Pippi Långstrump går ombord", "Pippi Langstrumpf geht an Bord"],
    ["Pippi Långstrump i Söderhavet", "Pippi in Taka-Tuka-Land"]];
  const pippi = { title: "Pippi Langstrumpf", author: "Astrid Lindgren" };
  assert.equal(omnibusOf(pippi, ["Pippi Långstrump"], titles), null);
  assert.equal(omnibusOf({ title: "Flammengeküsst (Flammengeküsst, #1)", author: "Rebecca Yarros" }, ["Flammengeküsst"]), null);
  const books = [makeBook({ id: "1", ...pippi, shelf: READ, rating: 5, dateRead: "2026-12-01" })];
  const sizes = { [seriesSizeKey("Pippi Långstrump", "Astrid Lindgren")]: { total: 3, finished: true, titles } };
  const [s] = seriesProgress(books, {}, "2026-12-08", (name, author) => sizes[seriesSizeKey(name, author)] || null);
  assert.deepEqual(s.read, [1]);
  assert.equal(s.next, 2);
  assert.equal(s.titleOf(2), "Pippi Langstrumpf geht an Bord");
  setSeriesLookup(null);
});
