// Hardcover data: library, moods, popularity, search.
import assert from "node:assert/strict";
import { test } from "node:test";
import { cachedHardcover, communityTags, hardcoverLibrary, hardcoverTrending, matchHardcover, authHeader, hardcoverStatus } from "../../server/hardcover.js";
import { parseNotes } from "../../server/review_tone.js";
import { fakeD1 } from "./fake_d1.mjs";
import { candidateKey } from "../../public/js/stats/recommend.js";
import { run } from "../../engine/compute.mjs";
import { importBooks } from "../../server/books.js";
import { makeBook } from "../../public/js/data/books.js";
import { booksFromSearch, countTogether, peopleLikeYou, usableLists, workKeyFrom, worksInList, searchTitles } from "../../server/people.js";
import { poolBooks } from "../../server/pool.js";
import { ask, sortGeminiModels } from "../../server/llm.js";

const jsonAnswer = (data) => ({ ok: true, status: 200, json: async () => data });

const httpAnswer = (data, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => data });

test("Hardcover: not found, then searched with the original title, also later", async () => {
  const asked = [];
  const answer = (data) => ({ ok: true, status: 200, json: async () => data });
  const fetchFn = async (url, init) => {
    const { variables } = JSON.parse(init.body);
    asked.push(variables.q);
    const hits = variables.q.startsWith("A Little Life")
      ? [{ document: { title: "A Little Life", author_names: ["Hanya Yanagihara"], rating: 4.3, ratings_count: 900 } }] : [];
    return answer({ data: { search: { results: { hits } } } });
  };
  const env = { DB: fakeD1(), HARDCOVER_TOKEN: "geheim" };
  const book = { key: "k1", title: "Ein wenig Leben", author: "Hanya Yanagihara" };
  const first = await cachedHardcover(env, [book], { fetchFn });
  assert.equal(first.info.k1, null);
  assert.equal(asked.length, 1);
  // later the app knows the original title: right away again, not only after 14 days
  const second = await cachedHardcover(env, [{ ...book, original: "A Little Life" }], { fetchFn });
  assert.equal(second.info.k1.rating, 4.3);
  assert.equal(asked.length, 2, "ab 3.13.2 zuerst mit dem Original, genug Bewertungen: kein zweiter Versuch");
  assert.ok(asked[1].startsWith("A Little Life"));
  const third = await cachedHardcover(env, [{ ...book, original: "A Little Life" }], { fetchFn });
  assert.equal(asked.length, 2, "gefunden: gemerkt");
  assert.equal(third.info.k1.rating, 4.3);
});

test("original title first, among matching hits the one with the most ratings", async () => {
  const asked = [];
  const answer = (data) => ({ ok: true, status: 200, json: async () => data });
  const doc = (title, rating, ratings) => ({ document: { title, author_names: ["Alexandre Dumas"], rating, ratings_count: ratings } });
  const fetchFn = async (url, init) => {
    const { variables } = JSON.parse(init.body);
    asked.push(variables.q);
    const hits = variables.q.startsWith("The Three Musketeers")
      ? [doc("The Three Musketeers", 4.5, 3), doc("The Three Musketeers", 4.0, 664)]
      : [doc("Die drei Musketiere", 4.5, 3)];
    return answer({ data: { search: { results: { hits } } } });
  };
  const env = { DB: fakeD1(), HARDCOVER_TOKEN: "geheim" };
  // already stored: the small German entry, searched without the original title
  const book = { key: "m1", title: "Die drei Musketiere", author: "Alexandre Dumas" };
  const old = await cachedHardcover(env, [book], { fetchFn });
  assert.equal(old.info.m1.ratings, 3);
  // now with the original title: searched again, the big entry wins
  const now = await cachedHardcover(env, [{ ...book, original: "The Three Musketeers" }], { fetchFn });
  assert.ok(asked[1].startsWith("The Three Musketeers"));
  assert.equal(now.info.m1.ratings, 664);
  assert.equal(now.info.m1.rating, 4);
  assert.equal(asked.length, 2);
});

test("moods, genres and content warnings from the search and from cached_tags", () => {
  assert.deepEqual(communityTags({ moods: ["dark", "", 3], genres: ["Fiction"], content_warnings: ["Death"] }),
    { moods: ["dark"], genres: ["Fiction"], warnings: ["Death"] });
  assert.deepEqual(communityTags({ cached_tags: { Mood: [{ tag: "funny", count: 9 }], "Content Warning": [{ tag: "Grief" }] } }),
    { moods: ["funny"], genres: [], warnings: ["Grief"] });
  const hit = matchHardcover({ search: { results: { hits: [{ document: { id: 7, title: "Circe", author_names: ["Madeline Miller"],
    rating: 4.2, ratings_count: 3000, moods: ["reflective"], content_warnings: ["Violence"] } }] } } }, "Circe", "Madeline Miller");
  assert.equal(hit.id, 7);
  assert.deepEqual(hit.moods, ["reflective"]);
  assert.deepEqual(hit.warnings, ["Violence"]);
});

