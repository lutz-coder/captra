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

import { merge, merge3 } from "../../public/js/data/sync_merge.js";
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

test("merge3: the list of profiles is merged row by row", () => {
  const p1 = { id: "person-1", name: "Person 1", last_used: "2026-12-08" };
  const p2 = { id: "person-2", name: "person-2" };
  const base = JSON.stringify([p1, p2]);
  const server = JSON.stringify([p1, { ...p2, name: "Person 2", photo: "data:image/jpeg;base64,AA" }]);
  const local = JSON.stringify([{ ...p1, last_used: "2026-12-09" }, p2]);
  assert.deepEqual(JSON.parse(merge3(base, local, server)), [
    { ...p1, last_used: "2026-12-09" }, { ...p2, name: "Person 2", photo: "data:image/jpeg;base64,AA" },
  ]);
  // a row another device added stays; a row deleted here stays deleted; a row added here comes last
  const p3 = { id: "person-3", name: "Person 3" };
  const p4 = { id: "person-4", name: "Person 4" };
  assert.deepEqual(JSON.parse(merge3(base, JSON.stringify([p1, p4]), JSON.stringify([p1, p2, p3]))), [p1, p3, p4]);
  // without a base: nothing is lost
  assert.deepEqual(JSON.parse(merge(JSON.stringify([p1]), JSON.stringify([p2]))), [p2, p1]);
  // an object and a list do not mix
  assert.equal(merge3(base, "{}", server), null);
  assert.equal(merge3("[1]", "[1]", "[2]"), null);
});

test("two admin devices with an old list of profiles keep a profile someone set up meanwhile", async () => {
  const db = fakeD1();
  const KEY = "lesestatistik_profiles";
  const pc = await device("pc-profiles", db);
  const member = await device("member-profiles", db);
  const rows = (d) => JSON.parse(d.storage.getItem(KEY));
  const p1 = { id: "person-1", name: "Person 1", last_used: "2026-12-08" };

  pc.use();
  await pc.sync.start("person-1");
  pc.storage.setItem(KEY, JSON.stringify([p1]));
  pc.sync.changed(KEY);
  await pc.sync.push();

  // the new member sets up the profile with a picture
  member.use();
  await member.sync.start("person-2");
  const p2 = { id: "person-2", name: "Person 2", photo: "data:image/jpeg;base64,AA" };
  member.storage.setItem(KEY, JSON.stringify([...rows(member), p2]));
  member.sync.changed(KEY);
  await member.sync.push();

  // the PC opens the app without fetching first: only "last used" changes, with the old list
  await new Promise((resolve) => { setTimeout(resolve, 5); });
  pc.use();
  pc.storage.setItem(KEY, JSON.stringify([{ ...p1, last_used: "2026-12-09" }]));
  pc.sync.changed(KEY);
  await pc.sync.push();
  await pc.sync.push();
  const expected = [{ ...p1, last_used: "2026-12-09" }, p2];
  assert.deepEqual(rows(pc), expected);
  assert.deepEqual(JSON.parse((await readEntries(db, 0))[KEY].v), expected);
});

import { lostOwnRow } from "../../public/js/data/profiles.js";

test("a lost own profile row comes back when the profile has data, otherwise the first setup runs", () => {
  const me = { profile: "person-2", name: "Person 2" };
  const rows = [{ id: "person-1", name: "Person 1" }];
  assert.deepEqual(lostOwnRow(rows, me, ["lesestatistik_profiles", "p:person-2:goodreads_settings"], "2026-12-09"),
    { id: "person-2", name: "Person 2", last_used: "2026-12-09", emails: [] });
  assert.equal(lostOwnRow(rows, me, ["p:person-1:goodreads_settings"], "2026-12-09"), null);   // new: first setup
  assert.equal(lostOwnRow([...rows, { id: "person-2", name: "X" }], me, ["p:person-2:goodreads_settings"], "2026-12-09"), null);
  assert.equal(lostOwnRow(rows, { profile: "" }, ["p:person-2:x"], "2026-12-09"), null);
});

