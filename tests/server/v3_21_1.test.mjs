// Tests: every spelling and language = one work, wake-up worker for the engine.
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { makeBook } from "../../public/js/data/books.js";
import { importBooks } from "../../server/books.js";
import { bookKey } from "../../server/places.js";
import { writeEntries } from "../../server/store.js";
import { checkReport, run } from "../../engine/compute.mjs";
import { ensureTables } from "../../server/briefs.js";
import { fakeD1 } from "./fake_d1.mjs";

import { candidateKey } from "../../public/js/stats/recommend.js";
import { fillByWork, linkSubtitles, workGroups } from "../../server/work_groups.js";
import { wake } from "../../wakeup/index.js";

const key = candidateKey;

test("Werk: Steckbrief und Werke-Tabelle verbinden Schreibweisen und Sprachen", () => {
  const briefs = { [key("Ein wenig Leben", "Hanya Yanagihara")]: { work: "alittlelife|yanagihara" } };
  const works = [{ work: "alittlelife|yanagihara", original: "A Little Life", title_en: "A Little Life", title_de: "Ein wenig Leben", author: "Hanya Yanagihara" }];
  const g = workGroups(briefs, works);
  assert.equal(g.of(key("A Little Life", "Hanya Yanagihara")), g.of(key("Ein wenig Leben", "Hanya Yanagihara")));
  assert.notEqual(g.of(key("The People in the Trees", "Hanya Yanagihara")), g.of(key("A Little Life", "Hanya Yanagihara")));
});

test("Werk: nichtssagender Untertitel verbindet („: Roman“), ein echter nicht („Dune: Messiah“)", () => {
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

test("Werk: fehlende Buch-DNA kommt vom selben Werk (Tills Ausgabe bekommt Annas)", () => {
  const g = workGroups({ a: { work: "w1" }, b: { work: "w1" } }, []);
  const dna = { anna1: { known: true, axes: [1, 2, 3] }, david1: undefined, x: { known: false } };
  const filled = fillByWork(dna, [{ id: "anna1", key: "a" }, { id: "david1", key: "b" }, { id: "x", key: "c" }], g, (d) => Boolean(d && d.known));
  assert.deepEqual(filled.map((f) => [f.id, f.from]), [["david1", "anna1"]]);
  assert.deepEqual(dna.david1.axes, [1, 2, 3]);
  assert.equal(dna.x.known, false, "anderes Werk bleibt, wie es ist");
});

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

test("Wecker: startet das Rechenwerk, wenn GitHub den Nachtlauf hat ausfallen lassen", async () => {
  const now = Date.parse("2026-12-04T02:37:00Z");
  const gh = fakeGitHub(now - 20 * 3600_000);
  const r = await wake(env, { now, fetchFn: gh.fetchFn, log: () => {} });
  assert.equal(r.started, true);
  assert.ok(gh.calls.some(([m, u]) => m === "POST" && u.endsWith("/dispatches")));
});

test("Wecker: tut nichts, wenn das Rechenwerk in den letzten 6 Stunden schon lief", async () => {
  const now = Date.parse("2026-12-04T02:37:00Z");
  const gh = fakeGitHub(now - 80 * 60_000);
  const r = await wake(env, { now, fetchFn: gh.fetchFn, log: () => {} });
  assert.equal(r.started, false);
  assert.ok(!gh.calls.some(([m]) => m === "POST"));
});

test("Wecker: ohne Token nichts (und kein Absturz)", async () => {
  const r = await wake({}, { log: () => {} });
  assert.equal(r.reason, "nicht eingerichtet");
});

test("Rechenwerk: Bens „A Little Life“ bekommt die Buch-DNA von Annas „Ein wenig Leben“ (gleiches Werk)", async () => {
  const db = fakeD1();
  const anna = [makeBook({ id: "1", title: "Ein wenig Leben", author: "Hanya Yanagihara", shelf: "read", rating: 5, pages: 960, dateRead: "2026-05-01" })];
  const ben = [makeBook({ id: "2", title: "A Little Life", author: "Hanya Yanagihara", shelf: "read", rating: 4, pages: 720, dateRead: "2026-06-01" })];
  await importBooks(db, "anna-a1b2", anna, { file: "export.csv", today: "2026-12-01" });
  await importBooks(db, "ben-c3d4", ben, { file: "export.csv", today: "2026-12-01" });
  const dna = { known: true, axes: [5, 2, 4, 4, 1, 1, 1, 4], tags: ["schwere-themen"] };
  await db.prepare("INSERT OR REPLACE INTO book_dna (key, dna, checked) VALUES (?, ?, ?)").bind(bookKey("Ein wenig Leben", "Hanya Yanagihara"), JSON.stringify(dna), Date.now()).run();
  await ensureTables(db);
  for (const t of ["Ein wenig Leben", "A Little Life"]) {
    await db.prepare("INSERT INTO book_briefs (key, work, data, tries, checked) VALUES (?, ?, ?, ?, ?)")
      .bind(candidateKey(t, "Hanya Yanagihara"), "alittlelife|yanagihara", JSON.stringify({ known: true }), 1, Date.now()).run();
  }
  for (const p of ["anna-a1b2", "ben-c3d4"]) await writeEntries(db, [{ key: `p:${p}:goodreads_settings`, value: JSON.stringify({ formats: {} }), t: 1 }]);
  const outputDir = await mkdtemp(join(tmpdir(), "engine-"));
  const report = await run({ DB: db }, { lookups: false, today: "2026-12-01", log: () => {}, outputDir });
  const data = JSON.parse(await readFile(join(outputDir, "ben-c3d4.json"), "utf8"));
  assert.deepEqual(data.books[0].dna.axes, dna.axes);
  assert.equal(report.work.dna, 1);
  const saved = await db.prepare("SELECT dna FROM book_dna WHERE key = ?").bind(bookKey("A Little Life", "Hanya Yanagihara")).first();
  assert.ok(saved, "für den nächsten Lauf gemerkt");
});

test("Bericht: sagt, warum einem gelesenen Buch die Buch-DNA fehlt", () => {
  const books = [
    makeBook({ id: "1", title: "Neu", author: "A B", shelf: "read" }),
    makeBook({ id: "2", title: "Unbekannt", author: "C D", shelf: "read" }),
    makeBook({ id: "3", title: "Komisch", author: "E F", shelf: "read" }),
  ];
  const briefOf = (b) => ({ Unbekannt: { known: false }, Komisch: { known: true } })[b.title] || null;
  const { warnings } = checkReport({ books, dnaById: {}, hcByKey: {} }, { briefOf });
  assert.match(warnings[0], /3 gelesene Bücher ohne Buch-DNA: 1 noch ohne Steckbrief \(Neu – A B \[neu\|b\]\), 1 kennt die KI nicht \(Unbekannt\), 1 mit Steckbrief, aber ohne Buch-DNA \(Komisch; Grund: 1× Steckbrief ohne DNA-Feld\)/);
});
