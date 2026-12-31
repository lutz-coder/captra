// The engine's share of the free D1 day limit (engine/read_budget.mjs, engine/d1.mjs, engine/gate.mjs).
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { remoteD1 } from "../../engine/d1.mjs";
import { AFTER_DEPLOY_HOURS, decideRun } from "../../engine/gate.mjs";
import { DAY_LIMIT, engineAllowance, isReadLimit, readBudget, readsToday } from "../../engine/read_budget.mjs";

const HOUR = 3600 * 1000;

// a D1 API that answers every query with the given rows read
function fakeApi(rowsRead) {
  const calls = [];
  const fetchFn = async (url, init) => {
    calls.push(JSON.parse(init.body).sql);
    return { ok: true, status: 200, json: async () => ({ success: true, result: [{ results: [{ n: 1 }], meta: { rows_read: rowsRead } }] }) };
  };
  return { calls, fetchFn };
}

test("the engine may read up to 90 % of the day limit, minus what was read today", () => {
  assert.equal(engineAllowance(0), DAY_LIMIT * 0.9);
  assert.equal(engineAllowance(4_000_000), 500_000);
  assert.equal(engineAllowance(5_214_177), 0);
  // unknown (no analytics permission): the whole share, only the engine's own reads count
  assert.equal(engineAllowance(null), 4_500_000);
});

test("without ENGINE_READ_LIMIT nothing is counted (tests, scripts, a run on your own computer)", () => {
  assert.equal(readBudget({}), null);
  assert.equal(readBudget({ ENGINE_READ_LIMIT: "" }), null);
  assert.equal(readBudget({ ENGINE_READ_LIMIT: "abc" }), null);
});

test("the counter is shared by the steps of a run through a file and stops at the limit", () => {
  const file = join(mkdtempSync(join(tmpdir(), "reads-")), "reads.txt");
  const env = { ENGINE_READ_LIMIT: "100", ENGINE_READS_FILE: file };
  const first = readBudget(env);
  first.add(60);
  first.check();
  assert.equal(readFileSync(file, "utf8"), "60");
  const second = readBudget(env);   // the next step starts where the first stopped
  assert.equal(second.used, 60);
  second.add(40);
  assert.throws(() => second.check(), (error) => isReadLimit(error) && /100 of 100/.test(error.message));
  assert.equal(readBudget({ ENGINE_READ_LIMIT: "0" }).limit, 0);
  assert.throws(() => readBudget({ ENGINE_READ_LIMIT: "0" }).check(), isReadLimit);
});

test("remoteD1 adds the rows each query read and sends nothing once the limit is reached", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "reads-")), "reads.txt");
  const budget = readBudget({ ENGINE_READ_LIMIT: "250", ENGINE_READS_FILE: file });
  const api = fakeApi(100);
  const db = remoteD1({ accountId: "a", token: "t", databaseId: "d", fetchFn: api.fetchFn, budget });
  await db.prepare("SELECT 1").all();
  await db.prepare("SELECT 2").first();
  await db.prepare("SELECT 3").run();   // 200 before it: still under 250
  assert.equal(budget.used, 300);
  await assert.rejects(db.prepare("SELECT 4").all(), isReadLimit);
  assert.deepEqual(api.calls, ["SELECT 1", "SELECT 2", "SELECT 3"]);
  // without a budget it never stops
  const free = remoteD1({ accountId: "a", token: "t", databaseId: "d", fetchFn: fakeApi(1e9).fetchFn, budget: null });
  await free.prepare("SELECT 1").all();
  await free.prepare("SELECT 2").all();
});

test("isReadLimit also knows the message of a profile error and of Python", () => {
  assert.ok(isReadLimit("Error: D1 read limit for the engine reached (5 of 4 rows in this run)\n    at …"));
  assert.ok(!isReadLimit(new Error("D1: Your account has exceeded D1's free tier daily row read limit")));
  assert.ok(!isReadLimit(null));
});

test("readsToday adds the rows read of all databases of the account, null when the analytics answer is unusable", async () => {
  let asked;
  const answer = (body, ok = true) => async (url, init) => { asked = JSON.parse(init.body); return { ok, status: ok ? 200 : 403, json: async () => body }; };
  const groups = { data: { viewer: { accounts: [{ d1AnalyticsAdaptiveGroups: [{ sum: { rowsRead: 5_214_177 } }, { sum: { rowsRead: 41_576 } }] }] } }, errors: null };
  const now = new Date("2026-12-12T23:30:00Z");
  assert.equal(await readsToday({ accountId: "a", token: "t", fetchFn: answer(groups), now }), 5_255_753);
  assert.equal(asked.variables.date, "2026-12-12");   // the limit's day is UTC
  assert.equal(asked.variables.account, "a");
  assert.equal(await readsToday({ accountId: "a", token: "t", fetchFn: answer({ data: null, errors: [{ message: "not authorized" }] }), now }), null);
  assert.equal(await readsToday({ accountId: "a", token: "t", fetchFn: answer({}, false), now }), null);
  assert.equal(await readsToday({ accountId: "a", token: "t", fetchFn: async () => { throw new Error("offline"); }, now }), null);
  assert.equal(await readsToday({ accountId: "", token: "t" }), null);
  const none = { data: { viewer: { accounts: [{ d1AnalyticsAdaptiveGroups: [] }] } } };
  assert.equal(await readsToday({ accountId: "a", token: "t", fetchFn: answer(none), now }), 0);
});

test("gate: no run at 90 % of the day limit, one scheduled run a night, after a deploy only for changed engine code or an old last run", () => {
  const now = 100 * HOUR;
  const full = decideRun({ readToday: 4_600_000, now });
  assert.equal(full.compute, false);
  assert.match(full.reason, /4,6 Mio\. von 5 Mio\./);
  assert.equal(decideRun({ afterDeploy: true, readToday: 4_500_000, hash: "a", savedHash: "b", now }).compute, false);
  // nightly or by hand: always, as long as there is room
  assert.deepEqual(decideRun({ readToday: 1_000_000, now }), { compute: true, allowance: 3_500_000, reason: "geplanter oder gestarteter Lauf" });
  assert.equal(decideRun({ readToday: null, now }).compute, true);
  // a scheduled run: only one a night (since midnight UTC), a run the evening before does not count
  assert.equal(decideRun({ scheduled: true, lastDone: 97 * HOUR, now }).compute, false);
  assert.equal(decideRun({ scheduled: true, lastDone: 95 * HOUR, now }).compute, true);
  assert.equal(decideRun({ scheduled: true, now }).compute, true);
  assert.equal(decideRun({ lastDone: 97 * HOUR, now }).compute, true, "by hand: always");
  // after a deploy
  const recent = now - HOUR;
  assert.equal(decideRun({ afterDeploy: true, hash: "a", savedHash: "a", lastComputed: recent, now }).compute, false);
  assert.equal(decideRun({ afterDeploy: true, hash: "a", savedHash: "b", lastComputed: recent, now }).reason, "Code der Engine geändert");
  assert.equal(decideRun({ afterDeploy: true, hash: "a", savedHash: "", lastComputed: recent, now }).compute, true);
  const old = now - (AFTER_DEPLOY_HOURS * HOUR + 1);
  assert.equal(decideRun({ afterDeploy: true, hash: "a", savedHash: "a", lastComputed: old, now }).compute, true);
  assert.equal(decideRun({ afterDeploy: true, hash: "a", savedHash: "a", lastComputed: 0, now }).compute, true);
});
