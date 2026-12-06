// Tests for book DNA and book pool, without internet: the AI and Open Library are faked.
import assert from "node:assert/strict";
import { test } from "node:test";

import { cachedDna, DNA_PER_CALL, dnaPrompt, parseDna } from "../../server/dna.js";
import { cleanTitle, discover, matchOpenLibrary, parseSuggestions, poolBooks, verify } from "../../server/pool.js";
import { fakeD1 } from "./fake_d1.mjs";

test("reading book DNA: only valid axes and tags from the list", () => {
  const text = 'Klar: [{"n":1,"k":1,"a":[2,3,5,4,2,1,1,4],"t":["Feministisch","quatsch","familie"]},{"n":2,"k":1,"a":[9,1]},{"n":3,"k":0,"a":[3,3,3,3,3,3,3],"t":[]}]';
  const dna = parseDna(text, 3);
  assert.deepEqual(dna[1], { known: true, axes: [2, 3, 5, 4, 2, 1, 1, 4], tags: ["feministisch", "familie"] });
  assert.equal(dna[2].known, false);
  assert.deepEqual(dna[2].axes, []);
  assert.equal(dna[3].known, false);
  assert.ok(dnaPrompt([{ title: "Kairos", author: "Jenny Erpenbeck", year: 2021 }])[1].content.includes('1. "Kairos" von Jenny Erpenbeck (2021)'));
});

test("book DNA: ask once, remember, the second time from the database", async () => {
  const env = { DB: fakeD1(), GROQ_API_KEY: "test" };
  let calls = 0;
  const chatFn = async (key, messages) => {
    calls++;
    const count = (messages[1].content.match(/^\d+\. "/gm) || []).length;
    return { text: JSON.stringify(Array.from({ length: count }, (_, i) => ({ n: i + 1, k: 1, a: [1, 2, 3, 4, 5, 1, 2, 3], t: ["liebe"] }))) };
  };
  const books = Array.from({ length: DNA_PER_CALL + 5 }, (_, i) => ({ id: String(i), title: `Buch ${i}`, author: "A. Autorin" }));
  const first = await cachedDna(env, books, { chatFn });
  assert.equal(Object.keys(first.dna).length, DNA_PER_CALL);
  assert.equal(first.pending, 5);
  const second = await cachedDna(env, books, { chatFn });
  assert.equal(Object.keys(second.dna).length, DNA_PER_CALL + 5);
  assert.equal(second.pending, 0);
  await cachedDna(env, books, { chatFn });
  assert.equal(calls, 2);
  // without AI: nothing broken, just nothing new
  const none = await cachedDna({ DB: fakeD1() }, books, { chatFn });
  assert.deepEqual(none.dna, {});
  assert.equal(none.unavailable, true);
});

test("pool: reading AI suggestions and checking them at Open Library", async () => {
  assert.deepEqual(parseSuggestions('[{"title":"Kairos","author":"Jenny Erpenbeck","year":2021},{"title":""}]'), [{ title: "Kairos", author: "Jenny Erpenbeck", year: 2021, original: "" }]);
  assert.equal(cleanTitle("Der Seewolf. ( Ab 13 J.). (7089 627)."), "Der Seewolf");
  const ol = { docs: [
    { title: "Kairos (Penguin)", author_name: ["Someone Else"] },
    { title: "Kairos", author_name: ["Jenny Erpenbeck"], first_publish_year: 2021, number_of_pages_median: 384, isbn: ["0811232412", "9780811232418", "9783328601685"], language: ["ger", "eng", "fre"] },
  ] };
  assert.deepEqual(matchOpenLibrary(ol, "Kairos", "Jenny Erpenbeck"), {
    title: "Kairos", author: "Jenny Erpenbeck", year: 2021, pages: 384, isbn: "9783328601685", langs: "ger,eng", editions: 0,
  });
  assert.equal(matchOpenLibrary(ol, "Heimsuchung", "Jenny Erpenbeck"), null);

  const env = { DB: fakeD1(), GROQ_API_KEY: "test" };
  const chatFn = async () => ({ text: '[{"title":"Kairos (Roman)","author":"Jenny Erpenbeck","year":2021},{"title":"Erfundenes Buch","author":"Niemand Nirgends"}]' });
  const fetchFn = async (url) => new Response(JSON.stringify(url.includes("Kairos") ? ol : { docs: [] }));
  const result = await discover(env, { profile: "mag Familie", moods: ["leicht"], exclude: [] }, { chatFn, fetchFn });
  assert.equal(result.suggested, 2);
  assert.deepEqual(result.books.map((b) => b.title), ["Kairos"]);   // the made-up one is dropped, "(Roman)" too
  const stored = await poolBooks(env.DB);
  assert.equal(stored.length, 1);
  assert.equal(stored[0].source, "KI: leicht");
});

test("checking: original title, free search and Google Books as a fallback", async () => {
  const urls = [];
  const answers = (url) => {
    urls.push(url);
    if (url.includes("googleapis")) return { items: [{ volumeInfo: { title: "Blasse Helden", authors: ["Dörte Hansen"], publishedDate: "2024-03-01", pageCount: 310, language: "de", industryIdentifiers: [{ type: "ISBN_13", identifier: "9783328603283" }] } }] };
    if (url.includes("q=Hundert")) return { docs: [{ title: "Cien años de soledad", author_name: ["Gabriel García Márquez"], first_publish_year: 1967, language: ["ger"] }] };
    if (url.includes("title=Lessons")) return { docs: [{ title: "Lessons in Chemistry", author_name: ["Bonnie Garmus"], first_publish_year: 2022 }] };
    return { docs: [] };
  };
  const fetchFn = async (url) => new Response(JSON.stringify(answers(url)));
  const budget = { left: 40 };
  const chem = await verify({ title: "Eine Frage der Chemie", original: "Lessons in Chemistry", author: "Bonnie Garmus" }, fetchFn, budget);
  assert.equal(chem.year, 2022);
  assert.equal(urls.length, 1);   // original title matches right away
  const marquez = await verify({ title: "Hundert Jahre Einsamkeit", original: "", author: "Gabriel García Márquez" }, fetchFn, budget);
  assert.equal(marquez.year, 1967);
  const hansen = await verify({ title: "Blasse Helden", original: "", author: "Dörte Hansen" }, fetchFn, budget);
  assert.deepEqual([hansen.year, hansen.pages, hansen.isbn, hansen.langs], [2024, 310, "9783328603283", "ger"]);
  assert.equal(await verify({ title: "Gibt es nicht", original: "", author: "Niemand" }, fetchFn, { left: 2 }), null);   // Budget aufgebraucht
});
