// Tests for the page count of new books (without internet, with faked answers).
import assert from "node:assert/strict";
import { test } from "node:test";

import { cachedInfo, findInfo, infoFromGoogle, infoFromOpenlibrary, workTitles } from "../../server/book_info.js";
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

test("reads page count and author from the answers", () => {
  assert.deepEqual(infoFromOpenlibrary({ docs: [{}, { number_of_pages_median: 352, author_name: ["Christopher Paolini"] }] }),
    { pages: 352, author: "Christopher Paolini", year: null });
  assert.equal(infoFromOpenlibrary({ docs: [] }), null);
  assert.deepEqual(infoFromGoogle({ items: [{ volumeInfo: { pageCount: 210, authors: ["Paul Maar"] } }] }),
    { pages: 210, author: "Paul Maar", year: null });
});

test("matching title and the work with the most editions, plus the year", () => {
  const data = { docs: [
    { title: "Pippi Langstrumpf", author_name: ["Hermann Nielson"], edition_count: 2, number_of_pages_median: 120 },
    { title: "Pippi Långstrump", author_name: ["Astrid Lindgren"], edition_count: 1 },
    { title: "Pippi Langstrumpf", author_name: ["Astrid Lindgren"], edition_count: 180, number_of_pages_median: 158, first_publish_year: 1945 },
    { title: "Alles über Pippi", author_name: ["Jemand"], edition_count: 900, number_of_pages_median: 40 },
  ] };
  assert.deepEqual(infoFromOpenlibrary(data, "Pippi Langstrumpf (Pippi Langstrumpf, #1)"), { pages: 158, author: "Astrid Lindgren", year: 1945 });
});

test("Open Library first, otherwise Google", async () => {
  const fetchFn = fakeFetch({ "openlibrary.org": JSON.stringify({ docs: [] }),
                              "googleapis.com": JSON.stringify({ items: [{ volumeInfo: { pageCount: 99 } }] }) });
  assert.deepEqual(await findInfo("Die vergessene Welt", "", fetchFn), { pages: 99, author: "", year: null });
  assert.equal(fetchFn.calls.length, 2);
  assert.equal(await findInfo("X", "", fakeFetch({ "openlibrary.org": 500, "googleapis.com": 503 })), null);
});

test("remembers results, also 'nothing found'", async () => {
  const db = fakeD1();
  const fetchFn = fakeFetch({ "openlibrary.org": JSON.stringify({ docs: [{ number_of_pages_median: 120 }] }) });
  assert.deepEqual(await cachedInfo(db, "Sams in Gefahr (Sams #5)", "Paul Maar", 1000, fetchFn), { pages: 120, author: "", year: null });
  assert.deepEqual(await cachedInfo(db, "Sams in Gefahr (Sams #5)", "Paul Maar", 2000, fetchFn), { pages: 120, author: "", year: null });
  assert.equal(fetchFn.calls.length, 1);
  const none = fakeFetch({});
  const later = Date.UTC(2026, 11, 7);   // after 4.1.4: "nothing found" from before counts no more
  assert.equal(await cachedInfo(db, "Gibt es nicht", "", later, none), null);
  assert.equal(await cachedInfo(db, "Gibt es nicht", "", later + 5000, none), null);
  assert.equal(none.calls.length, 2);   // once Open Library, once Google, afterwards from the database
});

test("Hardcover first (knows German titles too), pages from the matching book with the most ratings", async () => {
  const hits = { hits: [
    { document: { title: "Kafka am Strand", author_names: ["Haruki Murakami"], pages: 640, ratings_count: 120, release_year: 2004 } },
    { document: { title: "Kafka am Strand", author_names: ["Haruki Murakami"], pages: 12, ratings_count: 1 } },
  ] };
  const fetchFn = fakeFetch({ "api.hardcover.app": JSON.stringify({ data: { search: { results: hits } } }) });
  assert.deepEqual(await findInfo("Kafka am Strand", "", fetchFn, { HARDCOVER_TOKEN: "x" }), { pages: 640, author: "Haruki Murakami", year: 2004 });
  assert.equal(fetchFn.calls.length, 1);
  // without the key: as before, Open Library and Google
  const other = fakeFetch({ "openlibrary.org": JSON.stringify({ docs: [] }), "googleapis.com": JSON.stringify({ items: [] }) });
  assert.equal(await findInfo("Kafka am Strand", "", other), null);
  assert.equal(other.calls.some((u) => u.includes("hardcover")), false);
});

