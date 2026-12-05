// Tests: translations in the pool, series from the AI, stricter Stapel-Check, axis for "Insgesamt".
import assert from "node:assert/strict";
import { test } from "node:test";

import { makeBook } from "../../public/js/data/books.js";
import { readByAuthor, sameWorkByDna } from "../../public/js/stats/recommend.js";
import { seriesGate, seriesOf, setSeriesLookup } from "../../public/js/stats/series.js";
import { cachedSeries, parseSeries } from "../../server/series_check.js";

const read = (title, author, rating) => makeBook({ id: title, title, author, rating, shelf: "read", dateRead: "2020-01-01" });

test("Übersetzung aus dem Pool: ähnliche, aber nicht gleiche DNA, Jahr fehlt → dasselbe Buch", () => {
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

test("Reihe von der KI: Biss zur Mittagsstunde ist Band 2, Twilight mit 2 Sternen → bleibt draußen; ab 3 Sternen ja", () => {
  setSeriesLookup((b) => (b.title === "Biss zur Mittagsstunde" ? { name: "The Twilight Saga", n: 2 } : null));
  const candidate = { title: "Biss zur Mittagsstunde", author: "Stephenie Meyer" };
  assert.deepEqual(seriesOf(candidate), { name: "The Twilight Saga", n: 2 });
  assert.equal(seriesGate(candidate, null, [read("Twilight (The Twilight Saga, #1)", "Stephenie Meyer", 2)]).ok, false);
  const ok = seriesGate(candidate, null, [read("Twilight (The Twilight Saga, #1)", "Stephenie Meyer", 3)]);
  assert.equal(ok.ok, true);
  assert.equal(ok.liked, false);
  assert.equal(seriesGate(candidate, null, [read("Twilight (The Twilight Saga, #1)", "Stephenie Meyer", 4)]).liked, true);
  setSeriesLookup(null);
});

test("Reihen-Antwort der KI lesen und merken", async () => {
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

test("3.10.2: Originaltitel von der KI erkennt die Übersetzung, egal welches Jahr", async () => {
  const { findWork } = await import("../../public/js/stats/recommend.js");
  setSeriesLookup((b) => ({ "Ein wenig Leben": { name: "", n: 0, original: "A Little Life" } })[b.title] || null);
  const mine = readByAuthor([makeBook({ id: "ewl", title: "Ein wenig Leben", author: "Hanya Yanagihara", year: 2015, shelf: "currently-reading" })]);
  assert.ok(findWork({ title: "A Little Life", author: "Hanya Yanagihara", year: 2016 }, mine));
  assert.equal(findWork({ title: "To Paradise", author: "Hanya Yanagihara", year: 2022 }, mine), null);
  setSeriesLookup(null);
});

