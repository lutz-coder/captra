// Same book across editions, languages and spellings; titles and years from the AI and Goodreads.
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeBook, READ, READING, TO_READ, withoutEdition } from "../../public/js/data/books.js";
import { readByAuthor, sameWorkByDna, candidateKey } from "../../public/js/stats/recommend.js";
import { seriesGate, seriesOf, setSeriesLookup, firstYear, withFirstYear } from "../../public/js/stats/series.js";
import { cachedSeries, parseSeries, sameTitle, SERIES_PER_CALL } from "../../server/series_check.js";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { moodKey } from "../../public/js/stats/community.js";
import { matchLibrary } from "../../public/js/stats/hardcover_library.js";
import { genreMoodStats, moodsOf, pageHistogram, seriesProgress, strictVsOthers } from "../../public/js/stats/shelf_stats.js";

const readBookIn2020 = (title, author, rating) => makeBook({ id: title, title, author, rating, shelf: "read", dateRead: "2020-01-01" });

const PUBLIC = fileURLToPath(new URL("../../public", import.meta.url));

const html = readFileSync(join(PUBLIC, "index.html"), "utf8");

const viewsOf = (id) => (html.match(new RegExp(`id="${id}"[^>]*data-views="([^"]+)"`)) || [])[1];

const dna = (weight = 3, tags = []) => ({ known: true, axes: [weight, 3, 3, 3, 3, 3, 3, 3], tags });

test("translation from the pool: similar but not equal DNA, year missing → the same book", () => {
  const reading = makeBook({ id: "ewl", title: "Ein wenig Leben", author: "Hanya Yanagihara", pages: 960, year: 2015, shelf: "currently-reading" });
  const dnaById = { ewl: { known: true, axes: [5, 2, 5, 4, 1, 1, 1, 4], tags: ["schwere-themen", "freundschaft", "emotional", "new-york"] } };
  const byAuthor = readByAuthor([reading]);
  const pool = { known: true, axes: [4, 2, 4, 5, 1, 2, 1, 4], tags: ["schwere-themen", "freundschaft", "trauma"] };
  assert.ok(sameWorkByDna({ title: "A Little Life", author: "Hanya Yanagihara", pages: 736 }, pool, byAuthor, dnaById));
  // Wish list book with another publication year → another book, also with a similar DNA ("To Paradise", 2022)
  assert.equal(sameWorkByDna({ title: "To Paradise", author: "Hanya Yanagihara", pages: 720, year: 2022, source: "tbr" }, pool, byAuthor, dnaById), null);
  // the pool often has the year of a later edition, that does not count
  assert.ok(sameWorkByDna({ title: "A Little Life", author: "Hanya Yanagihara", pages: 736, year: 2016, source: "pool" }, pool, byAuthor, dnaById));
  // clearly different DNA → another book
  const other = { known: true, axes: [3, 3, 2, 4, 3, 1, 4, 4], tags: ["gesellschaft"] };
  assert.equal(sameWorkByDna({ title: "Das Volk der Bäume", author: "Hanya Yanagihara", pages: 600 }, other, byAuthor, dnaById), null);
});

test("the next volume of a series with the same book DNA is not the volume you read", () => {
  // the AI often gives every volume of a series the same axes and tags ("A Court of Thorns and Roses" 1–3)
  const axes = { known: true, axes: [3, 4, 3, 3, 4, 3, 2, 3], tags: ["fantasy", "liebe"] };
  const read = makeBook({ id: "a2", title: "Flammen und Finsternis (Das Reich der sieben Höfe, #2)", author: "Sarah J. Maas", rating: 4, shelf: "read", dateRead: "2026-08-25" });
  const byAuthor = readByAuthor([read]);
  const dnaById = { a2: axes };
  const next = { title: "A Court of Wings and Ruin", author: "Sarah J. Maas", source: "series", series_name: "Das Reich der sieben Höfe", series_number: 3 };
  assert.equal(sameWorkByDna(next, axes, byAuthor, dnaById), null, "volume 3 is another book than volume 2");
  assert.ok(sameWorkByDna({ ...next, series_number: 2 }, axes, byAuthor, dnaById), "the same volume number still counts as the same work");
  // volume 1 often names no series ("Charlie und die Schokoladenfabrik"): it must not block volume 2
  const first = makeBook({ id: "c1", title: "Charlie und die Schokoladenfabrik", author: "Roald Dahl", rating: 4, shelf: "read", dateRead: "2026-08-25" });
  const second = { title: "Charlie und der große gläserne Fahrstuhl", author: "Roald Dahl", source: "series", series_name: "Charlie Bucket", series_number: 2 };
  assert.equal(sameWorkByDna(second, axes, readByAuthor([first]), { c1: axes }), null);
  assert.ok(sameWorkByDna({ ...second, source: "pool", series_number: 0 }, axes, readByAuthor([first]), { c1: axes }), "without a number the DNA still decides");
});

