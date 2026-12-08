// Reviews: tone of the text via the AI.
import assert from "node:assert/strict";
import { test } from "node:test";
import { cachedHardcover } from "../../server/hardcover.js";
import { parseNotes, cachedTone, parseTone, plainText, toneKey } from "../../server/review_tone.js";
import { fakeD1 } from "./fake_d1.mjs";
import { dnaPrompt, parseDna } from "../../server/dna.js";

test("reviews: praise and criticism, shifted answers are dropped", () => {
  const texts = ["Eins meiner liebsten Bücher, die Figuren!", "Hat mich leider nicht gepackt."];
  const text = JSON.stringify([
    { n: 1, w: "Eins meiner liebsten", t: 2, p: ["figuren", "sprache", "quatsch"], k: [] },
    { n: 2, w: "Eins meiner liebsten", t: -1, p: [], k: ["spannung"] },   // belongs to no. 1: dropped
  ]);
  const result = parseNotes(text, texts);
  assert.deepEqual(result[1], { t: 2, p: ["figuren", "sprache"], k: [] });
  assert.equal(result[2], undefined);
});

test("reviews: checksum, HTML removed, reading the answer", () => {
  assert.equal(toneKey(4, "Toll"), toneKey(4, "Toll"));
  assert.notEqual(toneKey(4, "Toll"), toneKey(5, "Toll"));
  assert.equal(toneKey(4, "Toll").length, 16);
  assert.equal(plainText("Eins<br />meiner <i>liebsten</i> &amp; besten"), "Eins meiner liebsten & besten");
  assert.equal(plainText("a<<i>br>b &amp;quot;"), "ab &quot;", "nested tags leave nothing behind");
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
