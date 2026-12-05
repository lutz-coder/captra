// Does the demo need to be computed again tonight? (.github/workflows/demo.yml)
//
// The demo's books are the same every night (demo/books.tsv; what visitors change is wiped by demo_reset.mjs),
// so the engine's results only change when its code changes. This script hashes the code the engine runs
// and compares it with the hash of the last computed run (table demo_state in the demo database).
// Once a week it computes anyway: the reading dates move along with "today" and the book stock grows.
//
//   node scripts/demo_check.mjs          → writes compute=true|false to $GITHUB_OUTPUT
//   node scripts/demo_check.mjs --save   → after a successful run: remember hash and time
//   node scripts/demo_check.mjs --verify → fails (red run) when the demo profile has no suggestion lanes
import { createHash } from "node:crypto";
import { appendFileSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { remoteD1 } from "../engine/d1.mjs";

const FOLDERS = ["engine", "server", "public/js/stats", "public/js/data", "demo"];
const EVERY_DAYS = 7;
const DAY = 24 * 3600 * 1000;

// one hash over all source files (sorted, so the order of the file system does not matter)
export function codeHash(root = ".", folders = FOLDERS) {
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      if (name === "__pycache__" || name === "output" || name.startsWith(".")) continue;
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.(mjs|js|py|tsv|txt|json)$/.test(name)) files.push(path);
    }
  };
  for (const folder of folders) walk(join(root, folder));
  const hash = createHash("sha256");
  for (const file of files) hash.update(file).update("\0").update(readFileSync(file)).update("\0");
  return hash.digest("hex").slice(0, 16);
}

// → { compute: boolean, reason }
export function decide(saved, hash, now = Date.now()) {
  if (!saved || !saved.hash) return { compute: true, reason: "noch nie gerechnet" };
  if (saved.hash !== hash) return { compute: true, reason: "Code des Rechenwerks geändert" };
  if (now - (saved.at || 0) > EVERY_DAYS * DAY) return { compute: true, reason: `letzte Rechnung älter als ${EVERY_DAYS} Tage` };
  return { compute: false, reason: "nichts geändert" };
}

// How many lanes with books are in the saved result (table rec_lanes, engine/python/compute.py)
export function lanesCount(text) {
  try {
    const data = JSON.parse(text || "{}");
    return (Array.isArray(data.lanes) ? data.lanes : []).filter((l) => l && Array.isArray(l.books) && l.books.length).length;
  } catch {
    return 0;
  }
}

async function main() {
  const db = remoteD1({ accountId: process.env.CLOUDFLARE_ACCOUNT_ID, token: process.env.CLOUDFLARE_API_TOKEN, databaseId: process.env.D1_DATABASE_ID });
  await db.prepare("CREATE TABLE IF NOT EXISTS demo_state (key TEXT PRIMARY KEY, value TEXT NOT NULL)").run();
  if (process.argv.includes("--verify")) {
    const row = await db.prepare("SELECT data FROM rec_lanes WHERE profile = 'demo'").first().catch(() => null);
    const count = lanesCount(row && row.data);
    console.log(`Demo: ${count} suggestion lanes.`);
    if (!count) process.exit(1);
    return;
  }
  const hash = codeHash();
  if (process.argv.includes("--save")) {
    await db.prepare("INSERT OR REPLACE INTO demo_state (key, value) VALUES ('computed', ?)").bind(JSON.stringify({ hash, at: Date.now() })).run();
    console.log(`Demo: computed with code ${hash}.`);
    return;
  }
  const row = await db.prepare("SELECT value FROM demo_state WHERE key = 'computed'").first();
  const { compute, reason } = decide(row ? JSON.parse(row.value) : null, hash);
  console.log(`Demo: ${compute ? "compute" : "skip"} (${reason}).`);
  if (!compute) {
    // The results stay valid: mark them as current, otherwise the app would think the engine is behind
    // (older than 2 days, ui/engine_state.js) and look things up itself
    for (const table of ["engine_state", "engine_data", "rec_lanes"]) {
      try {
        await db.prepare(`UPDATE ${table} SET computed = ?`).bind(Date.now()).run();
      } catch { /* table not there yet */ }
    }
  }
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `compute=${compute}\n`);
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
