// The summary on top of the check report (engine/overview.mjs) and the facts it is made of.
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { reportFacts, summary, typeLines } from "../../engine/check_report.mjs";
import { finishReport, mergeFacts, sentences } from "../../engine/overview.mjs";
import { writeFacts } from "../../engine/report.mjs";
import { fakeD1 } from "./fake_d1.mjs";

const profiles = { "anna-1a2b": { "Bücher": 100, "bester Weg": "Reihe weiterlesen", Faktor: 10.1 } };

test("sentences: everything worked, or what did not and what to do", () => {
  const good = sentences(mergeFacts([{ profiles, full: ["anna-1a2b"], numbers: { "Tageslimit %": 47 } }]), null);
  assert.match(good[0], /Alles hat geklappt: 1 Profil gerechnet/);
  assert.ok(good.some((s) => /Bei anna trifft gerade „Reihe weiterlesen“ am besten: 10,1×/.test(s)));
  assert.equal(good.at(-1), "Du musst nichts tun.");
  const bad = sentences(mergeFacts([{ errors: ["a: b"] }, { profiles, todo: ["Spotify neu verbinden"] }]), null);
  assert.match(bad[0], /1 Sache hat nicht geklappt/);
  assert.match(bad.at(-1), /Bitte: Spotify neu verbinden/);
});

test("the summary goes on top and names what changed since the last report", async () => {
  const db = fakeD1();
  await db.prepare("CREATE TABLE IF NOT EXISTS engine_gate (key TEXT PRIMARY KEY, value TEXT NOT NULL)").run();
  const run = async (count, errors, date) => {
    const file = join(await mkdtemp(join(tmpdir(), "report-")), "report.md");
    const env = { ENGINE_REPORT_FILE: file };
    await writeFile(file, "## Details\n");
    await writeFacts({ errors, numbers: { "Bücher im Vorrat": 1000 + count } }, env);
    await writeFacts({ profiles: { "anna-1a2b": { "Bücher": count, "Schätzung": count > 100 ? "Ridge" : "Random Forest" } } }, env);
    await finishReport(db, { env, date });
    return readFile(file, "utf8");
  };
  const first = await run(100, ["DNB: timeout"], "2026-12-30");
  assert.ok(first.startsWith("## Kurz\n"));
  assert.ok(first.endsWith("## Details\n"));
  assert.match(first, /## Fehler\n\n- DNB: timeout/);
  const second = await run(102, [], "2026-12-31");
  assert.match(second, /gegen den Bericht vom 2026-12-30/);
  assert.match(second, /\| anna \| 102 \(\+2\) \| Ridge \(vorher Random Forest\) \|/);
  assert.match(second, /Neue Bücher seit dem letzten Bericht: anna 2\./);
  assert.match(second, /Fehler neu 0, weiter da 0, weg 1/);
});

test("facts and details of the JavaScript step", () => {
  const types = (v) => [{ axis: "tempo", label: "rasant", average: v }];
  const report = { ai: true, minutes: 5, pool: 3, catalogTotal: 9, work: {}, spotify: { accounts: 1, books: 2, errors: 1, expired: 1, lines: ["„A“ → a, 0 %", "„B“ → b, 12 %"] },
    profiles: { "anna-1a2b": { admin: true, books: 5, withoutDna: 1, types: types(2.5), warnings: ["seltsam"] }, "ben-3c4d": { error: "kaputt\n at x", types: types(3.25) } } };
  const facts = reportFacts(report);
  assert.deepEqual(facts.errors, ["ben: kaputt"]);
  assert.deepEqual(facts.full, ["anna-1a2b"]);
  assert.match(facts.todo[0], /Spotify in captra neu verbinden/);
  const text = summary(report);
  assert.ok(text.includes("„B“ → b") && !text.includes("„A“ → a"), "books at 0 % are only counted");
  assert.match(text, /- anna: seltsam/);
  const lines = typeLines(report.profiles).join("\n");
  assert.match(lines, /\| anna \| 2,50 \|/);
  assert.match(lines, /\| größter \| 3,25 \|/);
});
