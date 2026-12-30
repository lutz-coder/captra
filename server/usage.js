// Which parts of captra are used: only totals per day and feature, to check now and then what is really needed.
// Nothing about who: no account, no profile, no address is stored, and nobody can be told apart.
// The app counts on the device and sends the sums (public/js/ui/usage.js); the demo does not count.
//
// Table feature_counts: server/schema.sql (created on first use too, so an existing database needs no manual step)

export const MAX_FEATURES = 60;    // different features per message
export const MAX_COUNT = 200;      // uses of one feature per message
const NAME = /^(page|settings|do):[a-z0-9_-]{1,40}(:[a-z0-9_-]{1,40})?$/;
const KEEP_DAYS = 400;

export const TABLES = [
  `CREATE TABLE IF NOT EXISTS feature_counts (
    day      TEXT    NOT NULL,
    feature  TEXT    NOT NULL,
    count    INTEGER NOT NULL,
    PRIMARY KEY (day, feature))`,
];

const ready = new WeakSet();
export async function ensureTables(db) {
  if (ready.has(db)) return;
  for (const sql of TABLES) await db.prepare(sql).run();
  ready.add(db);
}

const dayOf = (now) => new Date(now).toISOString().slice(0, 10);

// { "page:overview": 3, … } from a device → the valid ones as [[feature, count]]
export function cleanCounts(counts) {
  return Object.entries(counts && typeof counts === "object" && !Array.isArray(counts) ? counts : {})
    .filter(([name, n]) => NAME.test(name) && Number.isInteger(n) && n > 0)
    .slice(0, MAX_FEATURES).map(([name, n]) => [name, Math.min(n, MAX_COUNT)]);
}

export async function addCounts(db, counts, now = Date.now()) {
  const rows = cleanCounts(counts);
  if (!rows.length) return 0;
  await ensureTables(db);
  await db.batch(rows.map(([name, n]) => db.prepare(`INSERT INTO feature_counts (day, feature, count) VALUES (?1, ?2, ?3)
    ON CONFLICT (day, feature) DO UPDATE SET count = count + excluded.count`).bind(dayOf(now), name, n)));
  return rows.length;
}

// Totals of the last `days` days, most used first: → { days, since (first counted day), rows: [{ feature, count, days }] }
export async function readCounts(db, days = 30, now = Date.now()) {
  await ensureTables(db);
  await db.prepare("DELETE FROM feature_counts WHERE day < ?1").bind(dayOf(now - KEEP_DAYS * 864e5)).run();
  const { results } = await db.prepare(`SELECT feature, SUM(count) AS count, COUNT(*) AS days FROM feature_counts
    WHERE day > ?1 GROUP BY feature ORDER BY count DESC, feature`).bind(dayOf(now - days * 864e5)).all();
  const first = await db.prepare("SELECT MIN(day) AS day FROM feature_counts").first();
  return { days, since: (first && first.day) || "", rows: results || [] };
}