// ---------------------------------------------------------------- storage full (public/js/data/storage_room.js)
import { notSaved, priority, roomFor, setWithRoom, forgetFailures } from "../../public/js/data/storage_room.js";

// a localStorage stand-in with a size limit (in characters)
function store(limit, items = {}) {
  const map = new Map(Object.entries(items));
  const used = () => [...map].reduce((n, [k, v]) => n + k.length + v.length, 0);
  return {
    get length() { return map.size; },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    removeItem: (k) => { map.delete(k); },
    setItem(k, v) {
      const before = map.get(k);
      map.set(k, String(v));
      if (used() > limit) {
        if (before === undefined) map.delete(k); else map.set(k, before);
        throw new Error("QuotaExceededError");
      }
    },
    map,
  };
}

test("storage: copies of other profiles go first, then base copies, then the own copy; settings never", () => {
  assert.equal(priority("lesestatistik_cache:friend-1", "me-1"), 1);
  assert.equal(priority("lesestatistik_dna_v2", "me-1"), 1);
  assert.equal(priority("lesestatistik_cache_syncbase:p:me-1:goodreads_settings", "me-1"), 2);
  assert.equal(priority("lesestatistik_cache:me-1", "me-1"), 3);
  assert.equal(priority("p:me-1:goodreads_settings", "me-1"), 4);
  const sizes = { "lesestatistik_cache:me-1": 50, "lesestatistik_cache:friend-1": 10, "lesestatistik_cache:friend-2": 30,
    "lesestatistik_cache_syncbase:lesestatistik_profiles": 20, "lesestatistik_profiles": 99 };
  assert.deepEqual(roomFor("p:me-1:goodreads_settings", sizes, "me-1"), ["lesestatistik_cache:friend-2", "lesestatistik_cache:friend-1",
    "lesestatistik_cache_syncbase:lesestatistik_profiles", "lesestatistik_cache:me-1"]);
  // a copy only pushes out copies of lower priority
  assert.deepEqual(roomFor("lesestatistik_cache:me-1", sizes, "me-1"), ["lesestatistik_cache:friend-2", "lesestatistik_cache:friend-1",
    "lesestatistik_cache_syncbase:lesestatistik_profiles"]);
  assert.deepEqual(roomFor("lesestatistik_cache:friend-1", sizes, "me-1"), []);
});

test("storage: a setting that does not fit removes copies and is saved", () => {
  forgetFailures();
  const s = store(300, { "lesestatistik_current_profile": "me-1", "lesestatistik_cache:friend-1": "x".repeat(150),
    "lesestatistik_cache:me-1": "y".repeat(80) });
  assert.equal(setWithRoom(s, "p:me-1:goodreads_settings", "z".repeat(60)), true);
  assert.equal(s.getItem("lesestatistik_cache:friend-1"), null);   // the friend's copy went
  assert.equal(s.getItem("lesestatistik_cache:me-1"), "y".repeat(80));   // the own copy stayed (it was enough)
  assert.deepEqual(notSaved(), []);
});

test("storage: if nothing helps the setting is reported, a copy is not", () => {
  forgetFailures();
  const s = store(100, { "lesestatistik_profiles": "p".repeat(40) });
  assert.equal(setWithRoom(s, "p:me-1:goodreads_settings", "z".repeat(60)), false);
  assert.equal(setWithRoom(s, "lesestatistik_cache:me-1", "y".repeat(60)), false);
  assert.deepEqual(notSaved(), ["p:me-1:goodreads_settings"]);
  assert.equal(setWithRoom(s, "p:me-1:goodreads_settings", "z"), true);   // fits now: no longer reported
  assert.deepEqual(notSaved(), []);
});

test("sync: device caches of server answers are not synced (they were uploaded by mistake before 4.15.1)", () => {
  for (const key of ["lesestatistik_dna_v2", "lesestatistik_facts", "lesestatistik_places", "lesestatistik_series_volumes",
    "lesestatistik_review_notes"]) {
    assert.equal(synced(key), false, key);
    assert.equal(accountKey(key), true, key);   // still forgotten on an account switch
  }
  assert.equal(synced("lesestatistik_profiles"), true);
  assert.equal(synced("p:me-1:goodreads_settings"), true);
});
