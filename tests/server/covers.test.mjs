// Tests for the cover search (without internet, with faked answers).
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { coverResponse, goodreadsImageUrl } from "../../server/cover_cache.js";
import { CoverSearchIncomplete, findCover, resetGooglePause } from "../../server/cover_search.js";
import * as src from "../../server/cover_sources.js";
import { fakeD1 } from "./fake_d1.mjs";
import { dnaPrompt, parseDna } from "../../server/dna.js";
import { cachedTone, parseTone, plainText, toneKey } from "../../server/review_tone.js";

const IMAGE = new Uint8Array(5000).fill(120);   // looks like an image for the test

// Delivers the answer for every address that contains a key; otherwise 404.
// An answer can be a number (status code), "timeout", a text (JSON/XML) or an image.
function fakeFetch(answers) {
  const calls = [];
  const fetchFn = async (url) => {
    calls.push(url);
    for (const [part, answer] of Object.entries(answers)) {
      if (!url.includes(part)) continue;
      if (answer === "timeout") throw new Error("The operation timed out");
      if (typeof answer === "number") return new Response("", { status: answer });
      if (answer instanceof Uint8Array) return new Response(answer, { headers: { "Content-Type": "image/jpeg" } });
      return new Response(answer);
    }
    return new Response("", { status: 404 });
  };
  fetchFn.calls = calls;
  return fetchFn;
}

beforeEach(() => resetGooglePause());

test("helpers: search title, last name, Google address", () => {
  assert.equal(src.searchTitle("»Mama, bitte lern Deutsch«: Unser Eingliederungsversuch"), "Mama, bitte lern Deutsch");
  assert.equal(src.searchTitle("Buch B (Reihe, #2)"), "Buch B");
  assert.equal(src.searchTitle("Am Ende ist es ein Anfang"), "Am Ende ist es ein Anfang");
  assert.equal(src.lastName("Heinrich von Kleist"), "Kleist");
  assert.ok(src.googleQueryUrl("9780000000001", "T", "A").includes("isbn%3A978"));
  assert.ok(src.googleQueryUrl("", "Momo", "Michael Ende").includes("intitle"));
  assert.equal(src.cacheName("../12 34"), "1234");
});

test("helpers: reading answers from Google, Open Library, DNB and Apple", () => {
  const google = { items: [{ volumeInfo: { imageLinks: { thumbnail: "http://books.google.com/x?id=1&edge=curl" } } }] };
  assert.equal(src.coverFromGoogle(google), "https://books.google.com/x?id=1");
  assert.equal(src.coverFromGoogle({}), "");
  assert.ok(src.coverFromOpenlibrarySearch({ docs: [{ cover_i: 42 }] }).includes("/b/id/42-M.jpg"));
  assert.equal(src.coverFromOpenlibrarySearch({ docs: [{}] }), "");
  const xml = '<datafield tag="020" ind1=" "><subfield code="a">978-3-423-14789-1 kart.</subfield></datafield>';
  assert.deepEqual(src.isbnsFromDnb(xml), ["9783423147891"]);
  // word by word, no phrase and no wildcards
  assert.match(src.dnbSearchUrl("Ist das ein Mensch?", "Primo Levi"), /query=tit%3DIst\+and\+tit%3Ddas\+and\+tit%3Dein\+and\+tit%3DMensch\+and\+per%3DLevi&/);
  const apple = { results: [{ trackName: "Momo", artworkUrl100: "https://x/100x100bb.jpg" }] };
  assert.equal(src.coverFromItunes(apple, "Momo"), "https://x/600x600bb.jpg");
  assert.equal(src.coverFromItunes(apple, "Etwas anderes"), "");
});

test("Open Library by ISBN first", async () => {
  const fetchFn = fakeFetch({ "covers.openlibrary.org/b/isbn": IMAGE });
  const found = await findCover("9780000000001", "T", "A", fetchFn);
  assert.ok(found.url.includes("openlibrary"));
  assert.equal(fetchFn.calls.length, 1);
});

