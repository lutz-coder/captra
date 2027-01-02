// "neu laden" in the book window: one person anew from Wikidata, without internet (Wikidata is faked).
import assert from "node:assert/strict";
import { test } from "node:test";
import { lookUpAgain } from "../../server/author_again.js";
import { cachedGenders } from "../../server/author_genders.js";
import { cachedPlaces } from "../../server/places.js";
import { fakeD1 } from "./fake_d1.mjs";

const entity = (id) => ({ value: `http://www.wikidata.org/entity/${id}` });
const wikidata = (gender, country) => async () => new Response(JSON.stringify({ results: { bindings: [
  { item: entity("Q1"), gender: entity(gender), ...(country ? { birth: { value: country } } : {}) }] } }));
const MAN = "Q6581097";
const NONBINARY = "Q48270";
const book = { id: "1", title: "Normal People", author: "Sally Rooney" };
const chatFn = async () => ({ text: '[{"n":1,"author":"GB","setting":["IE"]}]' });

test("a correction on Wikidata replaces what was remembered, for the person and the books", async () => {
  const env = { DB: fakeD1(), GROQ_API_KEY: "test" };
  await cachedGenders(env, [book.author], { fetchFn: wikidata(MAN, "GB") });
  await cachedPlaces(env, [book], { fetchFn: wikidata(MAN, "GB"), chatFn });
  const found = await lookUpAgain(env.DB, book.author, [book.title], { fetchFn: wikidata(NONBINARY, "IE") });
  assert.deepEqual(found, { gender: "d", country: "IE" });
  const never = async () => { throw new Error("must come from the database"); };
  assert.equal((await cachedGenders(env, [book.author], { fetchFn: never })).genders[book.author], "d");
  assert.deepEqual((await cachedPlaces(env, [book], { fetchFn: never, chatFn: never })).places["1"], { author: "IE", setting: ["IE"] });
});

test("no country there: the one from the AI stays; not reachable: nothing changes", async () => {
  const env = { DB: fakeD1(), GROQ_API_KEY: "test" };
  await cachedPlaces(env, [book], { fetchFn: wikidata(MAN), chatFn });
  await lookUpAgain(env.DB, book.author, [book.title], { fetchFn: wikidata(MAN) });
  assert.equal(await lookUpAgain(env.DB, book.author, [book.title], { fetchFn: async () => new Response("", { status: 503 }) }), null);
  assert.equal((await cachedPlaces(env, [book], { chatFn })).places["1"].author, "GB");
});
