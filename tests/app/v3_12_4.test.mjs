// Tests for publication years. Shifted AI answers are dropped (the AI repeats the title),
// and a year before the author's 12th birthday is impossible.
import assert from "node:assert/strict";
import { test } from "node:test";

import { parseSeries, sameTitle, SERIES_PER_CALL } from "../../server/series_check.js";
import { firstYear, setSeriesLookup, withFirstYear } from "../../public/js/stats/series.js";

test("shifted answer: if the repeated title does not match, it does not count", () => {
  // this is how it happened live: "Das Lied des Achill" got "The Hitchhiker's Guide to the Galaxy" (1979)
  const text = JSON.stringify([
    { n: 1, t: "Per Anhalter durch die Galaxis", o: "The Hitchhiker's Guide to the Galaxy", j: 1979, g: 1952, r: "", b: 0 },
    { n: 2, t: "Die Odyssee", o: "Odyssey", j: 0, g: 0, r: "", b: 0 },
  ]);
  const result = parseSeries(text, 2, 2026, ["Das Lied des Achill", "Odyssee"]);
  assert.equal(result[1], undefined);          // dropped, asked again later
  assert.equal(result[2].original, "Odyssey");   // a leading article does not count: "Die Odyssee" = "Odyssee"
  assert.ok(sameTitle("Das Lied des Achill", "Das Lied des Achill"));
  assert.ok(sameTitle("Die Novizin", "Die Novizin (Die Gilde der Schwarzen Magier, #2)"));
  assert.ok(!sameTitle("Circe", "Das Lied des Achill"));
  assert.ok(!sameTitle("", "Circe"));
  assert.ok(SERIES_PER_CALL <= 20);
});

test("birth year: a publication year before the 12th birthday is dropped", () => {
  const text = JSON.stringify([
    { n: 1, t: "Das Lied des Achill", o: "The Song of Achilles", j: 1979, g: 1978, r: "", b: 0 },
    { n: 2, t: "Circe", o: "Circe", j: 2018, g: 1978, r: "", b: 0 },
  ]);
  const result = parseSeries(text, 2, 2026, ["Das Lied des Achill", "Circe"]);
  assert.equal(result[1].year, 0);
  assert.equal(result[1].born, 1978);
  assert.equal(result[2].year, 2018);
});

test("app: impossible years from Goodreads or the pool are dropped, better no year than a wrong one", () => {
  setSeriesLookup((b) => ({
    "Das Lied des Achill": { name: "", n: 0, original: "The Song of Achilles", year: 0, born: 1978 },
    Circe: { name: "", n: 0, original: "Circe", year: 2018, born: 1978 },
  })[b.title] || null);
  const achill = { title: "Das Lied des Achill", author: "Madeline Miller", year: 1979 };
  assert.equal(firstYear(achill), null);
  assert.deepEqual(withFirstYear(achill), { ...achill, year: null, editionYear: 1979 });
  assert.equal(firstYear({ title: "Das Lied des Achill", author: "Madeline Miller", year: 2011 }), 2011);
  assert.equal(firstYear({ title: "Circe", author: "Madeline Miller", year: 2019 }), 2018);
  assert.equal(firstYear({ title: "Odyssee", author: "Homer", year: -800 }), -800);   // Antike bleibt
  setSeriesLookup(null);
});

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
