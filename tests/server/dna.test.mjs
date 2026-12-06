// Book DNA: reading axes and tags.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readStore, storeCounts, STORE_TABLES } from "../../server/book_store.js";
import { parseDna, AXES, cachedDna, dnaPrompt, TAGS } from "../../server/dna.js";
import { ask, hasAi } from "../../server/llm.js";
import { fakeD1 } from "./fake_d1.mjs";
import { cachedTone, parseTone, plainText, toneKey } from "../../server/review_tone.js";

const DAY = 24 * 3600 * 1000;

test("book DNA: newer tags are recognised", () => {
  const dna = parseDna('[{"n":1,"k":1,"a":[3,4,2,3,2,1,1,3],"t":["krimi","dystopie","satire","mythen","schwere-themen","liebe"]}]', 1);
  assert.deepEqual(dna[1].tags, ["krimi", "dystopie", "satire", "mythen", "schwere-themen", "liebe"]);
});

test("book DNA: eight axes with language, new tags, seven axes no longer count as a valid answer", () => {
  assert.equal(AXES.length, 8);
  assert.equal(AXES[7][0], "language");
  for (const tag of ["emotional", "nachdenklich", "geheimnisvoll", "inspirierend", "abenteuerlich", "magischer-realismus", "mehrere-perspektiven", "ungewoehnliche-form"]) {
    assert.ok(TAGS.includes(tag), tag);
  }
  assert.match(dnaPrompt([{ title: "X", author: "Y" }])[1].content, /8 Zahlen/);
  const dna = parseDna('[{"n":1,"k":1,"a":[3,3,3,3,3,3,3,5],"t":["emotional","mehrere-perspektiven"]},{"n":2,"k":1,"a":[3,3,3,3,3,3,3]}]', 2);
  assert.deepEqual(dna[1].tags, ["emotional", "mehrere-perspektiven"]);
  assert.equal(dna[1].axes[7], 5);
  assert.equal(dna[2].known, false);
});

test("book DNA: old DNA (seven axes) counts, is asked again after a few days and not replaced by 'do not know'", async () => {
  const env = { DB: fakeD1(), GROQ_API_KEY: "test" };
  const now = Date.now();
  const old = { known: true, axes: [3, 2, 4, 4, 2, 1, 1], tags: ["familie"] };
  await env.DB.prepare("INSERT INTO book_dna (key, dna, checked) VALUES (?, ?, ?)").bind("anton und alma|vowinckel", JSON.stringify(old), now - DAY).run();
  const books = [{ id: "1", title: "Anton und Alma", author: "Dana Vowinckel" }];
  let calls = 0;
  const unsure = async () => { calls++; return { text: '[{"n":1,"k":0,"a":[]}]' }; };
  // freshly entered: old DNA back, no AI question
  const fresh = await cachedDna(env, books, { chatFn: unsure, now });
  assert.deepEqual(fresh.dna["1"], old);
  assert.equal(calls, 0);
  // after five days: ask again; the AI does not know, the old DNA stays
  const later = await cachedDna(env, books, { chatFn: unsure, now: now + 5 * DAY });
  assert.equal(calls, 1);
  assert.deepEqual(later.dna["1"], old);
  // with eight axes: now the new one counts
  const sure = async () => ({ text: '[{"n":1,"k":1,"a":[3,2,4,4,2,1,1,4],"t":["familie","emotional"]}]' });
  const updated = await cachedDna(env, books, { chatFn: sure, now: now + 10 * DAY });
  assert.equal(updated.dna["1"].axes.length, 8);
});

test("SQL for language and moods: only adds to DNA with seven axes, loading it twice does no harm", async () => {
  const { readFileSync } = await import("node:fs");
  const file = new URL("./fixtures/language_sample.sql", import.meta.url);
  const db = fakeD1();
  await db.prepare("INSERT INTO book_dna (key, dna, checked) VALUES (?, ?, ?)").bind("a|b", JSON.stringify({ known: true, axes: [3, 3, 3, 3, 3, 3, 3], tags: ["liebe"] }), 1).run();
  await db.prepare("INSERT INTO book_dna (key, dna, checked) VALUES (?, ?, ?)").bind("c|d", JSON.stringify({ known: false, axes: [], tags: [] }), 1).run();
  const sql = readFileSync(file, "utf8");
  for (let i = 0; i < 2; i++) for (const line of sql.split("\n").filter((l) => l.startsWith("UPDATE"))) await db.prepare(line.replace(/; --.*$/, "")).run();
  const a = JSON.parse((await db.prepare("SELECT dna FROM book_dna WHERE key = 'a|b'").first()).dna);
  assert.deepEqual(a, { known: true, axes: [3, 3, 3, 3, 3, 3, 3, 4], tags: ["liebe", "emotional"] });
  const c = JSON.parse((await db.prepare("SELECT dna FROM book_dna WHERE key = 'c|d'").first()).dna);
  assert.deepEqual(c.axes, []);
});

test("book DNA: series and volume number, only when both are given", () => {
  assert.match(dnaPrompt([{ title: "X", author: "Y" }])[1].content, /"r" und "s"/);
  const dna = parseDna('[{"n":1,"k":1,"a":[3,3,3,3,3,3,3,3],"t":[],"r":"Das Reich der sieben Höfe","s":3},{"n":2,"k":1,"a":[3,3,3,3,3,3,3,3],"r":"","s":0}]', 2);
  assert.deepEqual(dna[1].series, { name: "Das Reich der sieben Höfe", n: 3 });
  assert.equal(dna[2].series, undefined);
});
