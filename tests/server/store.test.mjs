// Tests for the sync between devices (server side).
import assert from "node:assert/strict";
import { test } from "node:test";

import { checkChange, PART_SIZE, readEntries, writeEntries } from "../../server/store.js";
import { fakeD1 } from "./fake_d1.mjs";

test("saving and reading back", async () => {
  const db = fakeD1();
  await writeEntries(db, [{ key: "p:a:goodreads_settings", value: '{"goal": 150}', t: 100 }], 1000);
  assert.deepEqual(await readEntries(db, 0), { "p:a:goodreads_settings": { v: '{"goal": 150}', t: 100 } });
});

test("only what is new since the last fetch", async () => {
  const db = fakeD1();
  await writeEntries(db, [{ key: "a", value: "1", t: 10 }], 1000);
  await writeEntries(db, [{ key: "b", value: "2", t: 20 }], 2000);
  assert.deepEqual(Object.keys(await readEntries(db, 1500)), ["b"]);
});

test("the newer change wins", async () => {
  const db = fakeD1();
  await writeEntries(db, [{ key: "a", value: "neu", t: 200 }], 1000);
  const result = await writeEntries(db, [{ key: "a", value: "alt", t: 100 }], 2000);
  assert.deepEqual(result, { applied: [], older: ["a"], conflicts: {} });
  assert.equal((await readEntries(db))["a"].v, "neu");
});

test("large values (the CSV) are split and put back together", async () => {
  const db = fakeD1();
  const csv = "Ä".repeat(PART_SIZE * 2 + 17);
  await writeEntries(db, [{ key: "p:a:goodreads_csv", value: csv, t: 1 }], 1000);
  const { results } = await db.prepare("SELECT COUNT(*) AS n FROM entries").all();
  assert.equal(results[0].n, 3);
  assert.equal((await readEntries(db))["p:a:goodreads_csv"].v, csv);
  await writeEntries(db, [{ key: "p:a:goodreads_csv", value: "kurz", t: 2 }], 2000);
  assert.equal((await readEntries(db))["p:a:goodreads_csv"].v, "kurz");
});

test("deleting reaches the other devices", async () => {
  const db = fakeD1();
  await writeEntries(db, [{ key: "a", value: "x", t: 1 }], 1000);
  await writeEntries(db, [{ key: "a", value: null, t: 2 }], 2000);
  assert.deepEqual(await readEntries(db, 1500), { a: { v: null, t: 2 } });
});

test("invalid changes are refused", () => {
  assert.equal(checkChange({ key: "a", value: "x", t: 1 }), "");
  assert.ok(checkChange({ key: "", value: "x", t: 1 }));
  assert.ok(checkChange({ key: "a", value: 5, t: 1 }));
  assert.ok(checkChange({ key: "a", value: "x", t: -1 }));
  assert.ok(checkChange({ key: "x".repeat(300), value: "x", t: 1 }));
});

test("a change with a base goes through only while the entry is still at that state, otherwise the current state comes back", async () => {
  const db = fakeD1();
  await writeEntries(db, [{ key: "s", value: '{"a":1}', t: 100 }], 1000);
  const stale = await writeEntries(db, [{ key: "s", value: '{"a":2}', t: 300, base: 50 }], 2000);
  assert.deepEqual(stale, { applied: [], older: [], conflicts: { s: { v: '{"a":1}', t: 100 } } });
  const fresh = await writeEntries(db, [{ key: "s", value: '{"a":2}', t: 90, base: 100 }], 3000);   // clock behind, but knows the state
  assert.deepEqual(fresh.applied, ["s"]);
});
