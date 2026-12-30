// Which parts of captra are used (server/usage.js): totals only
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkRoute } from "../../server/permissions.js";
import { MAX_COUNT, addCounts, cleanCounts, readCounts } from "../../server/usage.js";
import { fakeD1 } from "./fake_d1.mjs";

const NOW = Date.parse("2026-12-31T12:00:00Z");

test("usage: only known kinds of names and sane numbers are counted", () => {
  assert.deepEqual(cleanCounts({ "page:overview": 3, "page:timeline:tempo": 1, "do:book": 9999, "title:Momo": 1, "page:Ä b": 1, "do:x": -1, "do:y": "2" }),
    [["page:overview", 3], ["page:timeline:tempo", 1], ["do:book", MAX_COUNT]]);
  assert.deepEqual(cleanCounts(null), []);
  assert.deepEqual(cleanCounts([1]), []);
});

test("usage: sums per day, nothing about who", async () => {
  const db = fakeD1();
  await addCounts(db, { "page:overview": 2 }, NOW - 864e5);
  await addCounts(db, { "page:overview": 3, "do:book": 1 }, NOW);
  await addCounts(db, { "page:overview": 1 }, NOW);
  await addCounts(db, { "page:recs": 1 }, NOW - 60 * 864e5);
  const { rows, since } = await readCounts(db, 30, NOW);
  assert.deepEqual(rows.map((r) => ({ ...r })), [{ feature: "page:overview", count: 6, days: 2 }, { feature: "do:book", count: 1, days: 1 }]);
  assert.equal(since, "2026-11-01");
  const columns = (await db.prepare("SELECT * FROM feature_counts LIMIT 1").all()).results.flatMap((r) => Object.keys(r));
  assert.deepEqual(columns.sort(), ["count", "day", "feature"]);
});

test("usage: everyone counts, the demo does not, only the admin reads", () => {
  assert.equal(checkRoute({ role: "member" }, "POST", "/api/usage"), "");
  assert.ok(checkRoute({ role: "demo" }, "POST", "/api/usage"));
  assert.ok(checkRoute({ role: "member" }, "GET", "/api/admin/usage"));
  assert.equal(checkRoute({ role: "admin" }, "GET", "/api/admin/usage"), "");
});
