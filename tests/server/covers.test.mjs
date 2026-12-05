// Tests for the cover search (without internet, with faked answers).
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import { coverResponse, goodreadsImageUrl } from "../../server/cover_cache.js";
import { CoverSearchIncomplete, findCover, resetGooglePause } from "../../server/cover_search.js";
import * as src from "../../server/cover_sources.js";
import { fakeD1 } from "./fake_d1.mjs";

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

test("Hilfen: Suchtitel, Nachname, Google-Adresse", () => {
  assert.equal(src.searchTitle("»Mama, bitte lern Deutsch«: Unser Eingliederungsversuch"), "Mama, bitte lern Deutsch");
  assert.equal(src.searchTitle("Buch B (Reihe, #2)"), "Buch B");
  assert.equal(src.searchTitle("Am Ende ist es ein Anfang"), "Am Ende ist es ein Anfang");
  assert.equal(src.lastName("Heinrich von Kleist"), "Kleist");
  assert.ok(src.googleQueryUrl("9780000000001", "T", "A").includes("isbn%3A978"));
  assert.ok(src.googleQueryUrl("", "Momo", "Michael Ende").includes("intitle"));
  assert.equal(src.cacheName("../12 34"), "1234");
});

test("Hilfen: Antworten von Google, Open Library, DNB und Apple lesen", () => {
  const google = { items: [{ volumeInfo: { imageLinks: { thumbnail: "http://books.google.com/x?id=1&edge=curl" } } }] };
  assert.equal(src.coverFromGoogle(google), "https://books.google.com/x?id=1");
  assert.equal(src.coverFromGoogle({}), "");
  assert.ok(src.coverFromOpenlibrarySearch({ docs: [{ cover_i: 42 }] }).includes("/b/id/42-M.jpg"));
  assert.equal(src.coverFromOpenlibrarySearch({ docs: [{}] }), "");
  const xml = '<datafield tag="020" ind1=" "><subfield code="a">978-3-423-14789-1 kart.</subfield></datafield>';
  assert.deepEqual(src.isbnsFromDnb(xml), ["9783423147891"]);
  const apple = { results: [{ trackName: "Momo", artworkUrl100: "https://x/100x100bb.jpg" }] };
  assert.equal(src.coverFromItunes(apple, "Momo"), "https://x/600x600bb.jpg");
  assert.equal(src.coverFromItunes(apple, "Etwas anderes"), "");
});

test("Open Library per ISBN zuerst", async () => {
  const fetchFn = fakeFetch({ "covers.openlibrary.org/b/isbn": IMAGE });
  const found = await findCover("9780000000001", "T", "A", fetchFn);
  assert.ok(found.url.includes("openlibrary"));
  assert.equal(fetchFn.calls.length, 1);
});

test("Google, wenn Open Library keins hat", async () => {
  const google = JSON.stringify({ items: [{ volumeInfo: { imageLinks: { thumbnail: "http://books.google.com/x" } } }] });
  const found = await findCover("9780000000001", "T", "A", fakeFetch({ googleapis: google, "books.google.com/x": IMAGE }));
  assert.equal(found.url, "https://books.google.com/x");
});

test("Vereinfachter Titel bei Google", async () => {
  const google = JSON.stringify({ items: [{ volumeInfo: { imageLinks: { thumbnail: "http://books.google.com/m" } } }] });
  const fetchFn = fakeFetch({
    "intitle%3AMama%2C%20bitte%20lern%20Deutsch%20inauthor%3ADurgun": google, "books.google.com/m": IMAGE,
  });
  const title = "»Mama, bitte lern Deutsch«: Unser Eingliederungsversuch in eine geschlossene Gesellschaft";
  assert.ok(await findCover("", title, "Tahsim Durgun", fetchFn));
});

