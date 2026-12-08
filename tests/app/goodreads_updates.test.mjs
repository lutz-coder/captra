// Your Goodreads updates taken into your settings (stats/goodreads_updates.js)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { applyUpdates } from "../../public/js/stats/goodreads_updates.js";
import { mergeProgress } from "../../public/js/stats/spotify_progress.js";
import { parseUpdates } from "../../server/goodreads_updates.js";

const HTML = readFileSync(new URL("../server/fixtures/goodreads_updates.html", import.meta.url), "utf8");

test("goodreads updates: start days, read days of live-shelf books, progress; each entry once", () => {
  const entries = parseUpdates(HTML, "1001", "2026-12-08");
  const settings = { started_seen: { kafkaamstrand: "2026-12-06" }, live_read_seen: { 77: "", 78: "2026-12-05" } };
  const read = [{ reviewId: "77", title: "Tom Sawyer", shortTitle: "Tom Sawyer" }, { reviewId: "78", title: "Fourth Wing (Flammengeküsst, #1)", shortTitle: "Fourth Wing" }];
  assert.equal(applyUpdates(settings, entries, read), true);
  assert.equal(settings.started_seen.kafkaamstrand, "2026-12-04");          // the earlier day wins
  assert.equal(settings.started_seen.dersilbernesessel, "2026-12-04");
  assert.deepEqual(settings.live_read_seen, { 77: "2026-12-04", 78: "2026-12-03" });   // rating day, also for "not fresh"
  assert.equal(settings.started_seen.offenesee, undefined);                 // a liked update of someone else
  // the same again: nothing new; what you changed meanwhile stays
  settings.started_seen.kafkaamstrand = "2026-12-01";
  assert.equal(applyUpdates(settings, entries, read), false);
  assert.equal(settings.started_seen.kafkaamstrand, "2026-12-01");
  // a book not yet on the live shelf "read" waits for it
  assert.ok(!settings.gr_applied.some((id) => id.startsWith("rated:2471572")));
  assert.equal(applyUpdates(settings, entries, [...read, { reviewId: "79", title: "Der silberne Sessel", shortTitle: "Der silberne Sessel" }]), true);
  assert.equal(settings.live_read_seen[79], "2026-12-08");
});

test("goodreads updates: page and percent become progress, your own entry of the day wins", () => {
  const entries = [
    { id: "page:5:2026-12-08:121", day: "2026-12-08", who: "1", kind: "page", page: 121, pages: 268, title: "Offene See" },
    { id: "percent:5:2026-12-06:20", day: "2026-12-06", who: "1", kind: "percent", percent: 20, title: "Offene See" },
  ];
  const settings = { own_progress: { offenesee: [["2026-12-08", 130, "page"]] } };
  applyUpdates(settings, entries);
  assert.deepEqual(settings.gr_progress.offenesee, [["2026-12-06", 20, "percent", "goodreads"], ["2026-12-08", 45, "percent", "goodreads"]]);
  assert.deepEqual(mergeProgress(settings.own_progress, settings.gr_progress).offenesee,
    [["2026-12-06", 20, "percent", "goodreads"], ["2026-12-08", 130, "page"]]);
});