test("Google when Open Library has none", async () => {
  const google = JSON.stringify({ items: [{ volumeInfo: { imageLinks: { thumbnail: "http://books.google.com/x" } } }] });
  const found = await findCover("9780000000001", "T", "A", fakeFetch({ googleapis: google, "books.google.com/x": IMAGE }));
  assert.equal(found.url, "https://books.google.com/x");
});

test("simplified title at Google", async () => {
  const google = JSON.stringify({ items: [{ volumeInfo: { imageLinks: { thumbnail: "http://books.google.com/m" } } }] });
  const fetchFn = fakeFetch({
    "intitle%3AMama%2C%20bitte%20lern%20Deutsch%20inauthor%3ADurgun": google, "books.google.com/m": IMAGE,
  });
  const title = "»Mama, bitte lern Deutsch«: Unser Eingliederungsversuch in eine geschlossene Gesellschaft";
  assert.ok(await findCover("", title, "Tahsim Durgun", fetchFn));
});

test("an ISBN from the title search leads to the national library's cover", async () => {
  const google = JSON.stringify({ items: [{ volumeInfo: { industryIdentifiers: [
    { type: "ISBN_10", identifier: "3257072546" }, { type: "ISBN_13", identifier: "9783257072549" }] } }] });
  const fetchFn = fakeFetch({ googleapis: google, "search.json": '{"docs": []}', "mvb/cover?isbn=9783257072549": IMAGE });
  const found = await findCover("", "Paradise Garden", "Elena Fischer", fetchFn);
  assert.ok(found.url.includes("9783257072549"));
});

test("national library catalogue and Apple Books", async () => {
  const xml = '<record><datafield tag="020"><subfield code="a">978-3-423-14789-1</subfield></datafield></record>';
  assert.ok(await findCover("", "Jenseits von Eden", "John Steinbeck",
    fakeFetch({ googleapis: "{}", "services.dnb.de": xml, "mvb/cover?isbn=9783423147891": IMAGE })));
  const apple = '{"results": [{"trackName": "Every Version of You", "artworkUrl100": "https://is1.mzstatic.com/x/100x100bb.jpg"}]}';
  assert.ok(await findCover("", "Every Version of You", "Grace Chan",
    fakeFetch({ googleapis: "{}", "itunes.apple.com": apple, "600x600bb.jpg": IMAGE })));
});

test("nothing found means null", async () => {
  assert.equal(await findCover("", "Momo", "Michael Ende", fakeFetch({ googleapis: "{}" })), null);
});

test("error and timeout of one source: the others are still asked", async () => {
  assert.ok(await findCover("9783000000001", "T", "A", fakeFetch({ "openlibrary.org/b/isbn": 500, "dnb.de": IMAGE })));
  const apple = '{"results": [{"trackName": "Das Rosie-Projekt", "artworkUrl100": "https://is1.mzstatic.com/x/100x100bb.jpg"}]}';
  const fetchFn = fakeFetch({ openlibrary: "timeout", "dnb.de": "timeout", googleapis: "timeout",
    "itunes.apple.com": apple, "600x600bb.jpg": IMAGE });
  assert.ok(await findCover("9783596196548", "Das Rosie-Projekt", "Graeme Simsion", fetchFn));
});

test("after 'too many requests' Google pauses, and it does not count as 'no cover'", async () => {
  const fetchFn = fakeFetch({ googleapis: 429 });
  await assert.rejects(findCover("", "Buch A", "Autorin", fetchFn), CoverSearchIncomplete);
  assert.equal(fetchFn.calls.filter((u) => u.includes("googleapis")).length, 1);
  fetchFn.calls.length = 0;
  await assert.rejects(findCover("", "Buch B", "Autorin", fetchFn), CoverSearchIncomplete);
  assert.equal(fetchFn.calls.filter((u) => u.includes("googleapis")).length, 0);
});

