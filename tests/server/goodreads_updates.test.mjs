// The Goodreads "Updates" widget, fetched by the server (server/goodreads_updates.js, /api/goodreads)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { dayOf, parseUpdates, readUpdates, refreshUpdates, targetFor } from "../../server/goodreads_updates.js";
import { listReactions } from "../../server/reactions.js";
import { writeEntries } from "../../server/store.js";
import { fakeD1 } from "./fake_d1.mjs";

const HTML = readFileSync(new URL("./fixtures/goodreads_updates.html", import.meta.url), "utf8");
const NOW = Date.parse("2026-12-08T12:00:00Z");

test("updates widget: days get their year, never in the future", () => {
  assert.equal(dayOf("December 08", "2026-12-08"), "2026-12-08");
  assert.equal(dayOf("December 09", "2026-12-08"), "2026-12-09");   // time zones: tomorrow is fine
  assert.equal(dayOf("December 20", "2027-01-02"), "2026-12-20");
  assert.equal(dayOf("Dec 20", "2027-01-02"), "");
});

test("updates widget: own updates and liked updates of others", () => {
  const list = parseUpdates(HTML, "1001", "2026-12-08");
  assert.equal(list.length, 11);
  const [page, rated] = list;
  assert.deepEqual([page.kind, page.page, page.pages, page.who, page.likedBy, page.title, page.day], ["page", 121, 268, "1002", "1001", "Offene See", "2026-12-08"]);
  assert.deepEqual([rated.kind, rated.rating, rated.who, rated.likedBy], ["rated", 3.25, "1001", undefined]);
  const review = list.find((e) => e.id === "like:review:9151377352");
  assert.deepEqual([review.kind, review.who, review.ownerName, review.title, review.day], ["finished", "", "Person 2", "Der Vorleser", "2026-12-07"]);
  const tom = list.find((e) => e.title === "Tom Sawyer");
  assert.deepEqual([tom.rating, tom.reviewId, tom.review, tom.day], [3.75, "9151512200", "gute Kapitel", "2026-12-04"]);
  assert.deepEqual(list.filter((e) => e.kind === "started" && !e.likedBy).map((e) => e.title), ["Kafka am Strand", "Der silberne Sessel (Die Chroniken von Narnia, #6)"]);
  assert.equal(list.find((e) => e.kind === "added").title, "The Secret Garden");
  assert.equal(targetFor(page), "started|offenesee");
  assert.equal(targetFor(rated), "finished|dersilbernesessel");
  assert.equal(parseUpdates("<html>nothing</html>", "1", "2026-12-08").length, 0);
});

async function people(db) {
  await writeEntries(db, [
    { key: "lesestatistik_profiles", value: JSON.stringify([{ id: "person-1", name: "Person 1" }, { id: "person-2", name: "Person 2" }, { id: "person-3", name: "Person 3" }]), t: 1 },
    { key: "p:person-1:goodreads_settings", value: JSON.stringify({ goodreads_id: "1001" }), t: 1 },
    { key: "p:person-2:goodreads_settings", value: JSON.stringify({ goodreads_id: "1002" }), t: 1 },
  ]);
}

test("updates widget: stored per profile, likes between captra people become captra likes once", async () => {
  const db = fakeD1();
  await people(db);
  const asked = [];
  const fetchHtml = async (url) => {
    asked.push(url);
    if (url.includes("user=1002")) throw new Error("HTTP 403");
    return HTML;
  };
  let r = await refreshUpdates(db, { fetchHtml, first: "person-2", today: "2026-12-08", now: NOW });
  assert.deepEqual(r, { fetched: 2, added: 11, likes: 4, errors: 1 });
  assert.ok(asked[0].includes("user=1002"));   // the asking profile first
  const likes = await listReactions(db);
  assert.deepEqual(likes.map((x) => `${x.author}>${x.owner} ${x.target}`).sort(),
    ["person-1>person-2 finished|dervorleser", "person-1>person-2 started|offenesee"]);   // two likes each, one per event
  const { updates, checks } = await readUpdates(db);
  assert.equal(updates["person-1"].length, 11);
  assert.equal(updates["person-1"][0].day, "2026-12-08");
  assert.deepEqual([checks["person-1"].ok, checks["person-2"].ok, checks["person-2"].error], [true, false, "HTTP 403"]);
  // within the pause nothing is asked again; "Aktualisieren" waits only 5 minutes
  r = await refreshUpdates(db, { fetchHtml, today: "2026-12-08", now: NOW + 60_000 });
  assert.equal(r.fetched, 0);
  r = await refreshUpdates(db, { fetchHtml: async () => HTML, force: true, today: "2026-12-08", now: NOW + 6 * 60_000 });
  assert.deepEqual(r, { fetched: 2, added: 11, likes: 0, errors: 0 });   // person2's widget is new; person-1's entries are known
});

test("updates widget: a like that was taken back in captra is not added again", async () => {
  const db = fakeD1();
  await people(db);
  await refreshUpdates(db, { fetchHtml: async (url) => (url.includes("1001") ? HTML : "<div class=\"update \"></div>"), today: "2026-12-08", now: NOW });
  for (const x of await listReactions(db)) await db.prepare("DELETE FROM reactions WHERE id = ?1").bind(x.id).run();
  await refreshUpdates(db, { fetchHtml: async () => HTML, force: true, today: "2026-12-08", now: NOW + 3600_000 });
  assert.deepEqual((await listReactions(db)).filter((x) => x.author === "person-1"), []);
});

test("updates widget at night (engine): a failure does not replace the last look of the website", async () => {
  const db = fakeD1();
  await people(db);
  await refreshUpdates(db, { fetchHtml: async () => HTML, today: "2026-12-08", now: NOW });
  const later = NOW + 12 * 3600_000;
  const r = await refreshUpdates(db, { fetchHtml: async () => { throw new Error("HTTP 403"); }, today: "2026-12-09", now: later, quiet: true });
  assert.deepEqual([r.fetched, r.errors], [2, 2]);
  const { checks } = await readUpdates(db);
  assert.deepEqual([checks["person-1"].ok, checks["person-1"].checked], [true, NOW]);
});
