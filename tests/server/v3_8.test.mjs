// Tests (server): language axis, new tags, old DNA with seven axes.
import assert from "node:assert/strict";
import { test } from "node:test";

import { AXES, cachedDna, dnaPrompt, parseDna, TAGS } from "../../server/dna.js";
import { fakeD1 } from "./fake_d1.mjs";

const DAY = 24 * 3600 * 1000;

test("Buch-DNA: acht Achsen mit Sprache, neue Schlagwörter, sieben Achsen gelten nicht mehr als gültige Antwort", () => {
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

test("Buch-DNA: alte DNA (sieben Achsen) zählt, wird nach ein paar Tagen neu gefragt und nicht durch 'weiß nicht' ersetzt", async () => {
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

test("SQL für Sprache und Stimmungen: ergänzt nur DNA mit sieben Achsen, zweimal einlesen schadet nicht", async () => {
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
