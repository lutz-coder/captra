// The demo profile (demo/demo.mjs)
import assert from "node:assert/strict";
import { test } from "node:test";
import { demoBooks, readList, resetDemo } from "../../demo/demo.mjs";
import { readAll } from "../../server/books.js";
import { readEntries } from "../../server/store.js";
import { fakeD1 } from "./fake_d1.mjs";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { codeHash, decide } from "../../scripts/demo_check.mjs";
import { titleKey as titleKeyOf } from "../../public/js/data/books.js";

test("about 160 books, most read over the last 2½ years, a few on the other shelves", () => {
  const books = demoBooks(readList(), new Date("2026-12-05T10:00:00Z"));
  assert.ok(books.length >= 150);
  const shelf = (s) => books.filter((b) => b.shelf === s).length;
  assert.equal(shelf("currently-reading"), 3);
  assert.equal(shelf("to-read"), 20);
  assert.equal(shelf("did-not-finish"), 4);
  const dates = books.filter((b) => b.shelf === "read").map((b) => b.dateRead).sort();
  assert.ok(dates[0] >= "2024-06-01" && dates.at(-1) <= "2026-12-05", `${dates[0]} … ${dates.at(-1)}`);
  assert.ok(books.every((b) => b.shelf !== "read" || (b.rating >= 1 && b.rating <= 5)));
  // the same every time
  assert.deepEqual(demoBooks(readList(), new Date("2026-12-05T10:00:00Z")), books);
});

test("reset replaces what visitors changed", async () => {
  const db = fakeD1();
  await resetDemo(db);
  await db.prepare("DELETE FROM books WHERE rowid IN (SELECT rowid FROM books LIMIT 10)").run();
  await db.prepare("INSERT INTO entries (key, part, data, t, changed) VALUES ('p:demo:x', 0, 'y', 1, 1)").run();
  const count = await resetDemo(db);
  assert.equal((await readAll(db, "demo")).books.length, count);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM entries WHERE key = 'p:demo:x'").first()).n, 0);
});

test("demo: computes only when the code changed or after a week", () => {
  const now = Date.parse("2026-12-06");
  assert.equal(decide(null, "abc", now).compute, true);
  assert.equal(decide({ hash: "abc", at: now - 86_400_000 }, "abc", now).compute, false);
  assert.equal(decide({ hash: "old", at: now - 86_400_000 }, "abc", now).compute, true);
  assert.equal(decide({ hash: "abc", at: now - 8 * 86_400_000 }, "abc", now).compute, true);
});

test("demo: the code fingerprint changes with the code, not with outputs", () => {
  const root = mkdtempSync(join(tmpdir(), "captra-"));
  mkdirSync(join(root, "engine", "output"), { recursive: true });
  writeFileSync(join(root, "engine", "a.mjs"), "1");
  const first = codeHash(root, ["engine"]);
  writeFileSync(join(root, "engine", "output", "report.json"), "{}");
  assert.equal(codeHash(root, ["engine"]), first, "outputs do not count");
  writeFileSync(join(root, "engine", "a.mjs"), "2");
  assert.notEqual(codeHash(root, ["engine"]), first);
});

test("demo: red when there are no suggestions at the end", async () => {
  const { lanesCount } = await import("../../scripts/demo_check.mjs");
  assert.equal(lanesCount(JSON.stringify({ lanes: [{ books: [{}] }, { books: [] }] })), 1);
  assert.equal(lanesCount(""), 0);
  assert.equal(lanesCount("kaputt"), 0);
});

test("reset gives the demo a reading goal, start dates and a reading state", async () => {
  const db = fakeD1();
  await resetDemo(db, { today: new Date("2026-12-05T10:00:00Z") });
  const entries = await readEntries(db);
  const settings = entries["p:demo:goodreads_settings"];
  assert.ok(settings, "settings entry written");
  const value = JSON.parse(settings.v);
  assert.equal(value.goal, 52);
  assert.equal(value.goal_year, 2026);
  // the books being read have a start date and one of them an entered reading state
  assert.equal(Object.keys(value.started_seen).length, 3);
  assert.equal(Object.keys(value.own_progress).length, 1);
});
