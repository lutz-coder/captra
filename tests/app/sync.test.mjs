// Tests: sync between devices and accounts (public/js/data/sync_account.js, used by public/js/ui/sync.js)
import assert from "node:assert/strict";
import test from "node:test";
import { accountChange, accountKey, accountOf, synced } from "../../public/js/data/sync_account.js";

test("sync: same account or unknown account keeps the state of the browser", () => {
  assert.equal(accountChange("person5@example.org", "person5@example.org"), "keep");
  assert.equal(accountChange("person5@example.org", ""), "keep");   // offline start: /api/me did not answer
  assert.equal(accountChange("", ""), "keep");
});

test("sync: another account (own account → demo) forgets the old state", () => {
  assert.equal(accountChange("person5@example.org", "demo@captra.invalid"), "switch");
  assert.equal(accountChange("demo@captra.invalid", "person5@example.org", 3), "switch");   // open changes of the demo do not go to the real account
});

test("sync: first start with this version only keeps open changes", () => {
  assert.equal(accountChange("", "person5@example.org"), "switch");
  assert.equal(accountChange("", "person5@example.org", 2), "adopt");
});

test("sync: account name from /api/me", () => {
  assert.equal(accountOf({ email: " Person 5@Example.org ", role: "admin" }), "person5@example.org");
  assert.equal(accountOf({ email: "demo@captra.invalid", role: "demo" }), "demo@captra.invalid");
  assert.equal(accountOf(null), "");
  assert.equal(accountOf({}), "");
});

test("sync: a switch removes the account's entries, device choices stay", () => {
  const keys = ["p:demo:goodreads_settings", "lesestatistik_profiles", "lesestatistik_current_profile",
    "lesestatistik_cache_demo", "goodreads_live", "lesestatistik_sync", "captra_lang", "captra_recs_folds"];
  assert.deepEqual(keys.filter(accountKey), ["p:demo:goodreads_settings", "lesestatistik_profiles",
    "lesestatistik_current_profile", "lesestatistik_cache_demo", "goodreads_live"]);
});

test("sync: what goes to the server", () => {
  assert.ok(synced("p:demo:goodreads_settings"));
  assert.ok(synced("lesestatistik_profiles"));
  assert.ok(!synced("lesestatistik_current_profile"));
  assert.ok(!synced("lesestatistik_sync"));
  assert.ok(!synced("lesestatistik_cache_books"));
  assert.ok(!synced("captra_lang"));
});
