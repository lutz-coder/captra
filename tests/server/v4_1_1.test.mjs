// Tests 4.1.1: demo computed only when needed, page counts from Hardcover first.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { codeHash, decide } from "../../scripts/demo_check.mjs";

test("4.1.1 Demo: rechnet nur bei geändertem Code oder nach einer Woche", () => {
  const now = Date.parse("2026-12-06");
  assert.equal(decide(null, "abc", now).compute, true);
  assert.equal(decide({ hash: "abc", at: now - 86_400_000 }, "abc", now).compute, false);
  assert.equal(decide({ hash: "old", at: now - 86_400_000 }, "abc", now).compute, true);
  assert.equal(decide({ hash: "abc", at: now - 8 * 86_400_000 }, "abc", now).compute, true);
});

test("4.1.1 Demo: der Code-Fingerabdruck ändert sich mit dem Code, nicht mit Ausgaben", () => {
  const root = mkdtempSync(join(tmpdir(), "captra-"));
  mkdirSync(join(root, "engine", "output"), { recursive: true });
  writeFileSync(join(root, "engine", "a.mjs"), "1");
  const first = codeHash(root, ["engine"]);
  writeFileSync(join(root, "engine", "output", "report.json"), "{}");
  assert.equal(codeHash(root, ["engine"]), first, "outputs do not count");
  writeFileSync(join(root, "engine", "a.mjs"), "2");
  assert.notEqual(codeHash(root, ["engine"]), first);
});

test("4.1.1 Demo: rot, wenn am Ende keine Vorschläge da sind", async () => {
  const { lanesCount } = await import("../../scripts/demo_check.mjs");
  assert.equal(lanesCount(JSON.stringify({ lanes: [{ books: [{}] }, { books: [] }] })), 1);
  assert.equal(lanesCount(""), 0);
  assert.equal(lanesCount("kaputt"), 0);
});