test("/api/cover remembers hits and 'no cover'", async () => {
  const db = fakeD1();
  const params = new URLSearchParams({ id: "123", isbn: "9780000000001", title: "T", author: "A" });
  const fetchFn = fakeFetch({ "covers.openlibrary.org/b/isbn": IMAGE });
  assert.equal((await coverResponse(params, db, fetchFn)).status, 200);
  assert.equal((await coverResponse(params, db, fetchFn)).status, 200);
  assert.equal(fetchFn.calls.length, 2);   // the second time without a search, straight the remembered image

  const none = new URLSearchParams({ id: "456", title: "Momo", author: "Michael Ende" });
  const empty = fakeFetch({ googleapis: "{}" });
  assert.equal((await coverResponse(none, db, empty)).status, 404);
  const before = empty.calls.length;
  assert.equal((await coverResponse(none, db, empty)).status, 404);
  assert.equal(empty.calls.length, before);   // do not search again for 30 days
  const later = Date.now() + 31 * 86_400_000;
  await coverResponse(none, db, empty, later);
  assert.ok(empty.calls.length > before);     // afterwards yes
});

test("/api/cover: an incomplete search is not remembered as 'no cover'", async () => {
  const db = fakeD1();
  const params = new URLSearchParams({ id: "789", title: "Jenseits von Eden", author: "John Steinbeck" });
  assert.equal((await coverResponse(params, db, fakeFetch({ "": "timeout" }))).status, 404);
  assert.equal(await db.prepare("SELECT * FROM covers").first(), null);
});

test("the Goodreads cover is passed through (for \"share as image\"), other addresses are not", async () => {
  assert.equal(goodreadsImageUrl("https://i.gr-assets.com/images/S/x/123.jpg"), "https://i.gr-assets.com/images/S/x/123.jpg");
  assert.equal(goodreadsImageUrl("https://m.media-amazon.com/images/I/abc.jpg"), "https://m.media-amazon.com/images/I/abc.jpg");
  assert.equal(goodreadsImageUrl("https://evil.example/gr-assets.com/x.jpg"), null);
  assert.equal(goodreadsImageUrl("http://i.gr-assets.com/x.jpg"), null);
  assert.equal(goodreadsImageUrl("https://gr-assets.com.evil.example/x.jpg"), null);

  const fetchFn = fakeFetch({ "gr-assets.com": IMAGE });
  const params = new URLSearchParams({ id: "1", title: "Momo", gr: "https://i.gr-assets.com/images/S/x/123.jpg" });
  const response = await coverResponse(params, fakeD1(), fetchFn);
  assert.equal(response.status, 200);
  assert.deepEqual(fetchFn.calls, ["https://i.gr-assets.com/images/S/x/123.jpg"]);
});

// our own Google Books key is appended, without a key not
test("the Google Books key goes into the address", async () => {
  const { googleQueryUrl, useGoogleKey } = await import("../../server/cover_sources.js");
  useGoogleKey("abc 123");
  assert.ok(googleQueryUrl("9783257071665", "", "").endsWith("&key=abc%20123"));
  useGoogleKey("");
  assert.ok(!googleQueryUrl("9783257071665", "", "").includes("key="));
});

test("cover search: bilingual titles shortened, pool books again after 3 days", async () => {
  const { searchTitle, openlibraryQueryUrl } = await import("../../server/cover_sources.js");
  assert.equal(searchTitle("Der Hund der Baskervilles / The Hound of the Baskervilles"), "Der Hund der Baskervilles");
  assert.match(openlibraryQueryUrl("Der Medicus", "Noah Gordon"), /q=Der\+Medicus\+Gordon/);
  const { coverResponse, SEARCH_SINCE } = await import("../../server/cover_cache.js");
  const db = fakeD1();
  const DAY = 86_400_000;
  const T = SEARCH_SINCE;
  const { cacheName } = await import("../../server/cover_sources.js");
  await db.prepare("INSERT OR REPLACE INTO covers (id, url, checked) VALUES (?1, ?2, ?3)").bind(cacheName("pool:der medicus|gordon"), "", T).run();
  let asked = 0;
  const fetchFn = async () => { asked++; return new Response("", { status: 404 }); };
  const params = new URLSearchParams({ id: "pool:der medicus|gordon", title: "Der Medicus", author: "Noah Gordon" });
  await coverResponse(params, db, fetchFn, T + 2 * DAY);
  assert.equal(asked, 0);            // not yet after 2 days
  await coverResponse(params, db, fetchFn, T + 4 * DAY);
  assert.ok(asked > 0);              // searched again after 4 days
  // your own books: after a week; "no cover" from before 4.11 is searched again right away (now with the original title)
  await db.prepare("INSERT OR REPLACE INTO covers (id, url, checked) VALUES (?1, ?2, ?3)").bind(cacheName("42"), "", T - DAY).run();
  asked = 0;
  const own = new URLSearchParams({ id: "42", isbn: "9783426", title: "Der Medicus", author: "Noah Gordon", orig: "The Physician" });
  await coverResponse(own, db, fetchFn, T + DAY);
  assert.ok(asked > 0, "old 'no cover': again");
  asked = 0;
  await coverResponse(own, db, fetchFn, T + 3 * DAY);
  assert.equal(asked, 0, "just searched: not again within a week");
  await coverResponse(own, db, fetchFn, T + 9 * DAY);
  assert.ok(asked > 0, "after a week");
});