test("the AI's original title recognises the translation, whatever the year", async () => {
  const { findWork } = await import("../../public/js/stats/recommend.js");
  setSeriesLookup((b) => ({ "Ein wenig Leben": { name: "", n: 0, original: "A Little Life" } })[b.title] || null);
  const mine = readByAuthor([makeBook({ id: "ewl", title: "Ein wenig Leben", author: "Hanya Yanagihara", year: 2015, shelf: "currently-reading" })]);
  assert.ok(findWork({ title: "A Little Life", author: "Hanya Yanagihara", year: 2016 }, mine));
  assert.equal(findWork({ title: "To Paradise", author: "Hanya Yanagihara", year: 2022 }, mine), null);
  setSeriesLookup(null);
});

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

test("first publication: Goodreads' original year beats a wrong AI year, but not a modern edition year", () => {
  setSeriesLookup((b) => ({ "Tom Sawyer": { name: "", n: 0, original: "The Adventures of Tom Sawyer", year: 1864, born: 1835 },
    "Die Glasglocke": { name: "", n: 0, original: "The Bell Jar", year: 1963 } })[b.title] || null);
  assert.equal(firstYear({ id: "24583", title: "Tom Sawyer", author: "Mark Twain", year: 1876 }), 1876);
  assert.equal(firstYear({ id: "24583", title: "Die Glasglocke", author: "Sylvia Plath", year: 1997 }), 1963, "edition year from Goodreads");
  assert.equal(firstYear({ id: "pool:x", title: "Tom Sawyer", author: "Mark Twain", year: 1876 }), 1864, "pool: the AI counts");
  setSeriesLookup(null);
});

test("the Odyssey keeps its year even when the AI names a translation", () => {
  setSeriesLookup(() => ({ year: 1781 }));
  assert.equal(firstYear({ title: "Odyssee", author: "Homer", year: -800 }), -800);
  assert.equal(firstYear({ title: "Neu", author: "A B", year: 2001 }), 1781, "sonst gilt weiter die KI");
  assert.equal(firstYear({ title: "Pool", author: "A B", year: 0 }), 1781, "0 = unbekannt");
  setSeriesLookup(null);
});

test("shifted answer: if the repeated title does not match, it does not count", () => {
  // this is how it happened live: "Das Lied des Achill" got "The Hitchhiker's Guide to the Galaxy" (1979)
  const text = JSON.stringify([
    { n: 1, t: "Per Anhalter durch die Galaxis", o: "The Hitchhiker's Guide to the Galaxy", j: 1979, g: 1952, r: "", b: 0 },
    { n: 2, t: "Die Odyssee", o: "Odyssey", j: 0, g: 0, r: "", b: 0 },
  ]);
  const result = parseSeries(text, 2, 2026, ["Das Lied des Achill", "Odyssee"]);
  assert.equal(result[1], undefined);          // dropped, asked again later
  assert.equal(result[2].original, "Odyssey");   // a leading article does not count: "Die Odyssee" = "Odyssee"
  assert.ok(sameTitle("Das Lied des Achill", "Das Lied des Achill"));
  assert.ok(sameTitle("Die Novizin", "Die Novizin (Die Gilde der Schwarzen Magier, #2)"));
  assert.ok(!sameTitle("Circe", "Das Lied des Achill"));
  assert.ok(!sameTitle("", "Circe"));
  assert.ok(SERIES_PER_CALL <= 20);
});

test("birth year: a publication year before the 12th birthday is dropped", () => {
  const text = JSON.stringify([
    { n: 1, t: "Das Lied des Achill", o: "The Song of Achilles", j: 1979, g: 1978, r: "", b: 0 },
    { n: 2, t: "Circe", o: "Circe", j: 2018, g: 1978, r: "", b: 0 },
  ]);
  const result = parseSeries(text, 2, 2026, ["Das Lied des Achill", "Circe"]);
  assert.equal(result[1].year, 0);
  assert.equal(result[1].born, 1978);
  assert.equal(result[2].year, 2018);
});

