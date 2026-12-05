// Tests for the page count of new books (without internet, with faked answers).
import assert from "node:assert/strict";
import { test } from "node:test";

import { cachedInfo, findInfo, infoFromGoogle, infoFromOpenlibrary } from "../../server/book_info.js";
import { fakeD1 } from "./fake_d1.mjs";

function fakeFetch(answers) {
  const calls = [];
  const fetchFn = async (url) => {
    calls.push(url);
    for (const [part, answer] of Object.entries(answers)) {
      if (url.includes(part)) return typeof answer === "number" ? new Response("", { status: answer }) : new Response(answer);
    }
    return new Response("", { status: 404 });
  };
  fetchFn.calls = calls;
  return fetchFn;
}

test("liest Seitenzahl und Autor:in aus den Antworten", () => {
  assert.deepEqual(infoFromOpenlibrary({ docs: [{}, { number_of_pages_median: 352, author_name: ["Christopher Paolini"] }] }),
    { pages: 352, author: "Christopher Paolini", year: null });
  assert.equal(infoFromOpenlibrary({ docs: [] }), null);
  assert.deepEqual(infoFromGoogle({ items: [{ volumeInfo: { pageCount: 210, authors: ["Paul Maar"] } }] }),
    { pages: 210, author: "Paul Maar", year: null });
});

test("3.10: passender Titel und das Werk mit den meisten Ausgaben, dazu das Jahr", () => {
  const data = { docs: [
    { title: "Pippi Langstrumpf", author_name: ["Hermann Nielson"], edition_count: 2, number_of_pages_median: 120 },
    { title: "Pippi Långstrump", author_name: ["Astrid Lindgren"], edition_count: 1 },
    { title: "Pippi Langstrumpf", author_name: ["Astrid Lindgren"], edition_count: 180, number_of_pages_median: 158, first_publish_year: 1945 },
    { title: "Alles über Pippi", author_name: ["Jemand"], edition_count: 900, number_of_pages_median: 40 },
  ] };
  assert.deepEqual(infoFromOpenlibrary(data, "Pippi Langstrumpf (Pippi Langstrumpf, #1)"), { pages: 158, author: "Astrid Lindgren", year: 1945 });
});

test("Open Library zuerst, sonst Google", async () => {
  const fetchFn = fakeFetch({ "openlibrary.org": JSON.stringify({ docs: [] }),
                              "googleapis.com": JSON.stringify({ items: [{ volumeInfo: { pageCount: 99 } }] }) });
  assert.deepEqual(await findInfo("Die vergessene Welt", "", fetchFn), { pages: 99, author: "", year: null });
  assert.equal(fetchFn.calls.length, 2);
  assert.equal(await findInfo("X", "", fakeFetch({ "openlibrary.org": 500, "googleapis.com": 503 })), null);
});

test("merkt sich Ergebnisse, auch 'nichts gefunden'", async () => {
  const db = fakeD1();
  const fetchFn = fakeFetch({ "openlibrary.org": JSON.stringify({ docs: [{ number_of_pages_median: 120 }] }) });
  assert.deepEqual(await cachedInfo(db, "Sams in Gefahr (Sams #5)", "Paul Maar", 1000, fetchFn), { pages: 120, author: "", year: null });
  assert.deepEqual(await cachedInfo(db, "Sams in Gefahr (Sams #5)", "Paul Maar", 2000, fetchFn), { pages: 120, author: "", year: null });
  assert.equal(fetchFn.calls.length, 1);
  const none = fakeFetch({});
  assert.equal(await cachedInfo(db, "Gibt es nicht", "", 1000, none), null);
  assert.equal(await cachedInfo(db, "Gibt es nicht", "", 5000, none), null);
  assert.equal(none.calls.length, 2);   // once Open Library, once Google, afterwards from the database
});

test("4.1.1: Hardcover zuerst (kennt auch deutsche Titel), Seiten vom passenden Buch mit den meisten Bewertungen", async () => {
  const hits = { hits: [
    { document: { title: "Kafka am Strand", author_names: ["Haruki Murakami"], pages: 640, ratings_count: 120, release_year: 2004 } },
    { document: { title: "Kafka am Strand", author_names: ["Haruki Murakami"], pages: 12, ratings_count: 1 } },
  ] };
  const fetchFn = fakeFetch({ "api.hardcover.app": JSON.stringify({ data: { search: { results: hits } } }) });
  assert.deepEqual(await findInfo("Kafka am Strand", "", fetchFn, { HARDCOVER_TOKEN: "x" }), { pages: 640, author: "", year: 2004 });
  assert.equal(fetchFn.calls.length, 1);
  // without the key: as before, Open Library and Google
  const other = fakeFetch({ "openlibrary.org": JSON.stringify({ docs: [] }), "googleapis.com": JSON.stringify({ items: [] }) });
  assert.equal(await findInfo("Kafka am Strand", "", other), null);
  assert.equal(other.calls.some((u) => u.includes("hardcover")), false);
});
