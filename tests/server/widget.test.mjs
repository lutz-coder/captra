// Books from the Goodreads widgets as a source of each person's book data (server/widget_books.js, /api/widget)
import assert from "node:assert/strict";
import { test } from "node:test";

import { READ, makeBook } from "../../public/js/data/books.js";
import { prepareBooks } from "../../public/js/stats/profile_books.js";
import { DEFAULTS } from "../../public/js/ui/state.js";
import { readWidget, reportShelf } from "../../server/widget_books.js";
import { fakeD1 } from "./fake_d1.mjs";
import * as middleware from "../../functions/api/_middleware.js";
import * as widgetApi from "../../functions/api/widget.js";
import { account, ORIGIN, setup } from "./login_helpers.mjs";

async function api(env, client, method, body) {
  const headers = { Origin: ORIGIN, Cookie: client ? client.cookie() : "" };
  if (body) headers["Content-Type"] = "application/json";
  const request = new Request(`${ORIGIN}/api/widget`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const context = { request, env, data: {}, params: {}, waitUntil: () => {} };
  context.next = async () => widgetApi[`onRequest${method[0]}${method.slice(1).toLowerCase()}`](context);
  const response = await middleware.onRequest(context);
  return { status: response.status, json: await response.json().catch(() => null) };
}

const item = (id, extra = {}) => ({ reviewId: String(id), title: `Buch ${id}`, shortTitle: `Buch ${id}`, author: "A. Autorin", cover: "https://x/y.jpg", rating: 4, review: "", ...extra });
const NOW = Date.parse("2026-12-07T12:00:00Z");
const report = (db, shelf, list, day, now = NOW) => reportShelf(db, { profile: "person-7", shelf, items: list, day }, now);

test("widget source: the server decides what is new, the same for every device", async () => {
  const db = fakeD1();
  // first look: nothing fresh, except days a device saw before 4.10
  let r = await report(db, "read", [item(1, { date: "2026-12-05" }), item(2), item(3)], "2026-12-07");
  assert.deepEqual(["1", "2", "3"].map((id) => r.items[`finished|${id}`].date), ["2026-12-05", "", ""]);
  // a new book on top is fresh, a new one between known ones was finished earlier: the day of the one above
  // (another device, next day)
  r = await report(db, "read", [item(9), item(1), item(8), item(2), item(3)], "2026-12-08", NOW + 864e5);
  assert.equal(r.items["finished|9"].date, "2026-12-08");
  assert.equal(r.items["finished|8"].date, "2026-12-05");
  // the widget leaves books out once: they are only marked and keep their state when they come back
  r = await report(db, "read", [item(9)], "2026-12-08", NOW + 864e5);
  assert.ok(r.items["finished|1"].gone);
  r = await report(db, "read", [item(9), item(1), item(2)], "2026-12-08", NOW + 864e5);
  assert.deepEqual([r.items["finished|1"].gone, r.items["finished|1"].date], [undefined, "2026-12-05"]);
  // other shelves stay apart; everything is in the database for every device
  await report(db, "currently-reading", [item(20)], "2026-12-08", NOW + 864e5);
  const all = await readWidget(db);
  assert.equal(all["person-7"]["started|20"].date, "", "first look at that shelf");
  assert.equal(all["person-7"]["finished|9"].date, "2026-12-08");
  // a day far from the server's day is not taken
  r = await report(db, "to-read", [], "2030-01-01");
  r = await report(db, "to-read", [item(30)], "2030-01-01");
  assert.equal(r.items["added|30"].date, "2026-12-07");
  // checks
  assert.ok((await reportShelf(db, { profile: "Person 7!", shelf: "read", items: [] })).error);
  assert.ok((await reportShelf(db, { profile: "person-7", shelf: "favourites", items: [] })).error);
  assert.equal((await report(db, "read", [{ reviewId: "x" }, item(9)], "2026-12-08", NOW + 864e5)).items["finished|x"], undefined);
});

test("widget source: its books are part of the person's books, fresh ones with the day, older ones without date", () => {
  const settings = { ...structuredClone(DEFAULTS), goodreads_id: "1" };
  const exportBooks = [makeBook({ id: "e1", title: "Alt", author: "A. Autorin", shelf: READ, dateRead: "2026-05-01" })];
  const widget = {
    "finished|9": { kind: "finished", reviewId: "9", title: "Neu", author: "A. Autorin", rating: 5, date: "2026-12-07", position: 0 },
    "finished|8": { kind: "finished", reviewId: "8", title: "Sommer", author: "A. Autorin", rating: 3, date: "", position: 1 },
    "finished|7": { kind: "finished", reviewId: "7", title: "Weg", author: "A. Autorin", date: "", position: 2, gone: 1 },
    "finished|1": { kind: "finished", reviewId: "1", title: "Alt", author: "A. Autorin", date: "", position: 3 },
  };
  const { books } = prepareBooks({ exportBooks, gdpr: null, settings, live: null, widget, today: "2026-12-07" });
  const by = Object.fromEntries(books.map((b) => [b.title, b]));
  assert.deepEqual([by.Neu.shelf, by.Neu.dateRead, by.Neu.rating], [READ, "2026-12-07", 5]);
  assert.deepEqual([by.Sommer.shelf, by.Sommer.dateRead], [READ, null], "read, but not freshly: no date");
  assert.equal(by.Weg, undefined, "left the shelf");
  assert.equal(books.filter((b) => b.title === "Alt").length, 1, "the export knows it: nothing twice");
});

test("widget source: what the Goodreads updates call finished is read for the engine too (4.18.2)", () => {
  const settings = { ...structuredClone(DEFAULTS), goodreads_id: "1",
    gr_finished: { 50: { day: "2026-12-12", title: "Fertig", kind: "rated", rating: null, review: "gut" },
      51: { day: "2026-12-12", title: "Dran", kind: "rated", rating: null, review: "" } } };
  const exportBooks = [makeBook({ id: "e1", title: "Fertig", author: "A. Autorin", shelf: "currently-reading" }),
    makeBook({ id: "e2", title: "Dran", author: "A. Autorin", shelf: "currently-reading" })];
  const widget = {
    "finished|1": { kind: "finished", reviewId: "1", title: "Alt", date: "", position: 0 },
    "started|51": { kind: "started", reviewId: "51", title: "Dran", date: "", position: 0 },
    "started|50": { kind: "started", reviewId: "50", title: "Fertig", date: "", position: 1, gone: 1 },
  };
  const { books } = prepareBooks({ exportBooks, gdpr: null, settings, live: null, widget, today: "2026-12-13" });
  const by = Object.fromEntries(books.map((b) => [b.title, b]));
  assert.deepEqual([by.Fertig.shelf, by.Fertig.dateRead, by.Fertig.review], [READ, "2026-12-12", "gut"]);
  assert.equal(by.Dran.shelf, "currently-reading", "only a review while still reading: stays");
});

test("/api/widget: every logged-in person reports and reads, not without login", async () => {
  const env = setup();
  const person2 = await account(env, { role: "member", profile: "person-2" });
  const posted = await api(env, person2, "POST", { profile: "person-3", shelf: "read", items: [item(1)] });
  assert.equal(posted.status, 200, "a friend's widget is public: any member may report it");
  assert.ok(posted.json.items["finished|1"]);
  const read = await api(env, person2, "GET");
  assert.deepEqual(Object.keys(read.json.books), ["person-3"]);
  assert.equal((await api(env, null, "GET")).status, 401);
});
