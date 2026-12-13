// Volumes of a series from Hardcover before the AI's list (server/hardcover_series.js, series_sizes.js)
import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeD1 } from "./fake_d1.mjs";
import { hardcoverSeriesStep, mergeVolumes, pickSeries, readSeriesHardcover, volumesOf } from "../../server/hardcover_series.js";
import { cachedSizes, sizeKey } from "../../server/series_sizes.js";
import { MOST_READ_TOPIC, seedHardcoverMostRead } from "../../server/works.js";

const search = (docs) => ({ search: { results: { hits: docs.map((document) => ({ document })) } } });
const PIPPI_HC = { id: 7, name: "Pippi Longstocking", author_name: "Astrid Lindgren", readers_count: 900, books: ["Pippi Longstocking", "Pippi Goes on Board"] };
const PIPPI_BOOKS = { series: [{ id: 7, name: "Pippi Longstocking", is_completed: true, book_series: [
  { position: 1, book: { title: "Pippi Longstocking" } }, { position: 1.5, book: { title: "Pippi's Christmas" } },
  { position: 2, book: { title: "Pippi Goes on Board" } }, { position: 3, book: { title: "Pippi in the South Seas" } }] }] };

test("Hardcover series: the right hit (same author, name or known volumes), main volumes only", () => {
  const other = { id: 9, name: "Pippi Longstocking", author_name: "Someone Else", readers_count: 5000 };
  assert.equal(pickSeries(search([other, PIPPI_HC]), "Pippi Långstrump", "Astrid Lindgren", ["Pippi Goes on Board"]).id, 7);
  assert.equal(pickSeries(search([other]), "Pippi Långstrump", "Astrid Lindgren"), null, "other author");
  assert.equal(pickSeries(search([{ ...PIPPI_HC, name: "Bullerbü", books: [] }]), "Pippi Långstrump", "Astrid Lindgren"), null, "neither name nor volumes fit");
  const v = volumesOf(PIPPI_BOOKS.series[0]);
  assert.equal(v.total, 3);
  assert.deepEqual(v.titles.map((t) => t[0]), ["Pippi Longstocking", "Pippi Goes on Board", "Pippi in the South Seas"]);
  assert.equal(v.finished, true);
  assert.equal(volumesOf({ book_series: [{ position: 1, book: { title: "Only" } }] }), null, "one volume is no list");
});

test("Hardcover series: its volumes count first, the AI's German title only where it is the same book, disagreements named", () => {
  const ai = { total: 4, finished: true, titles: [["Pippi Långstrump", "Pippi Langstrumpf"], ["Pippi Goes on Board", "Pippi geht in den Urlaub"],
    ["Pippi Långstrump i Söderhavet", "Pippi in Taka-Tuka-Land"], ["Pippi Extra", "Pippi Extra"]] };
  const hc = volumesOf(PIPPI_BOOKS.series[0]);
  const merged = mergeVolumes(ai, hc);
  assert.equal(merged.total, 3);
  assert.equal(merged.source, "hardcover");
  assert.deepEqual(merged.titles[1], ["Pippi Goes on Board", "Pippi geht in den Urlaub"], "same original: German kept");
  assert.deepEqual(merged.titles[0], ["Pippi Longstocking", "", "Pippi Långstrump", "Pippi Langstrumpf"], "other title: German dropped, kept for matching");
  assert.match(merged.disagree, /KI 4 Bände, Hardcover 3/);
  assert.match(merged.disagree, /Band 1 KI „Pippi Långstrump“, Hardcover „Pippi Longstocking“/);
  // same number of volumes: the numbers line up, the German titles stay
  const three = { ...ai, total: 3, titles: ai.titles.slice(0, 3) };
  assert.equal(mergeVolumes(three, hc).titles[0][1], "Pippi Langstrumpf");
  // the AI says "no real series": stays so; no Hardcover answer: the AI's list
  assert.equal(mergeVolumes({ total: 0, finished: false, titles: [] }, hc).total, 0);
  assert.equal(mergeVolumes(ai, { none: true }), ai);
  assert.equal(mergeVolumes(undefined, hc).total, 3, "AI not asked yet");
});

