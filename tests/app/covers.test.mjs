// Covers.
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseSeries, sameTitle, SERIES_PER_CALL } from "../../server/series_check.js";
import { firstYear, setSeriesLookup, withFirstYear } from "../../public/js/stats/series.js";

test("covers: Hardcover as the last attempt, also with the original title", async () => {
  const { hardcoverCover } = await import("../../server/cover_cache.js");
  const asked = [];
  const fetchFn = async (url, options = {}) => {
    if (String(url).includes("api.hardcover.app")) {
      const q = JSON.parse(options.body).variables.q;
      asked.push(q);
      const hits = q.startsWith("Out of Darkness") ? [{ document: { title: "Out of Darkness", author_names: ["Ashley Hope Pérez"], image: { url: "https://assets.hardcover.app/ood.jpg" } } }] : [];
      return new Response(JSON.stringify({ data: { search: { results: { hits } } } }), { status: 200 });
    }
    return new Response(new Uint8Array(5000), { status: 200, headers: { "Content-Type": "image/jpeg" } });
  };
  const env = { HARDCOVER_TOKEN: "test" };
  const found = await hardcoverCover(env, "Aus der Dunkelheit", "Out of Darkness", "Ashley Hope Pérez", fetchFn);
  assert.equal(found.url, "https://assets.hardcover.app/ood.jpg");
  assert.equal(asked.length, 2);   // the German title first, then the original title
  assert.equal(await hardcoverCover({}, "x", "", "y", fetchFn), null);   // without a key: nothing
});
