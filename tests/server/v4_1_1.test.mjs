// Tests 4.1.1: demo computed only when needed, page counts from Hardcover first.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { codeHash, decide } from "../../scripts/demo_check.mjs";
import { titleKey as titleKeyOf } from "../../public/js/data/books.js";

test("4.1.1 demo: computes only when the code changed or after a week", () => {
  const now = Date.parse("2026-12-06");
  assert.equal(decide(null, "abc", now).compute, true);
  assert.equal(decide({ hash: "abc", at: now - 86_400_000 }, "abc", now).compute, false);
  assert.equal(decide({ hash: "old", at: now - 86_400_000 }, "abc", now).compute, true);
  assert.equal(decide({ hash: "abc", at: now - 8 * 86_400_000 }, "abc", now).compute, true);
});

test("4.1.1 demo: the code fingerprint changes with the code, not with outputs", () => {
  const root = mkdtempSync(join(tmpdir(), "captra-"));
  mkdirSync(join(root, "engine", "output"), { recursive: true });
  writeFileSync(join(root, "engine", "a.mjs"), "1");
  const first = codeHash(root, ["engine"]);
  writeFileSync(join(root, "engine", "output", "report.json"), "{}");
  assert.equal(codeHash(root, ["engine"]), first, "outputs do not count");
  writeFileSync(join(root, "engine", "a.mjs"), "2");
  assert.notEqual(codeHash(root, ["engine"]), first);
});

test("4.1.1 demo: red when there are no suggestions at the end", async () => {
  const { lanesCount } = await import("../../scripts/demo_check.mjs");
  assert.equal(lanesCount(JSON.stringify({ lanes: [{ books: [{}] }, { books: [] }] })), 1);
  assert.equal(lanesCount(""), 0);
  assert.equal(lanesCount("kaputt"), 0);
});

test("4.1.4 live shelf: books not yet in the export get a brief (their other titles), once the app knows the author", async () => {
  const { liveBooks } = await import("../../engine/compute.mjs");
  const raw = [{
    data: { books: [{ title: "Momo", author: "Michael Ende" }] },
    live: { items: [{ title: "Momo", shortTitle: "Momo" }, { title: "Kafka am Strand", shortTitle: "Kafka am Strand" }, { title: "Neu ohne Autor", shortTitle: "Neu ohne Autor" }] },
    settings: { live_info: { [titleKeyOf("Kafka am Strand")]: { author: "Haruki Murakami", pages: 0 } } },
  }];
  assert.deepEqual(liveBooks(raw), [{ title: "Kafka am Strand", author: "Haruki Murakami" }]);
});