test("Hardcover lists the German title only as an alternative title, or the only hit by the author counts", async () => {
  const english = { title: "Kafka on the Shore", author_names: ["Haruki Murakami"], pages: 467, release_year: 2002,
    alternative_titles: ["Umibe no Kafuka", "Kafka am Strand"] };
  const other = { title: "Norwegian Wood", author_names: ["Haruki Murakami"], pages: 296 };
  const answer = (docs) => fakeFetch({ "api.hardcover.app": JSON.stringify({ data: { search: { results: { hits: docs.map((document) => ({ document })) } } } }) });
  assert.deepEqual(await findInfo("Kafka am Strand", "Haruki Murakami", answer([other, english]), { HARDCOVER_TOKEN: "x" }),
    { pages: 467, author: "Haruki Murakami", year: 2002 });
  // no alternative titles: the only hit by this author counts
  const { alternative_titles, ...plain } = english;
  assert.equal((await findInfo("Kafka am Strand", "Haruki Murakami", answer([plain]), { HARDCOVER_TOKEN: "x" })).pages, 467);
  // two books by the author and none matches: rather nothing from Hardcover (then Open Library and Google)
  const two = fakeFetch({ "api.hardcover.app": JSON.stringify({ data: { search: { results: { hits: [{ document: plain }, { document: other }] } } } }),
    "openlibrary.org": JSON.stringify({ docs: [] }), "googleapis.com": JSON.stringify({ items: [] }) });
  assert.equal(await findInfo("Kafka am Strand", "Haruki Murakami", two, { HARDCOVER_TOKEN: "x" }), null);
});

test("the engine's brief knows the English title: Hardcover is asked with it first, without an author too", async () => {
  const db = fakeD1();
  await db.prepare("CREATE TABLE IF NOT EXISTS works (work TEXT PRIMARY KEY, original TEXT, title_en TEXT, title_de TEXT, author TEXT, year INTEGER, created INTEGER)").run();
  await db.prepare("INSERT INTO works VALUES ('w', 'Umibe no Kafuka', 'Kafka on the Shore', 'Kafka am Strand', 'Haruki Murakami', 2002, 1)").run();
  const doc = { id: 7, title: "Kafka on the Shore", author_names: ["Haruki Murakami"], pages: 467, release_year: 2002, ratings_count: 900 };
  const asked = [];
  const fetchFn = async (url, options) => {
    const q = JSON.parse(options.body).variables.q;
    asked.push(q);
    const hits = q.startsWith("Kafka on the Shore") ? [{ document: doc }] : [];
    return new Response(JSON.stringify({ data: { search: { results: { hits } } } }), { status: 200 });
  };
  const found = await cachedInfo(db, "Kafka am Strand", "", Date.UTC(2026, 11, 7), fetchFn, { HARDCOVER_TOKEN: "x" });
  assert.deepEqual(found, { pages: 467, author: "Haruki Murakami", year: 2002 });
  assert.ok(asked[0].startsWith("Umibe no Kafuka") && asked[1].startsWith("Kafka on the Shore"), asked.join(" / "));
  assert.deepEqual(await workTitles(db, "Kafka am Strand", "Murakami"), ["Umibe no Kafuka", "Kafka on the Shore"]);
  assert.deepEqual(await workTitles(db, "Kafka am Strand", "Kehlmann"), []);
});

test("among all hits for the book the one with the most readers counts (not a German entry with 56 pages)", async () => {
  const german = { title: "Kafka am Strand", author_names: ["Haruki Murakami"], pages: 56, users_count: 3, ratings_count: 1 };
  const english = { title: "Kafka on the Shore", author_names: ["Haruki Murakami"], pages: 467, users_count: 41000, ratings_count: 9000,
    release_year: 2002, alternative_titles: ["Kafka am Strand"] };
  const other = { title: "Norwegian Wood", author_names: ["Haruki Murakami"], pages: 296, users_count: 50000 };
  const fetchFn = fakeFetch({ "api.hardcover.app": JSON.stringify({ data: { search: { results: { hits: [german, other, english].map((document) => ({ document })) } } } }) });
  assert.deepEqual(await findInfo("Kafka am Strand", "", fetchFn, { HARDCOVER_TOKEN: "x" }), { pages: 467, author: "Haruki Murakami", year: 2002 });
});

