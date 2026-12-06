// "People like you": readers with similar books on Hardcover lists.
import assert from "node:assert/strict";
import { test } from "node:test";
import { authHeader, cachedHardcover, hardcoverStatus, matchHardcover } from "../../server/hardcover.js";
import { booksFromSearch, countTogether, peopleLikeYou, usableLists, workKeyFrom, worksInList, searchTitles } from "../../server/people.js";
import { poolBooks } from "../../server/pool.js";
import { fakeD1 } from "./fake_d1.mjs";
import { ask, sortGeminiModels } from "../../server/llm.js";

const httpAnswer = (data, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => data });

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
    if (u.pathname === "/search.json" && u.searchParams.get("title")) return httpAnswer({ docs: [{ key: "/works/OL1W", title: "Normal People", author_name: ["Sally Rooney"] }] });
    if (u.pathname === "/works/OL1W/lists.json") return httpAnswer({ entries: [{ url: "/people/a/lists/OL1L", seed_count: 4 }, { url: "/people/b/lists/OL2L", seed_count: 5 }] });
    if (u.pathname.endsWith("/seeds.json")) return httpAnswer({ entries: [{ url: "/works/OL1W" }, { url: "/works/OL5W" }, { url: "/works/OL6W" }, { url: "/works/OL8W" }] });
    if (u.pathname === "/search.json" && u.searchParams.get("q")) {
      assert.ok(u.searchParams.get("q").startsWith("key:("));
      return httpAnswer({ docs: [
        { key: "/works/OL5W", title: "Intermezzo", author_name: ["Sally Rooney"], first_publish_year: 2024 },
        { key: "/works/OL6W", title: "Kairos", author_name: ["Jenny Erpenbeck"], first_publish_year: 2021 },
        { key: "/works/OL8W", title: "Brooklyn", author_name: ["Colm Tóibín"], first_publish_year: 2009 },
      ] });
    }
    return httpAnswer({}, false);
  };
  const result = await peopleLikeYou(env, { favourites: [{ title: "Normal People", author: "Sally Rooney" }], exclude: ["Kairos"] }, { fetchFn, now: 5 });
  assert.deepEqual(result.books.map((b) => b.title).sort(), ["Brooklyn", "Intermezzo"]);
  assert.equal(result.books[0].source, "Leute wie du: Normal People");
  assert.equal(result.lists, 2);
  assert.ok(urls.length <= 40);
  const pool = await poolBooks(env.DB);
  assert.equal(pool.length, 2);
});

test("people like you: searches with the original title, without AI translation", () => {
  assert.deepEqual(searchTitles({ title: "Hundert Jahre Einsamkeit", original: "Cien años de soledad" }), ["Cien años de soledad", "Hundert Jahre Einsamkeit"]);
  assert.deepEqual(searchTitles({ title: "Normal People", original: "Normal People" }), ["Normal People"]);
  assert.deepEqual(searchTitles({ title: "X" }), ["X"]);
});
