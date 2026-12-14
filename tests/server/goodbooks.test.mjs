// goodbooks-10k: "Leser:innen mochten auch" (server/goodbooks.js) and the stock it fills.
import assert from "node:assert/strict";
import { test } from "node:test";
import { addGoodbooksStock, NEIGHBOURS_SOURCE, ownBooks, POPULAR_SOURCE, readersOf } from "../../server/goodbooks.js";
import { fakeD1 } from "./fake_d1.mjs";

async function withGoodbooks(rows) {
  const db = fakeD1();
  for (const r of rows) {
    await db.prepare("INSERT INTO goodbooks (key, alt, title, author, year, ratings, similar, stocked) VALUES (?, ?, ?, ?, ?, ?, ?, 0)")
      .bind(r.key, r.alt || "", r.title, r.author, r.year || 0, r.ratings || 0, JSON.stringify(r.similar || [])).run();
  }
  return db;
}

const ROWS = [
  { key: "thelittleprince|saint-exupéry", alt: "lepetitprince|saint-exupéry", title: "The Little Prince", author: "Antoine de Saint-Exupéry", ratings: 900,
    similar: [["demian|hesse", 0.2], ["thestranger|camus", 0.1]] },
  { key: "steppenwolf|hesse", title: "Steppenwolf", author: "Hermann Hesse", ratings: 500, similar: [["thestranger|camus", 0.3]] },
  { key: "demian|hesse", title: "Demian", author: "Hermann Hesse", year: 1919, ratings: 400 },
  { key: "thestranger|camus", title: "The Stranger", author: "Albert Camus", year: 1942, ratings: 800 },
  { key: "dune|herbert", title: "Dune", author: "Frank Herbert", year: 1965, ratings: 1000 },
];

test("your book is found by its other titles (brief), liked books bring their neighbours", async () => {
  const db = await withGoodbooks(ROWS);
  const own = ownBooks([
    { title: "Der kleine Prinz", author: "Antoine de Saint-Exupéry", stars: 5 },
    { title: "Steppenwolf", author: "Hermann Hesse", stars: 3 },   // not liked: found, but brings nothing
  ], (b) => (b.title === "Der kleine Prinz" ? ["Le Petit Prince"] : []));
  const r = await readersOf(db, own);
  assert.equal(r.liked, 1);
  assert.equal(r.matched, 1);
  assert.deepEqual(r.books["derkleineprinz|saint-exupéry"], { as: "thelittleprince|saint-exupéry", near: [["demian|hesse", 0.2], ["thestranger|camus", 0.1]] });
  assert.ok(r.books["steppenwolf|hesse"]);
  assert.deepEqual(r.readers["demian|hesse"], { score: 0.4, because: ["Der kleine Prinz"] });   // 5 ★ count double
});

test("without the table loaded nothing breaks", async () => {
  const db = fakeD1();
  const r = await readersOf(db, ownBooks([{ title: "Dune", author: "Frank Herbert", stars: 5 }]));
  assert.deepEqual(r.readers, {});
  assert.deepEqual(await addGoodbooksStock(db, [r.readers]), { missing: true });
});

test("the stock gets the neighbours first, then the most rated, each book only once", async () => {
  const db = await withGoodbooks(ROWS);
  const readers = [{ "demian|hesse": { score: 0.4 }, "thestranger|camus": { score: 0.1 } }, { "thestranger|camus": { score: 0.5 } }];
  const first = await addGoodbooksStock(db, readers, { now: 1, max: 1, popular: 1 });
  assert.deepEqual(first, { added: 1, popular: 1, open: 1 });
  const { results } = await db.prepare("SELECT key, source FROM catalog ORDER BY key").all();
  assert.deepEqual(results.map((r) => [r.key, r.source]), [["dune|herbert", POPULAR_SOURCE], ["thestranger|camus", NEIGHBOURS_SOURCE]]);
  const second = await addGoodbooksStock(db, readers, { now: 2, max: 5, popular: 0 });
  assert.equal(second.added, 1);   // only Demian is left
  const again = await addGoodbooksStock(db, readers, { now: 3, max: 5, popular: 0 });
  assert.equal(again.added, 0);
});
