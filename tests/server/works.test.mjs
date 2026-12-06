// Same book across editions, languages and spellings; titles and years from the AI and Goodreads.
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeBook } from "../../public/js/data/books.js";
import { importBooks } from "../../server/books.js";
import { ask, forgetGeminiModel } from "../../server/llm.js";
import { bookKey } from "../../server/places.js";
import { missingBriefs, parseBrief, readBriefs, briefRound, BRIEFS_PER_CALL, BRIEFS_PER_CALL_SMALL, ensureTables } from "../../server/briefs.js";
import { isClassicSource, nextThemes, parseCatalog, readCatalog, seedCatalog, TOPICS, trendingBooks, workKey } from "../../server/works.js";
import { run, summary, checkReport, fillMissingAuthors } from "../../engine/compute.mjs";
import { workOf } from "../../engine/python_input.mjs";
import { fakeD1 } from "./fake_d1.mjs";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeEntries } from "../../server/store.js";
import { candidateKey } from "../../public/js/stats/recommend.js";
import { fillByWork, linkSubtitles, workGroups, editDistance, linkSimilarTitles, similarTitles, WorkGroups, linkSameHardcover } from "../../server/work_groups.js";
import { wake } from "../../wakeup/index.js";

const axes = [3, 2, 4, 4, 2, 1, 1, 4];

const briefAnswer = (n, t, extra = {}) => ({ n, t, k: 1, o: `${t} (Original)`, en: `${t} EN`, de: t, j: 2001, g: 1960, r: "", b: 0, a: axes,
  s: ["familie", "gibt-es-nicht"], h: "us", l: ["US", "XX1", "GB", "IE"], z: "word ".repeat(40).trim(), ...extra });

async function filledDbWithBriefs() {
  const db = fakeD1();
  const books = [];
  for (let i = 0; i < 30; i++) {
    books.push(makeBook({ id: String(i + 1), title: `Buch ${i}`, author: `Autorin Nr${i}`, shelf: "read", rating: (i % 5) + 1, pages: 300,
      dateRead: `2024-${String((i % 12) + 1).padStart(2, "0")}-10` }));
  }
  await importBooks(db, "anna-a1b2", books, { file: "export.csv", today: "2026-12-01" });
  return db;
}

// No internet in the tests: otherwise Open Library trending (4.1.1) adds real books to the catalog on GitHub
const offline = async () => new Response("", { status: 503 });

const key = candidateKey;

const fakeGitHub = (lastStarted) => {
  const calls = [];
  const fetchFn = async (url, init = {}) => {
    calls.push([init.method || "GET", url]);
    if (url.endsWith("/runs?per_page=1")) {
      const runs = lastStarted ? [{ status: "completed", conclusion: "success", created_at: new Date(lastStarted).toISOString(), updated_at: new Date(lastStarted).toISOString() }] : [];
      return new Response(JSON.stringify({ workflow_runs: runs }), { status: 200 });
    }
    return new Response(null, { status: 204 });
  };
  return { calls, fetchFn };
};

const env = { GITHUB_ENGINE_TOKEN: "t", ENGINE_REPO: "jemand/repo" };

test("work: the same book in two languages = the same work", () => {
  const briefs = { [workKey("Ein wenig Leben", "Hanya Yanagihara")]: { work: workKey("A Little Life", "Hanya Yanagihara") } };
  assert.equal(workOf({ title: "Ein wenig Leben", author: "Hanya Yanagihara" }, briefs), workOf({ title: "A Little Life", author: "Hanya Yanagihara" }, {}));
});

test("work: brief and works table link spellings and languages", () => {
  const briefs = { [key("Ein wenig Leben", "Hanya Yanagihara")]: { work: "alittlelife|yanagihara" } };
  const works = [{ work: "alittlelife|yanagihara", original: "A Little Life", title_en: "A Little Life", title_de: "Ein wenig Leben", author: "Hanya Yanagihara" }];
  const g = workGroups(briefs, works);
  assert.equal(g.of(key("A Little Life", "Hanya Yanagihara")), g.of(key("Ein wenig Leben", "Hanya Yanagihara")));
  assert.notEqual(g.of(key("The People in the Trees", "Hanya Yanagihara")), g.of(key("A Little Life", "Hanya Yanagihara")));
});

test("work: a meaningless subtitle links (\": Roman\"), a real one does not (\"Dune: Messiah\")", () => {
  const g = workGroups();
  const books = [
    { key: key("Die schönste Version", "Ruth-Maria Thomas"), title: "Die schönste Version", author: "Ruth-Maria Thomas" },
    { key: key("Die schönste Version: Roman", "Ruth-Maria Thomas"), title: "Die schönste Version: Roman", author: "Ruth-Maria Thomas" },
    { key: key("Dune", "Frank Herbert"), title: "Dune", author: "Frank Herbert" },
    { key: key("Dune: Messiah", "Frank Herbert"), title: "Dune: Messiah", author: "Frank Herbert" },
  ];
  linkSubtitles(g, books);
  assert.equal(g.of(books[0].key), g.of(books[1].key));
  assert.notEqual(g.of(books[2].key), g.of(books[3].key));
});