test("summaries and study guides are not the book (Kafka am Strand by 'der Querleser', 56 pages)", () => {
  const google = { items: [
    { volumeInfo: { title: "Kafka am Strand", subtitle: "Zusammenfassung & Analyse", authors: ["der Querleser"], pageCount: 56 } },
    { volumeInfo: { title: "Kafka am Strand", authors: ["Haruki Murakami"], pageCount: 640 } },
  ] };
  assert.deepEqual(infoFromGoogle(google, "Kafka am Strand"), { pages: 640, author: "Haruki Murakami", year: null });
  const onlySummary = { items: [{ volumeInfo: { title: "Kafka am Strand", authors: ["der Querleser"], pageCount: 56 } }] };
  assert.equal(infoFromGoogle(onlySummary, "Kafka am Strand"), null);
  const ol = { docs: [
    { title: "Kafka am Strand", author_name: ["der Querleser"], number_of_pages_median: 56, edition_count: 3 },
    { title: "Kafka am Strand", author_name: ["Haruki Murakami"], number_of_pages_median: 638, edition_count: 2, first_publish_year: 2002 },
  ] };
  assert.equal(infoFromOpenlibrary(ol, "Kafka am Strand").author, "Haruki Murakami");
});

test("a Hardcover entry without author keeps its pages, the author comes from Open Library", async () => {
  const fetchFn = async (url, options = {}) => {
    if (String(url).includes("hardcover")) {
      const hits = [{ document: { title: "Kafka am Strand", author_names: [], pages: 606, users_count: 40, release_year: 2004 } }];
      return new Response(JSON.stringify({ data: { search: { results: { hits } } } }));
    }
    if (String(url).includes("openlibrary")) {
      return new Response(JSON.stringify({ docs: [{ title: "Kafka am Strand", author_name: ["Haruki Murakami"], number_of_pages_median: 640, edition_count: 5 }] }));
    }
    return new Response("", { status: 503 });
  };
  const found = await findInfo("Kafka am Strand", "", fetchFn, { HARDCOVER_TOKEN: "t" });
  assert.deepEqual(found, { pages: 606, author: "Haruki Murakami", year: 2004 });
});

test("pages of the edition in your language, year and author of the best-known one", async () => {
  const fetchFn = async (url, options = {}) => {
    const q = JSON.parse(options.body || "{}").variables?.q || "";
    const hits = q.startsWith("Kafka on the Shore")
      ? [{ document: { title: "Kafka on the Shore", author_names: ["Haruki Murakami"], pages: 467, users_count: 9000, release_year: 2002 } }]
      : [{ document: { title: "Kafka am Strand", author_names: [], pages: 606, users_count: 40, release_year: 2004, alternative_titles: [] } },
         { document: { title: "Kafka am Strand", author_names: ["Haruki Murakami"], pages: 120, users_count: 2, release_year: 2006 } }];
    return new Response(JSON.stringify({ data: { search: { results: { hits } } } }));
  };
  const found = await findInfo("Kafka am Strand", "", fetchFn, { HARDCOVER_TOKEN: "t" }, ["Kafka on the Shore"]);
  assert.deepEqual(found, { pages: 606, author: "Haruki Murakami", year: 2002 });
  // reading the English title: the English pages
  const english = await findInfo("Kafka on the Shore", "", fetchFn, { HARDCOVER_TOKEN: "t" });
  assert.equal(english.pages, 467);
});

test("without an author: a Goodreads series decides whose book it is, and same-title books by others are no guess", async () => {
  const munro = { title: "Himmel und Hölle", author_names: ["Alice Munro"], pages: 512, users_count: 40, release_year: 2001 };
  const blackman = { title: "Himmel und Hölle", author_names: ["Malorie Blackman"], pages: 480, users_count: 30, release_year: 2008 };
  const asked = [];
  const fetchFn = async (url, options = {}) => {
    const body = JSON.parse(options.body || "{}");
    asked.push(body.variables.q);
    const hits = /Series/.test(body.query)
      ? [{ document: { name: "Noughts & Crosses", author_name: "Malorie Blackman" } }]
      : [munro, blackman].filter((d) => !/Blackman/.test(body.variables.q) || d === blackman).map((document) => ({ document }));
    return new Response(JSON.stringify({ data: { search: { results: { hits } } } }));
  };
  const env = { HARDCOVER_TOKEN: "t" };
  assert.deepEqual(await findInfo("Himmel und Hölle (Noughts & Crosses, #1)", "", fetchFn, env), { pages: 480, author: "Malorie Blackman", year: 2008 });
  assert.equal(asked[0], "Noughts & Crosses");
  // the title alone: two people with about as many readers
  assert.equal(await findInfo("Himmel und Hölle", "", fetchFn, env), null);
  // a series Hardcover does not know: nothing rather than a guess
  const none = async () => new Response(JSON.stringify({ data: { search: { results: { hits: [] } } } }));
  assert.equal(await findInfo("Himmel und Hölle (Noughts & Crosses, #1)", "", none, env), null);
});
