// Tests for the countries of the map, without internet: Wikidata and the AI are faked.
import assert from "node:assert/strict";
import { test } from "node:test";

import { cachedPlaces, countryFromWikidata, parsePlaces, placesPrompt } from "../../server/places.js";
import { fakeD1 } from "./fake_d1.mjs";

const database = () => fakeD1();   // creates all tables from server/schema.sql

// Wikidata-Antwort: Sally Rooney geboren in Irland
const rooney = { results: { bindings: [
  { item: { value: "Q1" }, birth: { value: "IE" }, citizen: { value: "IE" }, links: { value: "40" } },
  { item: { value: "Q2" }, birth: { value: "US" }, links: { value: "2" } },
] } };

test("Wikidata: country of birth of the best-known person, otherwise citizenship", () => {
  assert.equal(countryFromWikidata(rooney), "IE");
  assert.equal(countryFromWikidata({ results: { bindings: [{ item: { value: "Q9" }, citizen: { value: "AT" } }] } }), "AT");
  assert.equal(countryFromWikidata({ results: { bindings: [] } }), "");
});

test("reading the AI answer: only valid codes, at most two places, also with text around it", () => {
  const text = 'Hier: [{"n":1,"author":"ie","setting":["IE","GB","IT"]},{"n":2,"author":"Irland","setting":[]},{"n":9,"author":"US"}] fertig';
  assert.deepEqual(parsePlaces(text, 2), { 1: { author: "IE", setting: ["IE", "GB"] }, 2: { author: "", setting: [] } });
  assert.deepEqual(parsePlaces("keine Ahnung", 2), {});
  assert.ok(placesPrompt([{ title: "Normal People", author: "Sally Rooney" }])[1].content.includes('1. "Normal People" von Sally Rooney'));
});

test("look up, remember, and the second time from the database", async () => {
  const db = database();
  let wikidata = 0;
  let ai = 0;
  const fetchFn = async () => { wikidata++; return new Response(JSON.stringify(rooney)); };
  const chatFn = async () => { ai++; return { text: '[{"n":1,"author":"GB","setting":["IE"]}]' }; };
  const env = { DB: db, GROQ_API_KEY: "test" };
  const books = [{ id: "1", title: "Normal People", author: "Sally Rooney" }, { id: "1b", title: "Normal People (Hardcover)", author: "Sally Rooney" }];
  const first = await cachedPlaces(env, books, { fetchFn, chatFn });
  assert.deepEqual(first.places["1"], { author: "IE", setting: ["IE"] });   // Wikidata wins for the origin
  assert.deepEqual(first.places["1b"], first.places["1"]);                  // same book, asked only once
  assert.equal(first.pending, 0);
  const second = await cachedPlaces(env, books, { fetchFn, chatFn });
  assert.deepEqual(second.places["1"], { author: "IE", setting: ["IE"] });
  assert.equal(wikidata, 1);
  assert.equal(ai, 1);
});

test("without an AI key: only origin, setting again later", async () => {
  const db = database();
  const fetchFn = async () => new Response(JSON.stringify(rooney));
  const books = Array.from({ length: 20 }, (_, i) => ({ id: String(i), title: `Buch ${i}`, author: "Sally Rooney" }));
  const result = await cachedPlaces({ DB: db }, books, { fetchFn, chatFn: async () => { throw new Error("darf nicht"); } });
  assert.equal(result.places["0"].author, "IE");
  assert.deepEqual(result.places["0"].setting, []);
  assert.equal(result.pending, 8);   // 12 pro Anfrage
});
