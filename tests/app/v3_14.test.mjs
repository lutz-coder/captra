// Tests: Hardcover library and content warnings, moods in the book DNA, series fatigue,
// contrast check, hit record with today's estimate, "(German Edition)" removed, new statistics.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";

import { READ, READING, TO_READ, makeBook, withoutEdition } from "../../public/js/data/books.js";
import { blendAll, blendDna, communityShare, MAX_SHARE, moodKey } from "../../public/js/stats/community.js";
import { matchLibrary, warningList } from "../../public/js/stats/hardcover_library.js";
import { candidateKey } from "../../public/js/stats/recommend.js";
import { genreMoodStats, moodsOf, pageHistogram, popularityTaste, seriesProgress, strictVsOthers } from "../../public/js/stats/shelf_stats.js";

const dna = (weight = 3, tags = []) => ({ known: true, axes: [weight, 3, 3, 3, 3, 3, 3, 3], tags });

test("„(German Edition)“ und Ähnliches verschwindet aus dem Titel", () => {
  assert.equal(withoutEdition({ title: "Der Process (German Edition)" }).title, "Der Process");
  assert.equal(withoutEdition({ title: "Circe (Kindle Edition)" }).title, "Circe");
  const same = { title: "Eragon (Eragon, #1)" };
  assert.equal(withoutEdition(same), same, "Reihen-Zusatz bleibt");
});

