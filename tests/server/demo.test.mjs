// The demo profile (demo/demo.mjs)
import assert from "node:assert/strict";
import { test } from "node:test";

import { demoBooks, readList, resetDemo } from "../../demo/demo.mjs";
import { readAll } from "../../server/books.js";
import { fakeD1 } from "./fake_d1.mjs";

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