test("ISBN aus der Titelsuche führt zum Cover der Nationalbibliothek", async () => {
  const google = JSON.stringify({ items: [{ volumeInfo: { industryIdentifiers: [
    { type: "ISBN_10", identifier: "3257072546" }, { type: "ISBN_13", identifier: "9783257072549" }] } }] });
  const fetchFn = fakeFetch({ googleapis: google, "search.json": '{"docs": []}', "mvb/cover?isbn=9783257072549": IMAGE });
  const found = await findCover("", "Paradise Garden", "Elena Fischer", fetchFn);
  assert.ok(found.url.includes("9783257072549"));
});

test("Katalog der Nationalbibliothek und Apple Books", async () => {
  const xml = '<record><datafield tag="020"><subfield code="a">978-3-423-14789-1</subfield></datafield></record>';
  assert.ok(await findCover("", "Jenseits von Eden", "John Steinbeck",
    fakeFetch({ googleapis: "{}", "services.dnb.de": xml, "mvb/cover?isbn=9783423147891": IMAGE })));
  const apple = '{"results": [{"trackName": "Every Version of You", "artworkUrl100": "https://is1.mzstatic.com/x/100x100bb.jpg"}]}';
  assert.ok(await findCover("", "Every Version of You", "Grace Chan",
    fakeFetch({ googleapis: "{}", "itunes.apple.com": apple, "600x600bb.jpg": IMAGE })));
});

test("Nichts gefunden heißt null", async () => {
  assert.equal(await findCover("", "Momo", "Michael Ende", fakeFetch({ googleapis: "{}" })), null);
});

test("Fehler und Zeitüberschreitung einer Quelle: die anderen werden trotzdem gefragt", async () => {
  assert.ok(await findCover("9783000000001", "T", "A", fakeFetch({ "openlibrary.org/b/isbn": 500, "dnb.de": IMAGE })));
  const apple = '{"results": [{"trackName": "Das Rosie-Projekt", "artworkUrl100": "https://is1.mzstatic.com/x/100x100bb.jpg"}]}';
  const fetchFn = fakeFetch({ openlibrary: "timeout", "dnb.de": "timeout", googleapis: "timeout",
    "itunes.apple.com": apple, "600x600bb.jpg": IMAGE });
  assert.ok(await findCover("9783596196548", "Das Rosie-Projekt", "Graeme Simsion", fetchFn));
});

test("Nach 'zu viele Anfragen' macht Google Pause, und es gilt nicht als 'kein Cover'", async () => {
  const fetchFn = fakeFetch({ googleapis: 429 });
  await assert.rejects(findCover("", "Buch A", "Autorin", fetchFn), CoverSearchIncomplete);
  assert.equal(fetchFn.calls.filter((u) => u.includes("googleapis")).length, 1);
  fetchFn.calls.length = 0;
  await assert.rejects(findCover("", "Buch B", "Autorin", fetchFn), CoverSearchIncomplete);
  assert.equal(fetchFn.calls.filter((u) => u.includes("googleapis")).length, 0);
});

test("/api/cover merkt sich Treffer und 'kein Cover'", async () => {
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

test("/api/cover: unvollständige Suche wird nicht als 'kein Cover' gemerkt", async () => {
  const db = fakeD1();
  const params = new URLSearchParams({ id: "789", title: "Jenseits von Eden", author: "John Steinbeck" });
  assert.equal((await coverResponse(params, db, fakeFetch({ "": "timeout" }))).status, 404);
  assert.equal(await db.prepare("SELECT * FROM covers").first(), null);
});

test("Goodreads-Cover wird direkt durchgereicht (für „Als Bild teilen“), fremde Adressen nicht", async () => {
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
test("Google-Books-Schlüssel kommt an die Adresse", async () => {
  const { googleQueryUrl, useGoogleKey } = await import("../../server/cover_sources.js");
  useGoogleKey("abc 123");
  assert.ok(googleQueryUrl("9783257071665", "", "").endsWith("&key=abc%20123"));
  useGoogleKey("");
  assert.ok(!googleQueryUrl("9783257071665", "", "").includes("key="));
});
