// Wake-up worker: starts the engine when GitHub skipped the nightly run.
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { makeBook } from "../../public/js/data/books.js";
import { importBooks } from "../../server/books.js";
import { bookKey } from "../../server/places.js";
import { writeEntries } from "../../server/store.js";
import { checkReport, run } from "../../engine/compute.mjs";
import { ensureTables } from "../../server/briefs.js";
import { fakeD1 } from "./fake_d1.mjs";
import { candidateKey } from "../../public/js/stats/recommend.js";
import { fillByWork, linkSubtitles, workGroups } from "../../server/work_groups.js";
import { wake } from "../../wakeup/index.js";

const key = candidateKey;

const fakeGitHub = (lastStarted, { status = "completed", conclusion = "success" } = {}) => {
  const calls = [];
  const fetchFn = async (url, init = {}) => {
    calls.push([init.method || "GET", url]);
    if (url.endsWith("/runs?per_page=1")) {
      const runs = lastStarted ? [{ status, conclusion, created_at: new Date(lastStarted).toISOString(), updated_at: new Date(lastStarted).toISOString() }] : [];
      return new Response(JSON.stringify({ workflow_runs: runs }), { status: 200 });
    }
    return new Response(null, { status: 204 });
  };
  return { calls, fetchFn };
};

const env = { GITHUB_ENGINE_TOKEN: "t", ENGINE_REPO: "jemand/repo" };

test("wake-up: starts the engine when GitHub skipped the nightly run", async () => {
  const now = Date.parse("2026-12-04T02:37:00Z");
  const gh = fakeGitHub(now - 20 * 3600_000);
  const r = await wake(env, { now, fetchFn: gh.fetchFn, log: () => {} });
  assert.equal(r.started, true);
  assert.ok(gh.calls.some(([m, u]) => m === "POST" && u.endsWith("/dispatches")));
});

test("wake-up: does nothing when the engine already ran this night", async () => {
  const now = Date.parse("2026-12-04T02:37:00Z");
  const gh = fakeGitHub(now - 80 * 60_000);
  const r = await wake(env, { now, fetchFn: gh.fetchFn, log: () => {} });
  assert.equal(r.started, false);
  assert.ok(!gh.calls.some(([m]) => m === "POST"));
});

test("wake-up: a run the evening before (after a push) does not count", async () => {
  const now = Date.parse("2026-12-07T02:37:00Z");
  const gh = fakeGitHub(Date.parse("2026-12-06T21:59:39Z"));
  assert.equal((await wake(env, { now, fetchFn: gh.fetchFn, log: () => {} })).started, true);
});

test("wake-up: starts again when the recent run failed, waits while one is running", async () => {
  const now = Date.parse("2026-12-07T02:37:00Z");
  const failed = fakeGitHub(now - 1 * 3600_000, { conclusion: "failure" });
  assert.equal((await wake(env, { now, fetchFn: failed.fetchFn, log: () => {} })).started, true);
  const running = fakeGitHub(now - 10 * 60_000, { status: "in_progress", conclusion: null });
  assert.equal((await wake(env, { now, fetchFn: running.fetchFn, log: () => {} })).started, false);
});

test("wake-up: nothing without a token (and no crash)", async () => {
  const r = await wake({}, { log: () => {} });
  assert.equal(r.reason, "nicht eingerichtet");
});
