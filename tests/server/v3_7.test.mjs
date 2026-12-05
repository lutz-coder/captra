// Tests (server): Cloudflare AI as the third reserve, a look at the book data.
import assert from "node:assert/strict";
import { test } from "node:test";

import { readStore, storeCounts, STORE_TABLES } from "../../server/book_store.js";
import { parseDna } from "../../server/dna.js";
import { ask, hasAi } from "../../server/llm.js";
import { fakeD1 } from "./fake_d1.mjs";

test("KI: ohne Gemini und Groq antwortet Cloudflare-KI", async () => {
  const calls = [];
  const env = { AI: { run: async (model) => { calls.push(model); return { response: "Hallo" }; } } };
  assert.ok(hasAi(env));
  const answer = await ask(env, [{ role: "user", content: "Hi" }]);
  assert.equal(answer.text, "Hallo");
  assert.equal(answer.provider, "cloudflare");
  assert.equal(calls.length, 1);
});

test("KI: streikt Groq, springt Cloudflare-KI ein; streiken alle, stehen alle Fehler in der Meldung", async () => {
  const fetchFn = async () => ({ ok: false, status: 500, text: async () => "kaputt", json: async () => ({}) });
  const env = { GROQ_API_KEY: "test", GROQ_MODEL: "m", AI: { run: async () => ({ response: "von Cloudflare" }) } };
  assert.equal((await ask(env, [{ role: "user", content: "Hi" }], { fetchFn })).text, "von Cloudflare");
  const broken = { GROQ_API_KEY: "test", GROQ_MODEL: "m", AI: { run: async () => { throw new Error("aus"); } } };
  await assert.rejects(ask(broken, [{ role: "user", content: "Hi" }], { fetchFn }), (error) => /Groq/.test(error.message) && /Cloudflare/.test(error.message));
});

test("Buch-DNA: Schlagwörter von 3.7 werden erkannt", () => {
  const dna = parseDna('[{"n":1,"k":1,"a":[3,4,2,3,2,1,1,3],"t":["krimi","dystopie","satire","mythen","schwere-themen","liebe"]}]', 1);
  assert.deepEqual(dna[1].tags, ["krimi", "dystopie", "satire", "mythen", "schwere-themen", "liebe"]);
});

test("Gespeicherte Buchdaten: zählen, suchen, blättern, nur erlaubte Tabellen", async () => {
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
