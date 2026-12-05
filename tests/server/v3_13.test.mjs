// Tests (server): praise and criticism from reviews (with a check whether the answer is shifted)
// and Hardcover search with the original title.
import assert from "node:assert/strict";
import { test } from "node:test";

import { cachedHardcover } from "../../server/hardcover.js";
import { parseNotes } from "../../server/review_tone.js";
import { fakeD1 } from "./fake_d1.mjs";

test("Rezensionen: Lob und Kritik, verrutschte Antworten fallen raus", () => {
  const texts = ["Eins meiner liebsten Bücher, die Figuren!", "Hat mich leider nicht gepackt."];
  const text = JSON.stringify([
    { n: 1, w: "Eins meiner liebsten", t: 2, p: ["figuren", "sprache", "quatsch"], k: [] },
    { n: 2, w: "Eins meiner liebsten", t: -1, p: [], k: ["spannung"] },   // belongs to no. 1: dropped
  ]);
  const result = parseNotes(text, texts);
  assert.deepEqual(result[1], { t: 2, p: ["figuren", "sprache"], k: [] });
  assert.equal(result[2], undefined);
});

test("Hardcover: nicht gefunden, dann mit Originaltitel gesucht, auch nachträglich", async () => {
  const asked = [];
  const answer = (data) => ({ ok: true, status: 200, json: async () => data });
  const fetchFn = async (url, init) => {
    const { variables } = JSON.parse(init.body);
    asked.push(variables.q);
    const hits = variables.q.startsWith("A Little Life")
      ? [{ document: { title: "A Little Life", author_names: ["Hanya Yanagihara"], rating: 4.3, ratings_count: 900 } }] : [];
    return answer({ data: { search: { results: { hits } } } });
  };
  const env = { DB: fakeD1(), HARDCOVER_TOKEN: "geheim" };
  const book = { key: "k1", title: "Ein wenig Leben", author: "Hanya Yanagihara" };
  const first = await cachedHardcover(env, [book], { fetchFn });
  assert.equal(first.info.k1, null);
  assert.equal(asked.length, 1);
  // later the app knows the original title: right away again, not only after 14 days
  const second = await cachedHardcover(env, [{ ...book, original: "A Little Life" }], { fetchFn });
  assert.equal(second.info.k1.rating, 4.3);
  assert.equal(asked.length, 2, "ab 3.13.2 zuerst mit dem Original, genug Bewertungen: kein zweiter Versuch");
  assert.ok(asked[1].startsWith("A Little Life"));
  const third = await cachedHardcover(env, [{ ...book, original: "A Little Life" }], { fetchFn });
  assert.equal(asked.length, 2, "gefunden: gemerkt");
  assert.equal(third.info.k1.rating, 4.3);
});

test("3.13.2: Originaltitel zuerst, unter passenden Treffern der mit den meisten Bewertungen", async () => {
  const asked = [];
  const answer = (data) => ({ ok: true, status: 200, json: async () => data });
  const doc = (title, rating, ratings) => ({ document: { title, author_names: ["Alexandre Dumas"], rating, ratings_count: ratings } });
  const fetchFn = async (url, init) => {
    const { variables } = JSON.parse(init.body);
    asked.push(variables.q);
    const hits = variables.q.startsWith("The Three Musketeers")
      ? [doc("The Three Musketeers", 4.5, 3), doc("The Three Musketeers", 4.0, 664)]
      : [doc("Die drei Musketiere", 4.5, 3)];
    return answer({ data: { search: { results: { hits } } } });
  };
  const env = { DB: fakeD1(), HARDCOVER_TOKEN: "geheim" };
  // already stored: the small German entry, searched without the original title
  const book = { key: "m1", title: "Die drei Musketiere", author: "Alexandre Dumas" };
  const old = await cachedHardcover(env, [book], { fetchFn });
  assert.equal(old.info.m1.ratings, 3);
  // now with the original title: searched again, the big entry wins
  const now = await cachedHardcover(env, [{ ...book, original: "The Three Musketeers" }], { fetchFn });
  assert.ok(asked[1].startsWith("The Three Musketeers"));
  assert.equal(now.info.m1.ratings, 664);
  assert.equal(now.info.m1.rating, 4);
  assert.equal(asked.length, 2);
});
