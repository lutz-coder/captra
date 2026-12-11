// Tests: reading the Reado data file (js/data/reado.js) and its format as starting value (js/stats/formats.js)
import assert from "node:assert/strict";
import { test } from "node:test";

import { isReadoFile, parseReado } from "../../public/js/data/reado.js";
import { apply } from "../../public/js/stats/gdpr.js";
import { formatOf } from "../../public/js/stats/formats.js";

const at = (day, hour = 12) => Date.parse(`${day}T00:00:00Z`) + hour * 3_600_000;
const book = (fields) => ({
  id: "uuid", primaryLookupId: "x", identifiers: [], title: "Title", authors: ["Author A", "Author B"],
  format: "softcover", pageCount: 300, customPageCount: null, status: "completed", rating: null,
  startedOn: null, finishedOn: null, completions: [], createdAt: at("2026-01-01"), ...fields,
});
const entry = (lookupId, type, day, fields = {}) => ({ lookupId, type, at: at(day, 10), timezoneOffset: -120, spread: false, ...fields });

function sample() {
  return JSON.stringify({
    schemaVersion: 1,
    authUser: { email: "someone@example.org" },   // must never matter
    library: { books: [
      // entered later: finishedOn is the day of entry, the journal has the real day
      book({ primaryLookupId: "9780000000001", identifiers: [{ kind: "isbn", value: "9780000000001" }], title: "Late Entry (Series Book 2)",
        finishedOn: "2026-04-27", completions: [{ completedDate: "2026-04-27" }], rating: 45 }),
      book({ primaryLookupId: "B0AUDIO", title: "Heard", format: "audio", pageCount: null, durationMinutes: 600, finishedOn: "2026-03-02" }),
      book({ primaryLookupId: "B0WISH", title: "Wish", status: "wishlist", format: "ebook" }),
      book({ primaryLookupId: "B0STACK", title: "Stack", status: "stack" }),
      book({ primaryLookupId: "B0DNF", title: "Dropped", status: "abandoned" }),
      book({ primaryLookupId: "B0NOW", title: "Reading Now", status: "reading", format: "hardcover" }),
      book({ primaryLookupId: "B0ONLY", title: "Only Completions", finishedOn: null, completions: [{ completedDate: "2026-11-22" }] }),
    ] },
    newJournal: [
      entry("9780000000001", "start", "2025-09-12"),
      entry("9780000000001", "progress", "2025-09-13", { pages: 120, spread: true }),   // made up by Reado
      entry("9780000000001", "progress", "2025-09-13", { pages: 150 }),                 // real
      entry("9780000000001", "complete", "2025-09-14", { pages: 300, spread: true }),
      entry("B0NOW", "start", "2026-12-01"),
    ],
    searchHistory: [{ query: "never read" }],
  });
}

test("Reado file is recognised, a Goodreads CSV is not", () => {
  assert.equal(isReadoFile(sample()), true);
  assert.equal(isReadoFile("Book Id,Title,Author\n1,A,B"), false);
  assert.throws(() => parseReado("{"), /keine Reado-Datei/);
  assert.throws(() => parseReado('{"newJournal": []}'), /fehlen die Bücher/);
});

test("books: shelves, ids, rating, first author, binding", () => {
  const { books } = parseReado(sample());
  assert.equal(books.length, 7);
  assert.deepEqual(books.map((b) => b.shelf),
    ["read", "read", "to-read", "to-read", "did-not-finish", "currently-reading", "read"]);
  const first = books[0];
  assert.equal(first.id, "reado:9780000000001");
  assert.equal(first.author, "Author A");
  assert.equal(first.rating, 4.5);                 // 0–50 → stars
  assert.equal(first.isbn, "9780000000001");
  assert.equal(first.binding, "Taschenbuch");
  assert.equal(books[1].binding, "Hörbuch");
  assert.equal(books[1].pages, null);              // looked up at import (ui/book_data.js)
  assert.doesNotMatch(JSON.stringify(books), /someone@/);   // the account in the file never reaches a book
});

test("read date: journal before finishedOn before completions", () => {
  const { books } = parseReado(sample());
  assert.equal(books[0].dateRead, "2025-09-14");   // not the entry day 2026-04-27
  assert.equal(books[1].dateRead, "2026-03-02");
  assert.equal(books[6].dateRead, "2026-11-22");
  assert.equal(books[2].dateRead, null);           // wish list: no read date
});

test("backlog: many books finished on the day they were entered count as read without a date", () => {
  const backlog = Array.from({ length: 12 }, (_, i) => book({ primaryLookupId: `B${i}`, title: `Old ${i}`,
    finishedOn: "2025-12-25", createdAt: at("2025-12-25") }));
  const few = [book({ primaryLookupId: "F1", title: "Same Day", finishedOn: "2026-02-01", createdAt: at("2026-02-01") })];
  const { books } = parseReado(JSON.stringify({ library: { books: [...backlog, ...few] }, newJournal: [] }));
  assert.equal(books.filter((b) => b.shelf === "read" && b.dateRead === null).length, 12);
  assert.equal(books[12].dateRead, "2026-02-01");    // one book finished and entered the same day is normal
});

test("sessions and only real progress, applied like the data copy", () => {
  const { books, gdpr } = parseReado(sample());
  assert.deepEqual(gdpr.sessions, [
    { title: "Late Entry (Series Book 2)", start: "2025-09-12", end: "2025-09-14", state: "COMPLETED" },
    { title: "Reading Now", start: "2026-12-01", end: null, state: "READING" },
  ]);
  assert.equal(gdpr.progress.length, 1);
  assert.equal(gdpr.progress[0].page, 150);
  assert.equal(gdpr.until, "2026-12-01");
  const result = apply(books, gdpr);
  assert.equal(result[0].dateStarted, "2025-09-12");
  assert.deepEqual(result[0].progress, [["2025-09-13", 0.5]]);
  assert.equal(result[5].dateStarted, "2026-12-01");
});

test("local day uses the time zone of the entry", () => {
  const text = JSON.stringify({ library: { books: [book({ primaryLookupId: "B1" })] },
    newJournal: [{ lookupId: "B1", type: "complete", at: Date.parse("2026-05-01T23:30:00Z"), timezoneOffset: -120 }] });
  assert.equal(parseReado(text).books[0].dateRead, "2026-05-02");
});

test("format: Reado's entry is the starting value, your choice wins", () => {
  const { books } = parseReado(sample());
  assert.equal(formatOf(books[0], {}), "book");
  assert.equal(formatOf(books[1], {}), "audio");
  assert.equal(formatOf(books[1], { [books[1].id]: "book" }), "book");
  // Goodreads books keep "open" until you choose: their edition is often wrong
  assert.equal(formatOf({ id: "123", binding: "Audible Audio" }, {}), "open");
});