test("app: impossible years from Goodreads or the pool are dropped, better no year than a wrong one", () => {
  setSeriesLookup((b) => ({
    "Das Lied des Achill": { name: "", n: 0, original: "The Song of Achilles", year: 0, born: 1978 },
    Circe: { name: "", n: 0, original: "Circe", year: 2018, born: 1978 },
  })[b.title] || null);
  const achill = { title: "Das Lied des Achill", author: "Madeline Miller", year: 1979 };
  assert.equal(firstYear(achill), null);
  assert.deepEqual(withFirstYear(achill), { ...achill, year: null, editionYear: 1979 });
  assert.equal(firstYear({ title: "Das Lied des Achill", author: "Madeline Miller", year: 2011 }), 2011);
  assert.equal(firstYear({ title: "Circe", author: "Madeline Miller", year: 2019 }), 2018);
  assert.equal(firstYear({ title: "Odyssee", author: "Homer", year: -800 }), -800);   // Antike bleibt
  setSeriesLookup(null);
});

test("\"(German Edition)\" and the like disappear from the title", () => {
  assert.equal(withoutEdition({ title: "Der Process (German Edition)" }).title, "Der Process");
  assert.equal(withoutEdition({ title: "Circe (Kindle Edition)" }).title, "Circe");
  const same = { title: "Eragon (Eragon, #1)" };
  assert.equal(withoutEdition(same), same, "Reihen-Zusatz bleibt");
});

test("same author: full names, initials fit, different first names do not (two Carrolls)", async () => {
  const { sameAuthor } = await import("../../public/js/stats/recommend.js");
  assert.equal(sameAuthor("Lewis Carroll", "Jonathan Carroll"), false);
  assert.equal(sameAuthor("J. K. Rowling", "Joanne K. Rowling"), true);
  assert.equal(sameAuthor("J.K. Rowling", "Rowling"), true);
  assert.equal(sameAuthor("Gabriel García Márquez", "Gabriel Garcia Marquez"), true);
  assert.equal(sameAuthor("", "Carroll"), false);
});

test("translations: number words, '&', the engine's work number (Verne, Blackman)", async () => {
  const { matchKey, findWork, readByAuthor, setWorkLookup, candidateKey } = await import("../../public/js/stats/recommend.js");
  const { makeBook, READ } = await import("../../public/js/data/books.js");
  const { workGroups, sharedWorks } = await import("../../server/work_groups.js");
  assert.equal(matchKey("Around the World in Eighty Days"), matchKey("Around the World in 80 Days"));
  assert.equal(matchKey("Noughts & Crosses"), matchKey("Noughts and Crosses"));
  assert.equal(matchKey("Zwanzigtausend Meilen unter dem Meer"), matchKey("20.000 Meilen unter dem Meer"));
  assert.notEqual(matchKey("Dune"), matchKey("Dune Messiah"));
  // the engine: both German titles have a brief whose English title differs only in spelling → one work
  const a = candidateKey("In 80 Tagen um die Welt", "Jules Verne");
  const b = candidateKey("Reise um die Welt in 80 Tagen", "Jules Verne");
  const c = candidateKey("Himmel und Hölle (Noughts & Crosses, #1)", "Malorie Blackman");
  const d = candidateKey("Noughts and Crosses", "Malorie Blackman");
  const briefs = {
    [a]: { work: "w1", known: true, original: "Le Tour du monde en quatre-vingts jours", en: "Around the World in Eighty Days", de: "" },
    [b]: { work: "w2", known: true, original: "Le tour du monde en 80 jours", en: "Around the World in 80 Days", de: "" },
    [c]: { work: "w3", known: true, original: "Noughts & Crosses", en: "Noughts & Crosses", de: "Himmel und Hölle" },
    [d]: { work: "w4", known: true, original: "Noughts and Crosses", en: "", de: "" },
  };
  const groups = workGroups(briefs, []);
  assert.equal(groups.of(a), groups.of(b));
  assert.equal(groups.of(c), groups.of(d));
  assert.notEqual(groups.of(a), groups.of(c));
  const shared = sharedWorks(groups, { person5: [a, c], person6: [b, d] });
  assert.equal(shared.acrossProfiles, 2);
  assert.equal(shared.works[a], shared.works[b]);
  // the app: the friend's copy is found for yours through the work number
  setWorkLookup((key) => shared.works[key] || "");
  const person6 = [makeBook({ id: "t1", title: "Reise um die Welt in 80 Tagen", author: "Jules Verne", shelf: READ })];
  const mine = makeBook({ id: "m1", title: "In 80 Tagen um die Welt", author: "Jules Verne", shelf: READ });
  assert.equal(findWork(mine, readByAuthor(person6))?.id, "t1");
  setWorkLookup(null);
  assert.equal(findWork(mine, readByAuthor(person6))?.id, "t1", "without the engine's knowledge the shared number and word still say it");
});

