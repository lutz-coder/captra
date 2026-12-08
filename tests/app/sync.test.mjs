// Tests: sync between devices and accounts (public/js/data/sync_account.js, used by public/js/ui/sync.js)
import assert from "node:assert/strict";
import test from "node:test";
import { accountChange, accountKey, accountOf, synced } from "../../public/js/data/sync_account.js";

test("sync: same account or unknown account keeps the state of the browser", () => {
  assert.equal(accountChange("person-5@example.org", "person-5@example.org"), "keep");
  assert.equal(accountChange("person-5@example.org", ""), "keep");   // offline start: /api/me did not answer
  assert.equal(accountChange("", ""), "keep");
});

test("sync: another account (own account → demo) forgets the old state", () => {
  assert.equal(accountChange("person-5@example.org", "demo@captra.invalid"), "switch");
  assert.equal(accountChange("demo@captra.invalid", "person-5@example.org", 3), "switch");   // open changes of the demo do not go to the real account
});

test("sync: first start with this version only keeps open changes", () => {
  assert.equal(accountChange("", "person-5@example.org"), "switch");
  assert.equal(accountChange("", "person-5@example.org", 2), "adopt");
});

test("sync: account name from /api/me", () => {
  assert.equal(accountOf({ email: " Person-5@Example.org ", role: "admin" }), "person-5@example.org");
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

// ------------------------------------------------------------ merging two devices (ui/sync.js, data/sync_merge.js)

import { merge3 } from "../../public/js/data/sync_merge.js";
import { readEntries, writeEntries } from "../../server/store.js";
import { fakeD1 } from "../server/fake_d1.mjs";

test("merge3: what this device changed wins, the rest comes from the server, entry by entry inside objects", () => {
  const base = JSON.stringify({ mode: "auto", goal: 50, own_progress: { kafka: [["d1", 10, "percent"]], leben: [["d1", 5, "percent"]] } });
  const server = JSON.stringify({ mode: "auto", goal: 52, own_progress: { kafka: [["d1", 10, "percent"], ["d2", 30, "percent"]], leben: [["d1", 5, "percent"]] } });
  const local = JSON.stringify({ mode: "dark", goal: 50, own_progress: { kafka: [["d1", 10, "percent"]], leben: [["d1", 5, "percent"], ["d3", 9, "percent"]] } });
  assert.deepEqual(JSON.parse(merge3(base, local, server)), {
    mode: "dark", goal: 52, own_progress: { kafka: [["d1", 10, "percent"], ["d2", 30, "percent"]], leben: [["d1", 5, "percent"], ["d3", 9, "percent"]] },
  });
  // deleted here stays deleted, deleted on the server too
  assert.deepEqual(JSON.parse(merge3('{"a":1,"b":2}', '{"b":2}', '{"a":1,"b":3}')), { b: 3 });
  assert.deepEqual(JSON.parse(merge3('{"a":1,"b":2}', '{"a":1,"b":2,"c":1}', '{"b":2}')), { b: 2, c: 1 });
  assert.equal(merge3("{}", "text", "{}"), null);
});

function memoryStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k),
    key: (i) => [...m.keys()][i], get length() { return m.size; } };
}

async function device(name, db) {
  const storage = memoryStorage();
  const use = () => { globalThis.localStorage = storage; };
  use();
  globalThis.document ??= { addEventListener() {}, body: { dataset: {}, classList: { toggle() {} } } };
  globalThis.window ??= { addEventListener() {}, location: { pathname: "/" } };
  globalThis.fetch = async (url, options = {}) => {
    const answer = (data) => new Response(JSON.stringify(data), { status: 200 });
    if (String(url).startsWith("api/sync?since=")) return answer({ now: Date.now() - 5000, entries: await readEntries(db, Number(String(url).split("=")[1])) });
    if (String(url) === "api/sync") return answer({ now: Date.now(), ...(await writeEntries(db, JSON.parse(options.body).changes)), denied: [] });
    return answer({});
  };
  const sync = await import(`../../public/js/ui/sync.js?device=${name}`);
  return { storage, use, sync };
}

test("two devices: a device with an old state no longer overwrites newer entries of the other one", async () => {
  const db = fakeD1();
  const KEY = "p:person-5:goodreads_settings";
  const phone = await device("phone", db);
  const mac = await device("mac", db);
  const settings = (d) => JSON.parse(d.storage.getItem(KEY));

  // both start with the same settings
  phone.use();
  await phone.sync.start("person-5");
  phone.storage.setItem(KEY, JSON.stringify({ mode: "auto", own_progress: {} }));
  phone.sync.changed(KEY);
  await phone.sync.push();
  mac.use();
  await mac.sync.start("person-5");
  assert.deepEqual(settings(mac), { mode: "auto", own_progress: {} });

  // evening: progress entered on the phone
  phone.use();
  phone.storage.setItem(KEY, JSON.stringify({ mode: "auto", own_progress: { kafkaamstrand: [["2026-12-07", 40, "percent"]] } }));
  phone.sync.changed(KEY);
  await phone.sync.push();

  // next day the Mac, without fetching first, changes something else and sends its whole (old) settings
  await new Promise((resolve) => { setTimeout(resolve, 5); });
  mac.use();
  mac.storage.setItem(KEY, JSON.stringify({ mode: "dark", own_progress: {} }));
  mac.sync.changed(KEY);
  await mac.sync.push();   // the server refuses and sends its state: merged
  await mac.sync.push();   // and the merged state goes up
  const expected = { mode: "dark", own_progress: { kafkaamstrand: [["2026-12-07", 40, "percent"]] } };
  assert.deepEqual(settings(mac), expected);
  const onServer = await readEntries(db, 0);
  assert.deepEqual(JSON.parse(onServer[KEY].v), expected);

  // the phone gets the merged state
  phone.use();
  await phone.sync.pull();
  assert.deepEqual(settings(phone), expected);
});
