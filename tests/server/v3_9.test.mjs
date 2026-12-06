// Tests (server): series in the book DNA, tone of the reviews.
import assert from "node:assert/strict";
import { test } from "node:test";

import { dnaPrompt, parseDna } from "../../server/dna.js";
import { cachedTone, parseTone, plainText, toneKey } from "../../server/review_tone.js";
import { fakeD1 } from "./fake_d1.mjs";

test("book DNA: series and volume number, only when both are given", () => {
  assert.match(dnaPrompt([{ title: "X", author: "Y" }])[1].content, /"r" und "s"/);
  const dna = parseDna('[{"n":1,"k":1,"a":[3,3,3,3,3,3,3,3],"t":[],"r":"Das Reich der sieben Höfe","s":3},{"n":2,"k":1,"a":[3,3,3,3,3,3,3,3],"r":"","s":0}]', 2);
  assert.deepEqual(dna[1].series, { name: "Das Reich der sieben Höfe", n: 3 });
  assert.equal(dna[2].series, undefined);
});

test("reviews: checksum, HTML removed, reading the answer", () => {
  assert.equal(toneKey(4, "Toll"), toneKey(4, "Toll"));
  assert.notEqual(toneKey(4, "Toll"), toneKey(5, "Toll"));
  assert.equal(toneKey(4, "Toll").length, 16);
  assert.equal(plainText("Eins<br />meiner <i>liebsten</i> &amp; besten"), "Eins meiner liebsten & besten");
  assert.deepEqual(parseTone('Hier: [{"n":1,"t":2},{"n":2,"t":-5},{"n":9,"t":1}]', 2), { 1: 2, 2: -2 });
});

test("reviews: ask once, then from the table (without book and without text)", async () => {
  const env = { DB: fakeD1(), GROQ_API_KEY: "test" };
  let calls = 0;
  const chatFn = async (e, messages) => { calls++; assert.match(messages[1].content, /4 Sterne: "Eins meiner liebsten Bücher überhaupt"/); return { text: '[{"n":1,"w":"Eins meiner liebsten","t":2,"p":["figuren"],"k":[]}]' }; };   // with "w", "p", "k"
  const reviews = [{ id: "1", rating: 4, text: "Eins meiner liebsten Bücher überhaupt" }, { id: "2", rating: 3, text: "kurz" }];
  const first = await cachedTone(env, reviews, { chatFn });
  assert.deepEqual(first.tone, { 1: 2 });
  assert.equal(first.pending, 0);
  const second = await cachedTone(env, reviews, { chatFn });
  assert.deepEqual(second.tone, { 1: 2 });
  assert.equal(calls, 1);
  const { results } = await env.DB.prepare("SELECT * FROM review_notes").all();   // review_notes
  assert.equal(results.length, 1);
  assert.equal(results[0].key, toneKey(4, "Eins meiner liebsten Bücher überhaupt"));
});

test("reviews: without AI nothing comes, but no error", async () => {
  const result = await cachedTone({ DB: fakeD1() }, [{ id: "1", rating: 4, text: "Eins meiner liebsten Bücher überhaupt" }]);
  assert.deepEqual(result, { tone: {}, notes: {}, pending: 0, unavailable: true });
});

test("3.10: cover search: bilingual titles shortened, pool books again after 3 days", async () => {
  const { searchTitle, openlibraryQueryUrl } = await import("../../server/cover_sources.js");
  assert.equal(searchTitle("Der Hund der Baskervilles / The Hound of the Baskervilles"), "Der Hund der Baskervilles");
  assert.match(openlibraryQueryUrl("Der Medicus", "Noah Gordon"), /q=Der\+Medicus\+Gordon/);
  const { coverResponse } = await import("../../server/cover_cache.js");
  const db = fakeD1();
  const DAY = 86_400_000;
  const { cacheName } = await import("../../server/cover_sources.js");
  await db.prepare("INSERT OR REPLACE INTO covers (id, url, checked) VALUES (?1, ?2, ?3)").bind(cacheName("pool:der medicus|gordon"), "", 0).run();
  let asked = 0;
  const fetchFn = async () => { asked++; return new Response("", { status: 404 }); };
  const params = new URLSearchParams({ id: "pool:der medicus|gordon", title: "Der Medicus", author: "Noah Gordon" });
  await coverResponse(params, db, fetchFn, 2 * DAY);
  assert.equal(asked, 0);            // not yet after 2 days
  await coverResponse(params, db, fetchFn, 4 * DAY);
  assert.ok(asked > 0);              // searched again after 4 days
});