test("Hardcover: old hits without moods are searched again once", async () => {
  const env = { DB: fakeD1(), HARDCOVER_TOKEN: "x" };
  const now = Date.now();
  await env.DB.prepare("INSERT INTO hardcover_books (key, data, checked) VALUES (?, ?, ?)")
    .bind("circe|miller", JSON.stringify({ rating: 4.2, ratings: 3000, orig: false }), now).run();
  let calls = 0;
  const fetchFn = async () => {
    calls += 1;
    return jsonAnswer({ data: { search: { results: { hits: [{ document: { title: "Circe", author_names: ["Madeline Miller"], rating: 4.2, ratings_count: 3000, moods: ["reflective"] } }] } } } });
  };
  const book = { key: "circe|miller", title: "Circe", author: "Madeline Miller" };
  const first = await cachedHardcover(env, [book], { fetchFn, now });
  assert.equal(calls, 1);
  assert.deepEqual(first.info["circe|miller"].moods, ["reflective"]);
  await cachedHardcover(env, [book], { fetchFn, now });
  assert.equal(calls, 1, "danach nicht mehr");
});

test("Hardcover library: page by page, without cached_tags if the query fails with it", async () => {
  const queries = [];
  const item = (id) => ({ edition: { isbn_13: "978" + id, title: `Ausgabe ${id}` },
    book: { id, title: `Buch ${id}`, rating: 4, ratings_count: 10, users_count: 20, contributions: [{ author: { name: "A B" } }] } });
  const fetchFn = async (url, init) => {
    const { query, variables } = JSON.parse(init.body);
    queries.push([query.includes("cached_tags"), variables.offset]);
    if (query.includes("cached_tags")) return jsonAnswer({ errors: [{ message: "field 'cached_tags' not found" }] });
    const items = variables.offset === 0 ? Array.from({ length: 100 }, (_, i) => item(i + 1)) : [item(101)];
    return jsonAnswer({ data: { me: [{ user_books: items }] } });
  };
  const result = await hardcoverLibrary({ HARDCOVER_TOKEN: "x" }, fetchFn);
  assert.equal(result.books.length, 101);
  assert.equal(result.tags, false);
  assert.deepEqual(queries, [[true, 0], [false, 0], [false, 100]]);
  assert.deepEqual(result.books[0], { id: 1, title: "Buch 1", author: "A B", edition: "Ausgabe 1", isbn: "9781", rating: 4, ratings: 10,
    readers: 20, year: 0, pages: 0, slug: "", moods: [], genres: [], warnings: [] });
});

test("Hardcover: key with or without Bearer, hits from the search", () => {
  assert.equal(authHeader("abc"), "Bearer abc");
  assert.equal(authHeader("Bearer abc"), "Bearer abc");
  assert.equal(authHeader("bearer  abc "), "Bearer abc");
  assert.equal(authHeader(""), "");
  const data = { search: { results: { hits: [
    { document: { title: "Anderes Buch", author_names: ["Niemand"], rating: 3 } },
    { document: { title: "Normal People", author_names: ["Sally Rooney"], rating: 3.874, ratings_count: 2310, users_count: 9100, release_year: 2018, pages: 273, isbns: ["9780571334650"], slug: "normal-people" } },
  ] } } };
  const hit = matchHardcover(data, "Normal People", "Sally Rooney");
  assert.equal(hit.rating, 3.87);
  assert.equal(hit.ratings, 2310);
  assert.equal(hit.slug, "normal-people");
  // as text (that is how it sometimes comes) works too
  assert.equal(matchHardcover({ search: { results: JSON.stringify(data.search.results) } }, "Normal People", "Sally Rooney").readers, 9100);
  assert.equal(matchHardcover({ search: { results: null } }, "X", "Y"), null);
});

test("Hardcover: remember, report errors, ask nothing without a key", async () => {
  const books = Array.from({ length: 12 }, (_, i) => ({ key: `k${i}`, title: `Buch ${i}`, author: "A. Autorin" }));
  let calls = 0;
  const fetchFn = async (url, init) => {
    calls++;
    assert.equal(init.headers.authorization, "Bearer geheim");
    const { variables } = JSON.parse(init.body);
    const title = variables.q.replace(" A. Autorin", "");
    return httpAnswer({ data: { search: { results: { hits: [{ document: { title, author_names: ["A. Autorin"], rating: 4.2, ratings_count: 50 } }] } } } });
  };
  const env = { DB: fakeD1(), HARDCOVER_TOKEN: "geheim" };
  const first = await cachedHardcover(env, books, { fetchFn });
  assert.equal(calls, 10);
  assert.equal(first.pending, 2);
  assert.equal(first.info.k0.rating, 4.2);
  const second = await cachedHardcover(env, books, { fetchFn });
  assert.equal(calls, 12);
  assert.equal(second.pending, 0);
  assert.equal(Object.keys(second.info).length, 12);
  const none = await cachedHardcover({ DB: fakeD1() }, books, { fetchFn });
  assert.equal(none.unavailable, true);
  assert.equal(calls, 12);
  const status = await hardcoverStatus({ HARDCOVER_TOKEN: "x" }, async () => httpAnswer({ errors: [{ message: "Unable to verify token" }] }));
  assert.equal(status.ok, false);
  assert.ok(status.message.includes("Unable to verify"));
  assert.equal((await hardcoverStatus({})).configured, false);
});