test("two translations with the same number and a shared word are one work", async () => {
  const { sameNumberTitle, findWork } = await import("../../public/js/stats/recommend.js");
  const { byAuthorAll } = await import("../../public/js/stats/friends.js");
  assert.equal(sameNumberTitle("In 80 Tagen um die Welt", "Reise um die Erde in 80 Tagen"), true);
  assert.equal(sameNumberTitle("Harry Potter 2", "Harry Potter 3"), false, "single digits are volumes");
  assert.equal(sameNumberTitle("Band 12: Der Tod", "Band 12: Das Leben"), false, "only the word for volume in common");
  assert.equal(sameNumberTitle("20.000 Meilen unter dem Meer", "Reise um die Erde in 80 Tagen"), false);
  const mine = [{ id: "1", title: "Reise um die Erde in 80 Tagen", author: "Jules Verne", shelf: "read" }];
  assert.equal(findWork({ title: "In 80 Tagen um die Welt", author: "Jules Verne", year: 1873 }, byAuthorAll(mine))?.id, "1");
});

test("the next volume with the same DNA and the same first year is the translation you read", () => {
  // "Communion" came back as a next volume although it was read as "Lieben lernen", which has no number
  const mine = { known: true, axes: [2, 1, 3, 4, 3, 1, 1, 4], tags: ["sachbuch", "liebe", "nachdenklich", "inspirierend"] };
  const pool = { known: true, axes: [3, 1, 4, 3, 4, 1, 1, 4], tags: ["feministisch", "sachbuch", "gesellschaft", "liebe", "psychologie", "inspirierend"] };
  const byAuthor = readByAuthor([makeBook({ id: "ll", title: "Lieben lernen", author: "bell hooks", year: 2002, rating: 3, shelf: "read", dateRead: "2026-08-25" })]);
  const next = { title: "Communion", author: "bell hooks", source: "series", series_name: "Love Song to the Nation", series_number: 2, year: null };
  assert.ok(sameWorkByDna({ ...next, first_year: 2002 }, pool, byAuthor, { ll: mine }));
  assert.equal(sameWorkByDna({ ...next, first_year: 2004 }, pool, byAuthor, { ll: mine }), null);
  assert.equal(sameWorkByDna({ ...next, first_year: null }, pool, byAuthor, { ll: mine }), null);
});

test("a volume number of the AI does not count when its year contradicts Goodreads", () => {
  // the facts as they were: the AI took "Lieben lernen" (Communion) for "All About Love", volume 1 from 2000
  const own = makeBook({ id: "101", title: "Lieben lernen - Alles über Verbundenheit", author: "bell hooks", year: 2002, shelf: "read", dateRead: "2026-08-25" });
  const dna = { known: true, axes: [2, 1, 3, 4, 3, 1, 1, 4], tags: ["sachbuch", "liebe", "nachdenklich", "inspirierend"] };
  const pool = { known: true, axes: [3, 1, 4, 3, 4, 1, 1, 4], tags: ["feministisch", "sachbuch", "gesellschaft", "liebe", "psychologie", "inspirierend"] };
  const next = { title: "Communion", author: "bell hooks", source: "series", series_name: "Love Song to the Nation", series_number: 2, first_year: 2002 };
  const check = (year) => {
    setSeriesLookup((b) => (b.id === "101" ? { name: "Love Song to the Nation", n: 1, original: "All About Love: New Visions", year } : null));
    return sameWorkByDna(next, pool, readByAuthor([own]), { 101: dna });
  };
  try {
    assert.ok(check(2000));
    assert.equal(check(2002), null);   // two volumes of one year stay two books
  } finally { setSeriesLookup(null); }
});
