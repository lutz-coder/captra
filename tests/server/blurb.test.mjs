// Tests for the blurb (without internet, with faked answers).
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  blurbFromOpenlibraryWork, cachedDetails, cleanText, detailsFromGoogle, findDetails, sameBook,
} from "../../server/blurb.js";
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

const LONG = "Momo lebt in einem alten Amphitheater am Rand der Stadt und kann so gut zuhören wie niemand sonst.";
const momo = (extra) => ({ volumeInfo: { title: "Momo", authors: ["Michael Ende"], ...extra } });

test("turns HTML into plain text and cuts long texts at the end of a sentence", () => {
  assert.equal(cleanText("<p>Erster &amp; Absatz.</p><p>Zweiter<br>Teil</p>"), "Erster & Absatz.\n\nZweiter\nTeil");
  const long = cleanText("Ein Satz. ".repeat(400));
  assert.ok(long.length < 2100);
  assert.ok(long.endsWith(". …"));
  // Nested tags leave no tag behind, and "&amp;lt;" is decoded once only (CodeQL: incomplete sanitization)
  assert.equal(cleanText("A<scr<b>ipt>B</scr</b>ipt>C"), "ABC");
  assert.equal(cleanText("&amp;lt;b&amp;gt; &lt;i&gt; &#228; &#x2014; &nbsp;x"), "&lt;b&gt; <i> ä — x");
});

test("only the same book counts: title and author must match", () => {
  assert.ok(sameBook("Momo", ["Michael Ende"], "Momo (Kinderbuch)", "Michael Ende"));
  assert.ok(sameBook("Momo oder Die seltsame Geschichte", ["M. Ende"], "Momo", "Michael Ende"));
  assert.ok(sameBook("Die Rebellin", ["Trudi Canavan"], "Die Rebellin (Die Gilde der Schwarzen Magier, #1)", ""));
  assert.ok(!sameBook("Momo", ["Anna Müller"], "Momo", "Michael Ende"));
  assert.ok(!sameBook("Momologie", ["Michael Ende"], "Momo", "Michael Ende"));
  assert.ok(!sameBook("Momo - Lektürehilfe", ["Michael Ende"], "Momo", "Michael Ende"));
});

test("Google: German text first, other books and texts that are too short do not count", () => {
  const data = { items: [
    { volumeInfo: { title: "Momo", authors: ["Someone Else"], language: "de", description: "Ganz anderes Buch mit langer Beschreibung hier." } },
    momo({ language: "en", description: "An English description that is long enough to count here.", publishedDate: "2005" }),
    momo({ language: "de", description: "kurz" }),
    momo({ language: "de", description: LONG, publishedDate: "1973-01-01", pageCount: 304 }),
  ] };
  assert.deepEqual(detailsFromGoogle(data, "Momo", "Michael Ende"), { text: LONG, year: 1973, pages: 304 });
  assert.deepEqual(detailsFromGoogle({}, "Momo", ""), { text: "", year: null, pages: null });
  assert.equal(blurbFromOpenlibraryWork({ description: { type: "/type/text", value: LONG } }), LONG);
});

test("ISBN first, then title, then Open Library (with first edition year)", async () => {
  const fetchFn = fakeFetch({
    "isbn%3A": JSON.stringify({ items: [] }),
    "googleapis.com": JSON.stringify({ items: [] }),
    "openlibrary.org/search": JSON.stringify({ docs: [
      { key: "/works/OL2W", title: "Momo", author_name: ["Jemand"] },
      { key: "/works/OL1W", title: "Momo", author_name: ["Michael Ende"], first_publish_year: 1973, number_of_pages_median: 300 },
    ] }),
    "openlibrary.org/works/OL1W.json": JSON.stringify({ description: LONG }),
  });
  assert.deepEqual(await findDetails("9783522202602", "Momo", "Michael Ende", fetchFn), { text: LONG, year: 1973, pages: 300, trouble: [] });
  assert.equal(fetchFn.calls.length, 4);
});

test("remembers results, also 'nothing found'", async () => {
  const db = fakeD1();
  const fetchFn = fakeFetch({ "googleapis.com": JSON.stringify({ items: [momo({ description: LONG, publishedDate: "1973", pageCount: 304 })] }) });
  const want = { text: LONG, year: 1973, pages: 304 };
  assert.deepEqual(await cachedDetails(db, "", "Momo", "Michael Ende", 1000, fetchFn), want);
  assert.deepEqual(await cachedDetails(db, "", "Momo", "Michael Ende", 2000, fetchFn), want);
  assert.equal(fetchFn.calls.length, 1);
  const none = fakeFetch({});
  const empty = { text: "", year: null, pages: null };
  assert.deepEqual(await cachedDetails(db, "123", "Gibt es nicht", "", 1000, none), empty);
  assert.deepEqual(await cachedDetails(db, "123", "Gibt es nicht", "", 5000, none), empty);
  assert.equal(none.calls.length, 3);   // Google ISBN, Google title, Open Library; afterwards from the database
});

test("Google daily limit (429): remember nothing, search again next time", async () => {
  const db = fakeD1();
  const limited = fakeFetch({ "googleapis.com": 429, "openlibrary.org/search": JSON.stringify({ docs: [] }) });
  const found = await findDetails("", "Momo", "Michael Ende", limited);
  assert.deepEqual(found.trouble, ["www.googleapis.com 429"]);
  assert.deepEqual(await cachedDetails(db, "", "Momo", "Michael Ende", 1000, limited), { text: "", year: null, pages: null });
  const ok = fakeFetch({ "googleapis.com": JSON.stringify({ items: [momo({ description: LONG })] }) });
  assert.equal((await cachedDetails(db, "", "Momo", "Michael Ende", 2000, ok)).text, LONG);
  assert.ok(ok.calls[0].includes("googleapis.com"));   // really searched again, not from the database
});
