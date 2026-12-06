// Series: volumes, order, what comes next.
import assert from "node:assert/strict";
import { test } from "node:test";
import { cachedHardcover, communityTags, hardcoverLibrary, hardcoverTrending, matchHardcover } from "../../server/hardcover.js";
import { candidateKey } from "../../public/js/stats/recommend.js";
import { run } from "../../engine/compute.mjs";
import { importBooks } from "../../server/books.js";
import { makeBook } from "../../public/js/data/books.js";
import { fakeD1 } from "./fake_d1.mjs";

const jsonAnswer = (data) => ({ ok: true, status: 200, json: async () => data });

test("volumes per series with titles, shifted answers dropped, remembered", async () => {
  const { cachedSizes, parseSizes, sizeKey, ASKED_BEFORE } = await import("../../server/series_sizes.js");
  const answer = JSON.stringify([
    { n: 1, r: "Sams", f: true, b: [{ o: "Eine Woche voller Samstage", d: "" }, { o: "Am Samstag kam das Sams zurück", d: "" }] },
    { n: 2, r: "Falsch", f: true, b: [{ o: "A" }, { o: "B" }] },
    { n: 3, r: "Voyages Extraordinaires", f: true, b: [] },
  ]);
  assert.deepEqual(parseSizes(answer, ["Sams", "Eragon", "Voyages Extraordinaires"]), {
    1: { total: 2, finished: true, titles: [["Eine Woche voller Samstage", ""], ["Am Samstag kam das Sams zurück", ""]] },
    3: { total: 0, finished: true, titles: [] },
  });
  const env = { DB: fakeD1(), GEMINI_API_KEY: "x" };
  let calls = 0;
  const chatFn = async () => { calls += 1; return { text: '[{"n":1,"r":"Eragon","f":true,"b":[{"o":"Eragon","d":"Eragon – Das Vermächtnis der Drachenreiter"},{"o":"Eldest","d":"Eragon – Der Auftrag des Ältesten"}]}]' }; };
  const first = await cachedSizes(env, [{ name: "Eragon", author: "Christopher Paolini" }], { chatFn, now: ASKED_BEFORE + 1 });
  assert.equal(first.sizes[sizeKey("Eragon", "Christopher Paolini")].total, 2);
  const again = await cachedSizes(env, [{ name: "Eragon", author: "Christopher Paolini" }], { chatFn, now: ASKED_BEFORE + 1 });
  assert.equal(calls, 1);
  assert.deepEqual(again.sizes[sizeKey("Eragon", "Christopher Paolini")].titles[1], ["Eldest", "Eragon – Der Auftrag des Ältesten"]);
});

test("series without an answer do not hold up the queue, are asked singly at once and then again after 60 days", async () => {
  const { cachedSizes, sizeKey, ASKED_BEFORE: T } = await import("../../server/series_sizes.js");
  const env = { DB: fakeD1(), GEMINI_API_KEY: "x" };
  const series = [{ name: "Sams", author: "Paul Maar" }, { name: "Eragon", author: "Christopher Paolini" }];
  const asked = [];
  let reply = "kaputt";
  const chatFn = async (e, messages) => { asked.push(messages[1].content.split("\n").filter((l) => /^\d+\. /.test(l))); return { text: reply }; };
  const first = await cachedSizes(env, series, { chatFn, now: T });
  assert.equal(first.sizes[sizeKey("Sams", "Paul Maar")].total, -1, "ohne Antwort als unbekannt gemerkt");
  assert.equal(first.pending, 2, "aus einer Sammel-Anfrage: gleich einzeln nachfragen");
  await cachedSizes(env, series, { chatFn, now: T + 1000 });
  assert.deepEqual(asked[1], ["1. Sams – Paul Maar"], "einzeln");
  const soon = await cachedSizes(env, series, { chatFn, now: T + 2000 });
  assert.deepEqual(asked[2], ["1. Eragon – Christopher Paolini"]);
  await cachedSizes(env, series, { chatFn, now: T + 3000 });
  assert.equal(asked.length, 3, "nach der Einzel-Frage Ruhe");
  await cachedSizes(env, series, { chatFn, now: T + 4 * 24 * 3600 * 1000 });
  assert.equal(asked.length, 3, "ab 3.18 auch nach 4 Tagen noch Ruhe");
  reply = '[{"n":1,"r":"Sams","f":true,"b":[{"o":"Eine Woche voller Samstage"},{"o":"Am Samstag kam das Sams zurück"}]}]';
  const later = await cachedSizes(env, series, { chatFn, now: T + 61 * 24 * 3600 * 1000 });
  assert.deepEqual(asked[3], ["1. Sams – Paul Maar"]);
  assert.equal(later.sizes[sizeKey("Sams", "Paul Maar")].total, 2);
  assert.ok(soon);
});