test("cover search: the author must match (Google and Apple), old unchecked covers searched again once", async () => {
  const leipzig = { items: [
    { volumeInfo: { authors: ["Kurt Müller"], imageLinks: { thumbnail: "https://books.google.com/leipzig" } } },
    { volumeInfo: { authors: ["C. S. Lewis"], imageLinks: { thumbnail: "https://books.google.com/narnia" } } },
  ] };
  assert.equal(src.coverFromGoogle(leipzig, "C. S. Lewis"), "https://books.google.com/narnia");
  assert.equal(src.coverFromGoogle({ items: [leipzig.items[0]] }, "C. S. Lewis"), "");
  assert.equal(src.coverFromGoogle({ items: [leipzig.items[0]] }), "https://books.google.com/leipzig");   // no author known: as before
  const noAuthors = { items: [{ volumeInfo: { imageLinks: { thumbnail: "https://books.google.com/x" } } }] };
  assert.equal(src.coverFromGoogle(noAuthors, "C. S. Lewis"), "https://books.google.com/x");             // Google names none: keep
  const apple = { results: [{ trackName: "Die letzte Schlacht", artistName: "Kurt Müller", artworkUrl100: "https://x/100x100bb.jpg" }] };
  assert.equal(src.coverFromItunes(apple, "Die letzte Schlacht", "C. S. Lewis"), "");
  assert.equal(src.coverFromItunes(apple, "Die letzte Schlacht", "Kurt Müller"), "https://x/600x600bb.jpg");

  const { coverResponse, AUTHOR_CHECK_SINCE } = await import("../../server/cover_cache.js");
  const db = fakeD1();
  const id = src.cacheName("pool:die letzte schlacht|lewis");
  await db.prepare("INSERT OR REPLACE INTO covers (id, url, checked) VALUES (?1, ?2, ?3)")
    .bind(id, "https://books.google.com/leipzig", AUTHOR_CHECK_SINCE - 86_400_000).run();
  const asked = [];
  const fetchFn = async (url) => { asked.push(String(url)); return new Response("", { status: 404 }); };
  const params = new URLSearchParams({ id: "pool:die letzte schlacht|lewis", title: "Die letzte Schlacht", author: "C. S. Lewis" });
  await coverResponse(params, db, fetchFn, AUTHOR_CHECK_SINCE + 1000);
  assert.ok(asked.some((u) => !u.includes("books.google.com/leipzig")), "searched again");
  // an Open Library cover from before is kept
  await db.prepare("INSERT OR REPLACE INTO covers (id, url, checked) VALUES (?1, ?2, ?3)")
    .bind(id, "https://covers.openlibrary.org/b/id/1-M.jpg", AUTHOR_CHECK_SINCE - 86_400_000).run();
  asked.length = 0;
  const okFetch = async (url) => { asked.push(String(url)); return new Response(new Uint8Array(2000), { headers: { "content-type": "image/jpeg" } }); };
  await coverResponse(params, db, okFetch, AUTHOR_CHECK_SINCE + 1000);
  assert.deepEqual(asked, ["https://covers.openlibrary.org/b/id/1-M.jpg"]);
});
