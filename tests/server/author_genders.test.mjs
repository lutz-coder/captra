// Gender of authors from Wikidata, without internet: Wikidata is faked.
import assert from "node:assert/strict";
import { test } from "node:test";

import { LOOKUPS_PER_CALL, cachedGenders, genderFromWikidata, genderQuery } from "../../server/author_genders.js";
import { fakeD1 } from "./fake_d1.mjs";

const E = (id) => ({ value: `http://www.wikidata.org/entity/${id}` });
const FEMALE = E("Q6581072");
const MALE = E("Q6581097");
const NONBINARY = E("Q48270");
const answer = (rows) => ({ results: { bindings: rows } });

test("a person: woman, man, non-binary; the best-known match wins", () => {
  assert.equal(genderFromWikidata(answer([{ item: E("Q1"), links: { value: "40" }, gender: FEMALE }, { item: E("Q2"), gender: MALE }])), "w");
  assert.equal(genderFromWikidata(answer([{ item: E("Q1"), gender: MALE }])), "m");
  assert.equal(genderFromWikidata(answer([{ item: E("Q1"), gender: NONBINARY }])), "d");
  assert.equal(genderFromWikidata(answer([{ item: E("Q1"), gender: E("Q1052281") }])), "w", "trans woman counts as woman");
  assert.equal(genderFromWikidata(answer([])), "");
});

test("unknown values (blank nodes) are ignored, two different values count as diverse", () => {
  const blank = { value: "http://www.wikidata.org/.well-known/genid/abc" };
  assert.equal(genderFromWikidata(answer([{ item: E("Q1"), gender: blank }])), "");
  assert.equal(genderFromWikidata(answer([{ item: E("Q1"), gender: FEMALE }, { item: E("Q1"), gender: NONBINARY }])), "d");
});

test("a shared pen name: members of different genders → mixed, all the same → that one", () => {
  const couple = answer([
    { item: E("Q10"), links: { value: "12" }, member: E("Q11"), memberGender: FEMALE },
    { item: E("Q10"), links: { value: "12" }, member: E("Q12"), memberGender: MALE },
  ]);
  assert.equal(genderFromWikidata(couple), "x");
  const sisters = answer([
    { item: E("Q20"), member: E("Q21"), memberGender: FEMALE },
    { item: E("Q20"), member: E("Q22"), memberGender: FEMALE },
  ]);
  assert.equal(genderFromWikidata(sisters), "w");
});

test("the query searches the name and leaves quotes out", () => {
  const q = genderQuery('Iny "Lorentz"');
  assert.ok(q.includes('mwapi:search "Iny  Lorentz"'));
  assert.ok(q.includes("wdt:P21") && q.includes("wdt:P527") && q.includes("wdt:P463"));
});

test("look up once per person, remember, the second time from the database", async () => {
  const db = fakeD1();
  let calls = 0;
  const fetchFn = async () => { calls++; return new Response(JSON.stringify(answer([{ item: E("Q1"), gender: FEMALE }]))); };
  const first = await cachedGenders({ DB: db }, ["Sally Rooney", "Sally  Rooney"], { fetchFn });
  assert.deepEqual(first, { genders: { "Sally Rooney": "w", "Sally  Rooney": "w" }, pending: 0 });
  const second = await cachedGenders({ DB: db }, ["Sally Rooney"], { fetchFn });
  assert.equal(second.genders["Sally Rooney"], "w");
  assert.equal(calls, 1);
});

test("a few per request; not found is remembered too, Wikidata down is not", async () => {
  const db = fakeD1();
  const names = Array.from({ length: LOOKUPS_PER_CALL + 5 }, (_, i) => `Autor ${i}`);
  const empty = async () => new Response(JSON.stringify(answer([])));
  const first = await cachedGenders({ DB: db }, names, { fetchFn: empty });
  assert.equal(Object.keys(first.genders).length, LOOKUPS_PER_CALL);
  assert.equal(first.genders["Autor 0"], "");
  assert.equal(first.pending, 5);
  const down = await cachedGenders({ DB: db }, names, { fetchFn: async () => new Response("", { status: 503 }) });
  assert.equal(Object.keys(down.genders).length, LOOKUPS_PER_CALL, "only the remembered ones");
  assert.equal(down.pending, 0, "Wikidata not reachable: stop asking for now");
});
