// Tests (server): Cloudflare AI as the third reserve, a look at the book data.
import assert from "node:assert/strict";
import { test } from "node:test";

import { readStore, storeCounts, STORE_TABLES } from "../../server/book_store.js";
import { parseDna } from "../../server/dna.js";
import { ask, hasAi } from "../../server/llm.js";
import { fakeD1 } from "./fake_d1.mjs";

test("AI: without Gemini and Groq, Cloudflare AI answers", async () => {
  const calls = [];
  const env = { AI: { run: async (model) => { calls.push(model); return { response: "Hallo" }; } } };
  assert.ok(hasAi(env));
  const answer = await ask(env, [{ role: "user", content: "Hi" }]);
  assert.equal(answer.text, "Hallo");
  assert.equal(answer.provider, "cloudflare");
  assert.equal(calls.length, 1);
});

test("AI: if Groq fails, Cloudflare AI steps in; if all fail, every error is in the message", async () => {
  const fetchFn = async () => ({ ok: false, status: 500, text: async () => "kaputt", json: async () => ({}) });
  const env = { GROQ_API_KEY: "test", GROQ_MODEL: "m", AI: { run: async () => ({ response: "von Cloudflare" }) } };
  assert.equal((await ask(env, [{ role: "user", content: "Hi" }], { fetchFn })).text, "von Cloudflare");
  const broken = { GROQ_API_KEY: "test", GROQ_MODEL: "m", AI: { run: async () => { throw new Error("aus"); } } };
  await assert.rejects(ask(broken, [{ role: "user", content: "Hi" }], { fetchFn }), (error) => /Groq/.test(error.message) && /Cloudflare/.test(error.message));
});

test("book DNA: tags from 3.7 are recognised", () => {
  const dna = parseDna('[{"n":1,"k":1,"a":[3,4,2,3,2,1,1,3],"t":["krimi","dystopie","satire","mythen","schwere-themen","liebe"]}]', 1);
  assert.deepEqual(dna[1].tags, ["krimi", "dystopie", "satire", "mythen", "schwere-themen", "liebe"]);
});

test("stored book data: counting, searching, paging, only allowed tables", async () => {
  const db = fakeD1();
  for (let i = 0; i < 60; i++) {
    await db.prepare("INSERT INTO book_dna (key, dna, checked) VALUES (?, ?, ?)").bind(`buch ${String(i).padStart(2, "0")}|autorin`, '{"known":true}', 1).run();
  }
  await db.prepare("INSERT INTO book_dna (key, dna, checked) VALUES (?, ?, ?)").bind("circe|miller", '{"known":true}', 1).run();
  const counts = await storeCounts(db);
  assert.equal(counts.book_dna.count, 61);
  assert.equal(Object.keys(counts).length, Object.keys(STORE_TABLES).length);
  const first = await readStore(db, { table: "book_dna" });
  assert.equal(first.total, 61);
  assert.equal(first.rows.length, 50);
  assert.equal((await readStore(db, { table: "book_dna", offset: 50 })).rows.length, 11);
  const found = await readStore(db, { table: "book_dna", q: "Circe" });
  assert.equal(found.total, 1);
  assert.equal(found.rows[0].key, "circe|miller");
  assert.equal(await readStore(db, { table: "entries" }), null);   // not the settings and the book list
  assert.equal(await readStore(db, { table: "books; DROP TABLE covers" }), null);
});
