// Storage for syncing between devices (Cloudflare D1).
//
// Every device sends changed entries with the time of the change (t).
// If an entry already exists with a newer t, the newer wins ("last write wins").
// With "since" devices fetch only what changed since their last fetch.

export const PART_SIZE = 400_000;     // characters per piece (safely below 2 MB per row)
export const MAX_VALUE = 20_000_000;  // a single value may not be bigger than this
export const MAX_KEY = 200;

export function splitValue(value) {
  if (value === null) return [null];
  const parts = [];
  for (let i = 0; i < value.length; i += PART_SIZE) parts.push(value.slice(i, i + PART_SIZE));
  return parts.length ? parts : [""];
}

// Everything (or only what changed since "since") as { key: { v, t } }, v = null means deleted.
export async function readEntries(db, since = 0) {
  const { results } = await db
    .prepare("SELECT key, part, data, t FROM entries WHERE key IN (SELECT key FROM entries WHERE changed > ?1) ORDER BY key, part")
    .bind(since)
    .all();
  const entries = {};
  for (const row of results) {
    const entry = entries[row.key] || (entries[row.key] = { v: row.data === null ? null : "", t: row.t });
    if (row.data !== null) entry.v = (entry.v || "") + row.data;
  }
  return entries;
}

// The current value of one entry (null if there is none or it was deleted)
export async function readEntry(db, key) {
  const { results } = await db.prepare("SELECT data FROM entries WHERE key = ?1 ORDER BY part").bind(key).all();
  if (!results.length || results[0].data === null) return null;
  return results.map((r) => r.data).join("");
}

export function checkChange(change) {
  if (!change || typeof change.key !== "string" || !change.key || change.key.length > MAX_KEY) return "Ungültiger Schlüssel";
  if (change.value !== null && typeof change.value !== "string") return "Ungültiger Wert";
  if (typeof change.value === "string" && change.value.length > MAX_VALUE) return "Wert zu groß";
  if (!Number.isFinite(change.t) || change.t <= 0) return "Ungültige Zeit";
  if (change.base !== undefined && !Number.isFinite(change.base)) return "Ungültige Basis";
  return "";
}

// Applies changes. Returns which were applied, which were older than the state here and (conflicts) the
// current state of entries that changed since the device's base: { key: { v, t } }, the device merges them.
// A change with "base" (the server t the device's value is based on, since 4.13.1) only goes through if the
// entry is still at that state; without base the newer t wins (older devices).
export async function writeEntries(db, changes, now = Date.now()) {
  const applied = [];
  const older = [];
  const conflicts = {};
  for (const change of changes) {
    const current = await db.prepare("SELECT t FROM entries WHERE key = ?1 AND part = 0").bind(change.key).first();
    if (typeof change.base === "number") {
      if (current && current.t !== change.base) {
        conflicts[change.key] = { v: await readEntry(db, change.key), t: current.t };
        continue;
      }
    } else if (current && current.t > change.t) {
      older.push(change.key);
      continue;
    }
    const statements = [db.prepare("DELETE FROM entries WHERE key = ?1").bind(change.key)];
    splitValue(change.value).forEach((data, part) => {
      statements.push(
        db.prepare("INSERT INTO entries (key, part, data, t, changed) VALUES (?1, ?2, ?3, ?4, ?5)")
          .bind(change.key, part, data, Math.round(change.t), now),
      );
    });
    await db.batch(statements);   // all or nothing
    applied.push(change.key);
  }
  return { applied, older, conflicts };
}
