// Tests for "Leute wie du" and Hardcover, without internet: Open Library and Hardcover are faked.
import assert from "node:assert/strict";
import { test } from "node:test";

import { authHeader, cachedHardcover, hardcoverStatus, matchHardcover } from "../../server/hardcover.js";
import { booksFromSearch, countTogether, peopleLikeYou, usableLists, workKeyFrom, worksInList } from "../../server/people.js";
import { poolBooks } from "../../server/pool.js";
import { fakeD1 } from "./fake_d1.mjs";

const answer = (data, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => data });

test("people like you: finding the work, filtering lists, counting together", () => {
  const search = { docs: [{ key: "/works/OL1W", title: "Normal People", author_name: ["Sally Rooney"] }] };
  assert.equal(workKeyFrom(search, "Normal People", "Sally Rooney"), "/works/OL1W");
  assert.equal(workKeyFrom({ docs: [] }, "X", "Y"), "");
  const lists = usableLists({ entries: [{ url: "/people/a/lists/OL1L", seed_count: 2 }, { url: "/people/b/lists/OL2L", seed_count: 40 },
    { url: "/people/c/lists/OL3L", seed_count: 1361 }, { url: "/people/d/lists/OL4L", seed_count: 8 }] });
  assert.deepEqual(lists.map((l) => l.url), ["/people/d/lists/OL4L", "/people/b/lists/OL2L"]);   // kleine zuerst, riesige raus
  assert.deepEqual(worksInList({ entries: [{ url: "/works/OL5W" }, { url: "/books/OL9M" }, { url: "/authors/OL1A" }] }), ["/works/OL5W"]);
  const counted = countTogether([
    { works: ["/works/OL1W", "/works/OL5W", "/works/OL6W"], size: 3, favourite: "Normal People" },
    { works: ["/works/OL5W", "/works/OL7W"], size: 30, favourite: "Normal People" },
  ], new Set(["/works/OL1W"]));
  assert.equal(counted[0].work, "/works/OL5W");
  assert.equal(counted[0].lists, 2);
  assert.equal(counted[0].with, "Normal People");
  assert.ok(!counted.some((c) => c.work === "/works/OL1W"));
  const books = booksFromSearch({ docs: [{ key: "/works/OL5W", title: "Intermezzo (Roman)", author_name: ["Sally Rooney"], first_publish_year: 2024, isbn: ["9783630877990"], language: ["eng", "ger"] }] }, counted);
  assert.equal(books[0].title, "Intermezzo");
  assert.equal(books[0].isbn, "9783630877990");
});

test("people like you: the whole flow ends in the pool, known books stay out", async () => {
  const env = { DB: fakeD1() };
  const urls = [];
  const fetchFn = async (url) => {
    urls.push(String(url));
    const u = new URL(url);
    if (u.pathname === "/search.json" && u.searchParams.get("title")) return answer({ docs: [{ key: "/works/OL1W", title: "Normal People", author_name: ["Sally Rooney"] }] });
    if (u.pathname === "/works/OL1W/lists.json") return answer({ entries: [{ url: "/people/a/lists/OL1L", seed_count: 4 }, { url: "/people/b/lists/OL2L", seed_count: 5 }] });
    if (u.pathname.endsWith("/seeds.json")) return answer({ entries: [{ url: "/works/OL1W" }, { url: "/works/OL5W" }, { url: "/works/OL6W" }, { url: "/works/OL8W" }] });
    if (u.pathname === "/search.json" && u.searchParams.get("q")) {
      assert.ok(u.searchParams.get("q").startsWith("key:("));
      return answer({ docs: [
        { key: "/works/OL5W", title: "Intermezzo", author_name: ["Sally Rooney"], first_publish_year: 2024 },
        { key: "/works/OL6W", title: "Kairos", author_name: ["Jenny Erpenbeck"], first_publish_year: 2021 },
        { key: "/works/OL8W", title: "Brooklyn", author_name: ["Colm Tóibín"], first_publish_year: 2009 },
      ] });
    }
    return answer({}, false);
  };
  const result = await peopleLikeYou(env, { favourites: [{ title: "Normal People", author: "Sally Rooney" }], exclude: ["Kairos"] }, { fetchFn, now: 5 });
  assert.deepEqual(result.books.map((b) => b.title).sort(), ["Brooklyn", "Intermezzo"]);
  assert.equal(result.books[0].source, "Leute wie du: Normal People");
  assert.equal(result.lists, 2);
  assert.ok(urls.length <= 40);
  const pool = await poolBooks(env.DB);
  assert.equal(pool.length, 2);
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
    return answer({ data: { search: { results: { hits: [{ document: { title, author_names: ["A. Autorin"], rating: 4.2, ratings_count: 50 } }] } } } });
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
  const status = await hardcoverStatus({ HARDCOVER_TOKEN: "x" }, async () => answer({ errors: [{ message: "Unable to verify token" }] }));
  assert.equal(status.ok, false);
  assert.ok(status.message.includes("Unable to verify"));
  assert.equal((await hardcoverStatus({})).configured, false);
});