test("Hardcover-Bibliothek: Zuordnung über ISBN, Ausgaben-Titel und Originaltitel", () => {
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

test("Hardcover-Stimmungen: zählen nach Bekanntheit und Zahl der Stimmungen, höchstens halb", () => {
  assert.equal(moodKey("Light-hearted"), "lighthearted");
  assert.equal(communityShare(null), 0);
  assert.equal(communityShare({ readers: 5000, moods: [] }), 0);
  const few = communityShare({ readers: 20, moods: ["dark"] });
  const many = communityShare({ readers: 20000, moods: ["dark", "sad", "reflective"] });
  assert.ok(few < 0.05, "kaum bekannt, eine Stimmung: KI bleibt fast allein");
  assert.ok(many > 0.45 && many <= MAX_SHARE);
  const mixed = blendDna({ known: true, axes: [3, 3, 3, 3, 4, 3, 3, 3], tags: [] }, { readers: 20000, moods: ["Dark", "Reflective", "Mysterious"] });
  assert.ok(mixed.axes[4] < 4, "düster zieht Wärme runter");
  assert.ok(mixed.axes[1] < 3, "nachdenklich zieht das Tempo runter");
  assert.ok(mixed.tags.includes("geheimnisvoll") && mixed.tags.includes("nachdenklich"));
  const unknown = { known: false, axes: [], tags: [] };
  assert.equal(blendDna(unknown, { readers: 20000, moods: ["dark"] }), unknown);
  const { dna: all, mixed: count } = blendAll({ a: dna(), b: dna() }, (id) => (id === "a" ? { readers: 9000, moods: ["funny", "hopeful", "lighthearted"] } : null));
  assert.equal(count, 1);
  assert.ok(all.a.axes[5] > 3, "witzig");
  assert.deepEqual(all.b, dna());
});

test("Strenge-Meter: du gegen die anderen bei Hardcover", () => {
  const books = [
    makeBook({ id: "1", title: "A", author: "X", shelf: READ, rating: 5 }),
    makeBook({ id: "2", title: "B", author: "Y", shelf: READ, rating: 2 }),
    makeBook({ id: "3", title: "C", author: "Z", shelf: READ, rating: 4 }),
  ];
  const hc = { 1: { rating: 4, ratings: 100 }, 2: { rating: 4, ratings: 100 }, 3: { rating: 4.5, ratings: 5 } };
  const result = strictVsOthers(books, (b) => hc[b.id]);
  assert.equal(result.count, 2, "C hat zu wenige Bewertungen");
  assert.equal(result.mine, 3.5);
  assert.equal(result.diff, -0.5);
  assert.equal(result.higher[0].book.id, "1");
  assert.equal(result.lower[0].book.id, "2");
  assert.equal(strictVsOthers(books, () => null).count, 0);
});

test("Genres & Stimmungen: Balken und Genre × Stimmung", () => {
  const books = [1, 2, 3, 4].map((i) => makeBook({ id: String(i), title: `T${i}`, author: "A", shelf: READ, rating: i <= 2 ? 5 : 3 }));
  const byId = { 1: dna(3, ["krimi", "spannung"]), 2: dna(3, ["krimi"]), 3: dna(3, ["fantasy"]), 4: dna(3, ["krimi"]) };
  const hc = { 1: { moods: ["tense"] }, 2: { moods: ["Tense", "dark"] }, 3: null, 4: { moods: [] } };
  assert.deepEqual(moodsOf(byId[1], hc[1]), ["angespannt"], "Hardcover und DNA zusammen, ohne doppelt");
  const stats = genreMoodStats(books, byId, (b) => hc[b.id]);
  const krimi = stats.genres.find((g) => g.id === "krimi");
  assert.equal(krimi.books, 3);
  assert.equal(krimi.stars, 4.33);
  assert.equal(stats.moods[0].label, "angespannt");
  assert.equal(stats.moods[0].books, 2);
  const row = stats.grid.genres.indexOf("Krimi & Thriller");
  const col = stats.grid.moods.indexOf("angespannt");
  assert.deepEqual(stats.grid.cells[row][col], { books: 2, stars: 5 });
});

test("Reihen: wie weit du bist, was als Nächstes kommt, pausiert nach einem halben Jahr", () => {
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

test("Seitenzahlen und Geheimtipps gegen Bestseller", () => {
  const books = [150, 250, 260, 800].map((pages, i) => makeBook({ id: String(i), title: `T${i}`, author: "A", shelf: READ, pages, rating: 4 + (i % 2) }));
  const hist = pageHistogram(books);
  assert.deepEqual(hist.map((b) => b.books), [1, 2, 0, 0, 0, 1]);
  assert.equal(hist[1].stars, 4.5);
  const readers = { 0: 100, 1: 200, 2: 9000, 3: null };
  const pop = popularityTaste(books, (b) => (readers[b.id] ? { readers: readers[b.id] } : null));
  assert.deepEqual(pop.map((p) => p.books), [2, 0, 1]);
  assert.equal(pop[0].stars, 4.5);
  assert.equal(pop[2].label, "Bestseller");
});

test("Verlauf öffnet mit Büchern, nur die Seiten-Kachel mit Seiten", () => {
  const html = readFileSync(new URL("../../public/index.html", import.meta.url), "utf8");
  const router = readFileSync(new URL("../../public/js/ui/router.js", import.meta.url), "utf8");
  assert.match(html, /data-page="timeline"[^>]*data-metric="pages"/);
  assert.match(router, /settings\.metric = button\.dataset\.metric \|\| "books"/);
});

test("Neue Dateien stehen im Service Worker", () => {
  const sw = readFileSync(new URL("../../public/sw.js", import.meta.url), "utf8");
  for (const file of ["js/ui/background.js", "js/stats/hardcover_library.js", "js/stats/community.js", "js/stats/shelf_stats.js"]) {
    assert.ok(sw.includes(`"${file}"`), file);
  }
});

test("3.14.2: Reihen werden über Namen aus Titel und KI-Nachfrage zusammengelegt, Bandzahl begrenzt", async () => {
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

test("3.14.2: Bände ohne Nummer im Titel über die Titelliste, fehlende mit Namen", async () => {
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

test("3.14.4: gleiche Reihe bei Mitautor:in, Titel entscheiden die Nummer, Unklares wird nicht versteckt", async () => {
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

test("3.14.5: Goodreads-Nummer gilt vor verrutschten KI-Titeln, Teil-Titel passen, fertig nur wenn alles gelesen", async () => {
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

test("3.14.5: Vorgeschichten (#0) und Bände, die die KI nicht kennt, zählen extra; fertig, wenn alle Hauptbände gelesen", async () => {
  const { seriesSizeKey } = await import("../../public/js/stats/series.js");
  const hg = (id, title) => makeBook({ id, title, author: "Suzanne Collins", shelf: READ, dateRead: "2025-05-01" });
  const books = [hg("1", "The Hunger Games (The Hunger Games, #1)"), hg("2", "Catching Fire (The Hunger Games, #2)"),
    hg("3", "Mockingjay (The Hunger Games, #3)"), hg("4", "The Ballad of Songbirds and Snakes (The Hunger Games, #0)"),
    hg("5", "Sunrise on the Reaping (The Hunger Games, #0.5)")];
  const sizes = { [seriesSizeKey("The Hunger Games", "Suzanne Collins")]: { total: 4, finished: true, titles: [["The Hunger Games", ""], ["Catching Fire", ""], ["Mockingjay", ""], ["The Ballad of Songbirds and Snakes", ""]] } };
  const [s] = seriesProgress(books, {}, "2026-11-30", (name, author) => sizes[seriesSizeKey(name, author)] || null);
  assert.deepEqual([s.status, s.next, s.extras], ["fertig gelesen", null, 1]);
});

test("3.14.6: Buch mit Goodreads-Nummer behält seinen Platz, das andere zählt als weiterer Band; Grüffelo & Co. weg", async () => {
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