test("work: missing book DNA comes from the same work (one profile's edition gets another's)", () => {
  const g = workGroups({ a: { work: "w1" }, b: { work: "w1" } }, []);
  const dna = { anna1: { known: true, axes: [1, 2, 3] }, david1: undefined, x: { known: false } };
  const filled = fillByWork(dna, [{ id: "anna1", key: "a" }, { id: "david1", key: "b" }, { id: "x", key: "c" }], g, (d) => Boolean(d && d.known));
  assert.deepEqual(filled.map((f) => [f.id, f.from]), [["david1", "anna1"]]);
  assert.deepEqual(dna.david1.axes, [1, 2, 3]);
  assert.equal(dna.x.known, false, "anderes Werk bleibt, wie es ist");
});

test("nearly equal titles: one or two letters different", () => {
  assert.equal(editDistance("zerbrochne", "zerbrochene"), 1);
  assert.ok(similarTitles("Der zerbrochne Krug", "Der zerbrochene Krug"));
});

test("different books stay different", () => {
  assert.equal(similarTitles("Die Verwandlung", "Die Verwandlung"), false, "gleich ist nicht „fast gleich“");
  assert.equal(similarTitles("Harry Potter 1", "Harry Potter 2"), false);
  assert.equal(similarTitles("Das Sams Teil I", "Das Sams Teil II"), false);
  assert.equal(similarTitles("Momo", "Mama"), false, "zu kurz");
  assert.equal(similarTitles("Der Prozess", "Der Process"), true);
  assert.equal(similarTitles("Die Wand", "Die Hand"), false, "zu kurz");
  assert.equal(similarTitles("Der Fänger im Roggen", "Der Fänger im Regen"), false, "kurzes Wort weicht um 2 ab");
  assert.equal(similarTitles("Die Brüder Karamasow", "Die Brüder Karamasow Band"), false, "andere Wortzahl");
});

test("work group links Kleist's Krug, but not across authors", () => {
  const g = new WorkGroups();
  const books = [
    { key: candidateKey("Der zerbrochne Krug", "Heinrich von Kleist"), title: "Der zerbrochne Krug", author: "Heinrich von Kleist" },
    { key: candidateKey("Der zerbrochene Krug", "Heinrich von Kleist"), title: "Der zerbrochene Krug", author: "Heinrich von Kleist" },
    { key: candidateKey("Der zerbrochene Krug", "Jemand Anders"), title: "Der zerbrochene Krug", author: "Jemand Anders" },
  ];
  assert.equal(linkSimilarTitles(g, books), 1);
  assert.equal(g.of(books[0].key), g.of(books[1].key));
  assert.notEqual(g.of(books[0].key), g.of(books[2].key));
  assert.equal(workOf(books[0], {}, g), workOf(books[1], {}, g), "Python bekommt dasselbe Werk");
});

test("the same Hardcover id links translations by the same author", () => {
  const de = candidateKey("Der Fall Collini", "Ferdinand von Schirach");
  const en = candidateKey("The Collini Case", "Ferdinand von Schirach");
  const foreign = candidateKey("Irgendwas", "Jemand Anders");
  const g = new WorkGroups();
  const hc = { [de]: { id: 42 }, [en]: { id: 42 }, [foreign]: { id: 42 }, x: { none: true } };
  assert.equal(linkSameHardcover(g, hc), 1);
  assert.equal(g.of(de), g.of(en));
  assert.notEqual(g.of(de), g.of(foreign), "andere Autor:in bleibt getrennt");
});

test("too many spellings with the same id are not linked", () => {
  const g = new WorkGroups();
  const hc = {};
  for (let i = 0; i < 7; i++) hc[candidateKey(`Titel ${i}`, "A Muster")] = { id: 7 };
  assert.equal(linkSameHardcover(g, hc), 0);
});

test("a missing author comes from another entry with the same title", () => {
  const books = [{ title: "Die schönste Version", author: "" }, { title: "Unklar", author: "" }];
  const sources = [
    { title: "Die schönste Version", author: "Ruth-Maria Thomas" },
    { title: "Unklar", author: "Eine Person" },
    { title: "Unklar", author: "Andere Leute" },
  ];
  assert.equal(fillMissingAuthors(books, sources), 1);
  assert.equal(books[0].author, "Ruth-Maria Thomas");
  assert.equal(books[1].author, "", "nicht eindeutig: bleibt leer");
});

test("the English title from the brief links \"Der Fall Collini\" with \"The Collini Case\"", () => {
  const de = candidateKey("Der Fall Collini", "Ferdinand von Schirach");
  const en = candidateKey("The Collini Case", "Ferdinand von Schirach");
  const g = workGroups({ [de]: { work: "w-collini", known: true, original: "Der Fall Collini", en: "The Collini Case", de: "Der Fall Collini" } }, []);
  assert.equal(g.of(de), g.of(en));
});

test("an unknown brief links nothing", () => {
  const de = candidateKey("Der Fall Collini", "Ferdinand von Schirach");
  const en = candidateKey("The Collini Case", "Ferdinand von Schirach");
  const g = workGroups({ [de]: { work: "w", known: false, en: "The Collini Case" } }, []);
  assert.notEqual(g.of(de), g.of(en));
});

test("missing author also for entries from the app", () => {
  const appBook = { title: "Die schönste Version" };
  const n = fillMissingAuthors([appBook], [appBook, { title: "Die schönste Version", author: "Ruth-Maria Thomas" }]);
  assert.equal(n, 1);
  assert.equal(appBook.author, "Ruth-Maria Thomas");
});