// ============================================================
// Gemini first, Groq as a fallback
// ============================================================

import { ask, sortGeminiModels } from "../../server/llm.js";
import { searchTitles } from "../../server/people.js";

test("ordering Gemini models: newest first, within a version stable before preview (since 3.18.1), lite after, no image/speech models", () => {
  const order = sortGeminiModels(["models/gemini-2.0-flash", "gemini-2.5-flash-lite", "gemini-2.5-flash", "gemini-2.5-pro",
    "gemini-2.5-flash-image", "gemini-2.5-flash-preview-tts", "text-embedding-004", "gemini-3-flash-preview", "gemini-3-flash"]);
  assert.deepEqual(order, ["gemini-3-flash", "gemini-3-flash-preview", "gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.0-flash"]);
});

test("AI: Gemini first, Groq at the limit", async () => {
  const calls = [];
  const fetchFn = async (url, init) => {
    const u = String(url);
    calls.push(u.includes("googleapis") ? "gemini" : "groq");
    if (u.endsWith("/models")) {
      return { ok: true, json: async () => ({ data: u.includes("googleapis") ? [{ id: "gemini-2.5-flash" }, { id: "gemini-2.5-flash-lite" }] : [{ id: "llama-3.3-70b-versatile" }] }) };
    }
    if (u.includes("googleapis")) {
      if (limit) return { ok: false, status: 429, text: async () => "quota" };
      return { ok: true, json: async () => ({ choices: [{ message: { content: "von Gemini" } }] }) };
    }
    return { ok: true, json: async () => ({ choices: [{ message: { content: "von Groq" } }] }) };
  };
  let limit = false;
  const env = { GEMINI_API_KEY: "g", GROQ_API_KEY: "q" };
  const first = await ask(env, [{ role: "user", content: "hi" }], { fetchFn });
  assert.equal(first.provider, "gemini");
  assert.equal(first.text, "von Gemini");
  limit = true;
  const second = await ask(env, [{ role: "user", content: "hi" }], { fetchFn });
  assert.equal(second.provider, "groq");
  assert.equal(second.text, "von Groq");
  // only Groq set
  const third = await ask({ GROQ_API_KEY: "q" }, [{ role: "user", content: "hi" }], { fetchFn });
  assert.equal(third.provider, "groq");
  await assert.rejects(() => ask({}, [], { fetchFn }));
});

test("people like you (since 3.18): searches with the original title, without AI translation", () => {
  assert.deepEqual(searchTitles({ title: "Hundert Jahre Einsamkeit", original: "Cien años de soledad" }), ["Cien años de soledad", "Hundert Jahre Einsamkeit"]);
  assert.deepEqual(searchTitles({ title: "Normal People", original: "Normal People" }), ["Normal People"]);
  assert.deepEqual(searchTitles({ title: "X" }), ["X"]);
});
