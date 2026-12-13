// All volumes of the series you read in go into the stock (table catalog, source "Vorrat: Reihen").
//
// Before, only the next volume came along as a candidate for one night: without a brief, book DNA or Hardcover data
// it often fell out again ("noch keine Buch-DNA"). In the stock every volume gets them like any other stock book,
// so the next volume is known before you get there, and friends reading the same series profit too.
// The volume titles come from the series lookup (server/series_sizes.js, once per series).

import { candidateKey } from "../public/js/stats/recommend.js";
import { ensureTables } from "./works.js";

export const SERIES_SOURCE = "Vorrat: Reihen";
export const VOLUMES_PER_NIGHT = 40;   // each new stock book costs lookups (brief, book DNA, Hardcover) on the next runs

// volumes: [{ title, author, n, series }] in the order of the series (the ones you are reading first).
// → { named, added }
export async function addSeriesVolumes(db, volumes, { now = Date.now(), max = VOLUMES_PER_NIGHT } = {}) {
  await ensureTables(db);
  const byKey = new Map();
  for (const v of volumes) {
    if (!v.title || !v.author) continue;
    const key = candidateKey(v.title, v.author);
    if (!byKey.has(key)) byKey.set(key, { ...v, key });
  }
  // only the ones not in the stock yet (by key: one row read per volume, not the whole catalog)
  const known = new Set();
  const keys = [...byKey.keys()];
  for (let i = 0; i < keys.length; i += 50) {
    const part = keys.slice(i, i + 50);
    const { results } = await db.prepare(`SELECT key FROM catalog WHERE key IN (${part.map(() => "?").join(",")})`).bind(...part).all();
    for (const row of results || []) known.add(row.key);
  }
  const fresh = [...byKey.values()].filter((v) => !known.has(v.key)).slice(0, max);
  if (fresh.length) {
    await db.batch(fresh.map((v) => db.prepare("INSERT OR IGNORE INTO catalog (key, title, author, year, source, created) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(v.key, v.title, v.author, 0, SERIES_SOURCE, now)));
  }
  return { named: byKey.size, added: fresh.length, open: Math.max(0, byKey.size - known.size - fresh.length) };
}
