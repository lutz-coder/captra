// Books recommended to people and who recommended a book (server/tips.js, functions/api/tips.js, stats/tips.js, stats/owned.js)
import assert from "node:assert/strict";
import { test } from "node:test";

import * as middleware from "../../functions/api/_middleware.js";
import * as tipsApi from "../../functions/api/tips.js";
import { TO_READ, makeBook } from "../../public/js/data/books.js";
import { publicSettingsText } from "../../public/js/stats/public_settings.js";
import { ownedOf, wantedBooks, withOwned } from "../../public/js/stats/owned.js";
import { readSince, sourceBook, sourceFrom, sourceName, withSource } from "../../public/js/stats/tips.js";
import { clear } from "../../server/books.js";
import { writeEntries } from "../../server/store.js";
import { MAX_PER_DAY, checkTip } from "../../server/tips.js";
import { account, ORIGIN, setup } from "./login_helpers.mjs";

async function api(env, client, method, body, query = "") {
  const headers = { Origin: ORIGIN, Cookie: client.cookie(), ...(body ? { "Content-Type": "application/json" } : {}) };
  const request = new Request(`${ORIGIN}/api/tips${query}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const context = { request, env, data: {}, params: {}, waitUntil: () => {} };
  context.next = async () => tipsApi[`onRequest${method[0]}${method.slice(1).toLowerCase()}`](context);
  const response = await middleware.onRequest(context);
  return { status: response.status, json: await response.json().catch(() => null) };
}

const DUNE = { title: "Dune (Dune, #1)", author: "Frank Herbert", year: 1965, pages: 600, isbn: "", image: "https://example.org/dune.jpg" };

// anna is followed by ben, not by carl
async function people() {
  const env = setup();
  const anna = await account(env, { profile: "anna-1" });
  const ben = await account(env, { profile: "ben-2" });
  const carl = await account(env, { profile: "carl-3" });
  const now = Date.now();
  const entry = (key, value) => ({ key, value: JSON.stringify(value), t: now });
  await writeEntries(env.DB, [
    entry("lesestatistik_profiles", [{ id: "anna-1", name: "Anna" }, { id: "ben-2", name: "Ben" }, { id: "carl-3", name: "Carl" }]),
    entry("p:anna-1:goodreads_settings", { following: {} }),
    entry("p:ben-2:goodreads_settings", { following: { "anna-1": 5 } }),
    entry("p:carl-3:goodreads_settings", { following: { "ben-2": 5 } }),
  ], now);
  return { env, anna, ben, carl };
}

test("only to people who follow you, only as yourself", async () => {
  const { env, anna, ben, carl } = await people();
  const tip = { as: "anna-1", to: ["ben-2"], book: DUNE, note: "Musst du lesen" };
  assert.equal((await api(env, anna, "POST", tip)).status, 200);
  assert.equal((await api(env, anna, "POST", { ...tip, to: ["ben-2", "carl-3"] })).status, 400);
  assert.equal((await api(env, carl, "POST", tip)).status, 403);
  assert.equal((await api(env, carl, "GET", null, "?as=ben-2")).status, 403);
  const { json } = await api(env, ben, "GET", null, "?as=ben-2");
  assert.deepEqual(json.received.map((t) => [t.sender, t.title, t.note, t.answer, t.pages]), [["anna-1", DUNE.title, "Musst du lesen", "", 600]]);
});

test("the same book once per person, and the answer stays with the one who got it", async () => {
  const { env, anna, ben, carl } = await people();
  const tip = { as: "anna-1", to: ["ben-2"], book: DUNE };
  await api(env, anna, "POST", tip);
  await api(env, anna, "POST", tip);
  const [got, ...more] = (await api(env, ben, "GET", null, "?as=ben-2")).json.received;
  assert.equal(more.length, 0);
  assert.equal((await api(env, carl, "PUT", { as: "carl-3", id: got.id, answer: "no" })).status, 404);
  assert.equal((await api(env, ben, "PUT", { as: "ben-2", id: got.id, answer: "maybe" })).status, 400);
  assert.equal((await api(env, ben, "PUT", { as: "ben-2", id: got.id, answer: "no" })).status, 200);
  assert.equal((await api(env, ben, "GET", null, "?as=ben-2")).json.received[0].answer, "no");
  const { sent } = (await api(env, anna, "GET", null, "?as=anna-1")).json;
  assert.equal(sent.length, 1);
  assert.equal("answer" in sent[0], false);
  // a deleted profile takes its tips along
  await clear(env.DB, "anna-1", "all");
  assert.equal((await api(env, ben, "GET", null, "?as=ben-2")).json.received.length, 0);
});

test("a limit per day, and what is checked", async () => {
  const { env, anna } = await people();
  for (let i = 0; i < MAX_PER_DAY; i += 1) assert.equal((await api(env, anna, "POST", { as: "anna-1", to: ["ben-2"], book: { ...DUNE, title: `Book ${i}` } })).status, 200);
  assert.equal((await api(env, anna, "POST", { as: "anna-1", to: ["ben-2"], book: DUNE })).status, 400);
  assert.ok(checkTip({ as: "a", to: ["a"], book: DUNE }).error);   // not to yourself
  assert.ok(checkTip({ as: "a", to: ["b"], book: {} }).error);
  assert.equal(checkTip({ as: "a", to: ["b"], book: { ...DUNE, image: "javascript:alert(1)" } }).book.image, "");
});

test("who recommended a book: a profile or free text, only for yourself", () => {
  const profiles = [{ id: "sophie-1", name: "Sophie Muster" }, { id: "max-1", name: "Max A" }, { id: "max-2", name: "Max B" }];
  assert.deepEqual(sourceFrom(" sophie ", profiles), { id: "sophie-1", name: "Sophie Muster" });
  assert.deepEqual(sourceFrom("Max", profiles), { id: "", name: "Max" });   // two of them: only the text
  assert.deepEqual(sourceFrom("Mama", profiles), { id: "", name: "Mama" });
  assert.equal(sourceFrom("  ", profiles), null);
  const book = makeBook({ id: "1", title: "Dune (Dune, #1)", author: "Frank Herbert", shelf: TO_READ });
  const noted = withSource({}, book, { id: "sophie-1", name: "Sophie Alt" });
  assert.equal(sourceName(noted, { ...book, id: "app:x", title: "Dune" }, profiles), "Sophie Muster");   // another id, today's name
  assert.deepEqual(withSource(noted, book, null), {});
  // a book as the source: your copy of it, by its full title
  const jar = makeBook({ id: "2", title: "The Bell Jar", author: "Sylvia Plath", shelf: "read" });
  const from = (name) => sourceBook(withSource({}, book, sourceFrom(name, profiles)), book, [book, jar], () => "Die Glasglocke");
  assert.equal(from("die glasglocke"), jar);
  assert.equal(from("The Bell Jar"), jar);
  assert.equal(from("Mama"), null);
  assert.equal(sourceBook(noted, book, [book, jar]), null, "a profile");
  const text = publicSettingsText(JSON.stringify({ about: "x", recommended_by: noted, owned: { a: "yes" } }));
  assert.deepEqual(Object.keys(JSON.parse(text)), ["about"]);
});

test("somebody read what you recommended: only when they read it since", () => {
  const sent = [{ id: "t", receiver: "ben-2", title: "Dune", author: "Frank Herbert", created: Date.parse("2026-12-20T12:00:00") }];
  const read = (dateRead) => readSince(sent, () => ({ books: [makeBook({ id: "1", title: "Dune (Dune, #1)", author: "Frank Herbert", shelf: "read", dateRead, rating: 5 })] }));
  assert.equal(read("2026-12-28").length, 1);
  assert.equal(read("2026-12-01").length, 0);
  assert.deepEqual(readSince(sent, () => null), []);
});

test("at home: the answer stays with another id, the same one again takes it back", () => {
  const a = makeBook({ id: "1", title: "Dune (Dune, #1)", author: "Frank Herbert", shelf: TO_READ, dateAdded: "2026-01-01" });
  const b = makeBook({ id: "2", title: "Emma", author: "Jane Austen", shelf: TO_READ, dateAdded: "2026-05-01" });
  const owned = withOwned({}, a, "yes");
  assert.equal(ownedOf({ ...a, id: "app:x", title: "Dune" }, owned), "yes");
  assert.equal(ownedOf(b, owned), "");
  assert.deepEqual(withOwned(owned, a, "yes"), {});
  assert.deepEqual(wantedBooks([a, { ...b, shelf: "read" }, b]).map((x) => x.id), ["2", "1"]);
});
