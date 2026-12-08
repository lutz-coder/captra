// Audiobook progress from Spotify playlists (stats/spotify_progress.js)
import assert from "node:assert/strict";
import { test } from "node:test";
import { fits, matchBook, mergeProgress, percentOf, spotifyEntries } from "../../public/js/stats/spotify_progress.js";

const MIN = 60_000;

test("fits: all title words in the name, author among the artists", () => {
  assert.ok(fits("Die Mitternachtsbibliothek", "Matt Haig", "Die Mitternachtsbibliothek (ungekürzt)", ["Matt Haig", "Sprecherin"]));
  assert.ok(!fits("Die Mitternachtsbibliothek", "Matt Haig", "Die Mitternachtsbibliothek", ["Jemand Anderes"]));
  assert.ok(fits("Die Mitternachtsbibliothek", "Matt Haig", "Mitternachtsbibliothek", null), "without artists only the title");
  assert.ok(!fits("Kinder", "X Y", "Kinderlieder", null), "whole words only");
});

test("matchBook: books you are reading first, then Will ich lesen; narrator-only albums only for longer titles you are reading", () => {
  const books = [
    { title: "Momo", author: "Michael Ende", shelf: "to-read" },
    { title: "Der Schwarm", author: "Frank Schätzing", shelf: "currently-reading" },
    { title: "Momo", author: "Michael Ende", shelf: "read" },
    { title: "Die unendliche Geschichte", author: "Michael Ende", shelf: "currently-reading" },
  ];
  assert.equal(matchBook({ name: "Hörbuch", albums: [{ name: "Der Schwarm – Teil 1", artists: ["Frank Schätzing"] }] }, books), "derschwarm");
  assert.equal(matchBook({ name: "Momo", albums: [{ name: "Momo", artists: ["Michael Ende"] }] }, books), "momo");
  // artist is only the narrator
  assert.equal(matchBook({ name: "Die unendliche Geschichte", albums: [{ name: "Die unendliche Geschichte", artists: ["Gert Westphal"] }] }, books), "dieunendlichegeschichte");
  assert.equal(matchBook({ name: "Momo", albums: [{ name: "Momo", artists: ["Sprecher"] }] }, books), "", "one-word title of a book you are not reading: no");
  assert.equal(matchBook({ name: "Lieblingssongs", albums: [{ name: "Abbey Road", artists: ["The Beatles"] }] }, books), "");
});

test("percent from full length and rest; entries only when the value changes, plus the last day", () => {
  assert.equal(percentOf(100 * MIN, 25 * MIN), 75);
  assert.equal(percentOf(0, 5), null);
  const playlist = { id: "p1", book_key: "derschwarm", albums: [{ id: "a", ms: 60 * MIN }, { id: "b", ms: 40 * MIN }],
    history: [["2026-12-01", 100 * MIN], ["2026-12-02", 90 * MIN], ["2026-12-03", 90 * MIN], ["2026-12-04", 90 * MIN], ["2026-12-05", 50 * MIN], ["2026-12-06", 50 * MIN]] };
  assert.deepEqual(spotifyEntries([playlist]), { derschwarm: [
    ["2026-12-02", 10, "percent", "spotify"], ["2026-12-05", 50, "percent", "spotify"], ["2026-12-06", 50, "percent", "spotify"]] });
  // your choice in the settings wins: another book, or no book
  assert.deepEqual(Object.keys(spotifyEntries([playlist], { p1: "momo" })), ["momo"]);
  assert.deepEqual(spotifyEntries([playlist], { p1: "" }), {});
});

test("merge: your own entry wins on the same day, sorted by day", () => {
  const own = { derschwarm: [["2026-12-05", 60, "percent"]], momo: [["2026-12-01", 20, "page"]] };
  const extra = { derschwarm: [["2026-12-02", 10, "percent", "spotify"], ["2026-12-05", 50, "percent", "spotify"]] };
  const merged = mergeProgress(own, extra);
  assert.deepEqual(merged.derschwarm, [["2026-12-02", 10, "percent", "spotify"], ["2026-12-05", 60, "percent"]]);
  assert.deepEqual(merged.momo, own.momo);
  assert.equal(mergeProgress(own, {}), own);
});

test("the title after the colon of a playlist counts (Narnia Band 06: Der silberne Sessel)", () => {
  const books = [{ title: "Der silberne Sessel (Die Chroniken von Narnia, #6)", author: "C.S. Lewis", shelf: "currently-reading" },
    { title: "Die Chroniken von Narnia", author: "C.S. Lewis", shelf: "read" }];
  assert.equal(matchBook({ name: "Die Chroniken von Narnia Band 06: Der silberne Sessel", albums: [] }, books), "dersilbernesessel");
});