function hardcoverFetch(calls) {
  return async (url, init) => {
    const { query } = JSON.parse(init.body);
    calls.push(query.includes("SeriesSearch") ? "search" : "books");
    const data = query.includes("SeriesSearch") ? search([PIPPI_HC]) : PIPPI_BOOKS;
    return new Response(JSON.stringify({ data }), { headers: { "content-type": "application/json" } });
  };
}

test("Hardcover series step: asks a few series per run, remembers, cachedSizes uses the list", async () => {
  const db = fakeD1();
  const env = { DB: db, HARDCOVER_TOKEN: "x" };
  const calls = [];
  const series = [{ name: "Pippi Långstrump", author: "Astrid Lindgren", hints: ["Pippi Goes on Board"] }, { name: "Andere Reihe", author: "Astrid Lindgren" }];
  const r = await hardcoverSeriesStep(env, series, { now: 1000, max: 1, fetchFn: hardcoverFetch(calls), wait: async () => {} });
  assert.deepEqual(r, { asked: 1, found: 1, pending: 1 });
  assert.deepEqual(calls, ["search", "books"]);
  const key = sizeKey("Pippi Långstrump", "Astrid Lindgren");
  assert.equal((await readSeriesHardcover(db, [key]))[key].total, 3);
  // remembered: not asked again, the next series gets its turn
  calls.length = 0;
  await hardcoverSeriesStep(env, series, { now: 2000, max: 1, fetchFn: hardcoverFetch(calls), wait: async () => {} });
  assert.deepEqual(calls, ["search", "search"], "no fitting series: searched with the author too, then given up");
  assert.equal((await readSeriesHardcover(db, [sizeKey("Andere Reihe", "Astrid Lindgren")]))[sizeKey("Andere Reihe", "Astrid Lindgren")].none, true);
  // the AI's old answer + Hardcover → the merged list (no AI configured: nothing asked)
  await db.prepare("INSERT INTO series_volumes (key, total, finished, titles, checked) VALUES (?, ?, ?, ?, ?)")
    .bind(key, 4, 1, JSON.stringify([["Pippi Långstrump", "Pippi Langstrumpf"]]), Date.now()).run();
  const { sizes } = await cachedSizes({ DB: db }, [{ name: "Pippi Långstrump", author: "Astrid Lindgren" }]);
  assert.equal(sizes[key].total, 3);
  assert.match(sizes[key].disagree, /KI 4 Bände/);
});

test("stock: the most read Hardcover books, a page per night, then from the start again", async () => {
  const db = fakeD1();
  const book = (id, title) => ({ id, title, rating: 4.1, ratings_count: 500, users_count: 900, release_year: 1990, contributions: [{ author: { name: `Autor ${id}` } }] });
  const offsets = [];
  const fetchFn = async (url, init) => {
    const { variables } = JSON.parse(init.body);
    offsets.push(variables.offset);
    const books = variables.offset === 0 ? [book(1, "Eins"), book(2, "Zwei")] : [book(3, "Drei")];
    return new Response(JSON.stringify({ data: { books } }), { headers: { "content-type": "application/json" } });
  };
  const env = { DB: db, HARDCOVER_TOKEN: "x" };
  const { ensureTables } = await import("../../server/works.js");
  await ensureTables(db);
  const first = await seedHardcoverMostRead(env, { now: 1, fetchFn, perNight: 2 });
  assert.deepEqual([first.named, first.added, first.from], [2, 2, 1]);
  const second = await seedHardcoverMostRead(env, { now: 2, fetchFn, perNight: 2 });
  assert.deepEqual([second.added, second.from], [1, 3]);
  assert.equal((await db.prepare("SELECT asked FROM catalog_topics WHERE topic = ?").bind(MOST_READ_TOPIC).first()).asked, 0, "end of the list: again from the start");
  assert.deepEqual(offsets, [0, 2]);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM catalog WHERE source = 'Vorrat: Meistgelesen (Hardcover)'").first()).n, 3);
});
