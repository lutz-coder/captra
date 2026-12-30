// Database migrations: bring an existing D1 database up to the current names.
//
// Version 4.0 renamed tables, columns and a few JSON fields from German to English. migrate() renames them in place,
// so no data is lost. It is safe to run any number of times: every step first checks whether it is still needed.
// New columns on tables that already exist go into COLUMN_ADDS: server/schema.sql only creates missing tables
// (CREATE TABLE IF NOT EXISTS), so a column added there alone would never reach the online database.
// It runs before server/schema.sql on every deploy (.github/workflows/deploy.yml) and at the start of every engine
// run (engine/compute.mjs), so whichever comes first does the work.

// [old table, new table]
export const TABLE_RENAMES = [
  ["steckbrief", "book_briefs"],
  ["werke", "works"],
  ["vorrat", "catalog"],
  ["vorrat_themen", "catalog_topics"],
  ["wege", "rec_lanes"],
  ["rechenstand", "engine_state"],
  ["rechenstand_daten", "engine_data"],
  ["rechenwerk_python", "engine_python"],
  ["spotify_alben", "spotify_albums"],
  ["hc_reihe", "hc_series"],
  ["book_inhalt", "book_content"],
  ["book_stand", "book_updates"],
];

// [table (new name), old column, new column]
export const COLUMN_RENAMES = [
  ["book_briefs", "werk", "work"],
  ["works", "werk", "work"],
  ["works", "titel_en", "title_en"],
  ["works", "titel_de", "title_de"],
  ["works", "autor", "author"],
  ["works", "jahr", "year"],
  ["works", "angelegt", "created"],
  ["catalog", "quelle", "source"],
  ["catalog", "angelegt", "created"],
  ["catalog_topics", "thema", "topic"],
  ["catalog_topics", "gefragt", "asked"],
  ["book_updates", "stand", "updated"],
];

// New columns on existing tables: [table, column, definition]. SQLite adds a column only without PRIMARY KEY or
// UNIQUE, and NOT NULL only with a DEFAULT, e.g. ["books", "language", "TEXT NOT NULL DEFAULT ''"].
// Put the same column into the table's CREATE TABLE in server/schema.sql for new databases.
export const COLUMN_ADDS = [
  ["day_places", "region", "TEXT NOT NULL DEFAULT ''"],   // 4.28: federal state, for its public holidays (engine/python/days_off.py)
];

// JSON fields inside stored rows: [table, column, old path, new path]
export const JSON_RENAMES = [
  ["book_briefs", "data", "$.quellen", "$.sources"],
  ["book_briefs", "data", "$.sources.beschreibung", "$.sources.description"],
  ["book_briefs", "data", "$.ohne_beschreibung", "$.no_description"],
  ["hardcover_books", "data", "$.nur_reihe", "$.series_only"],
  ["hardcover_books", "data", "$.geprueft", "$.checked_version"],
  ["hardcover_books", "data", "$.reihe", "$.series"],
  ["spotify_albums", "data", "$.art", "$.match_kind"],
  ["spotify_albums", "data", "$.fehler", "$.error"],
];

async function tables(db) {
  const { results } = await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all();
  return new Set((results || []).map((r) => r.name));
}

async function columns(db, table) {
  const { results } = await db.prepare(`PRAGMA table_info(${table})`).all();
  return new Set((results || []).map((r) => r.name));
}

async function rowCount(db, table) {
  const row = await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first();
  return row ? Number(row.n) : 0;
}

// A step that was left alone because a person has to look at it (starts with this word, see scripts/migrate_remote.mjs)
export const CONFLICT = "conflict:";

// → list of what was changed (empty when the database is already up to date), plus CONFLICT lines
export async function migrate(db, { columnAdds = COLUMN_ADDS } = {}) {
  const done = [];
  let existing = await tables(db);
  for (const [from, to] of TABLE_RENAMES) {
    if (!existing.has(from)) continue;
    // schema.sql may already have created the new table empty: then the old one with the data wins
    if (existing.has(to)) {
      if (await rowCount(db, to)) {   // both have data: leave it alone, something unexpected happened
        done.push(`${CONFLICT} tables ${from} and ${to} both hold data, left both as they are`);
        continue;
      }
      await db.prepare(`DROP TABLE ${to}`).run();
    }
    await db.prepare(`ALTER TABLE ${from} RENAME TO ${to}`).run();
    done.push(`table ${from} → ${to}`);
  }
  existing = await tables(db);
  for (const [table, from, to] of COLUMN_RENAMES) {
    if (!existing.has(table)) continue;
    const cols = await columns(db, table);
    if (!cols.has(from) || cols.has(to)) continue;
    await db.prepare(`ALTER TABLE ${table} RENAME COLUMN ${from} TO ${to}`).run();
    done.push(`column ${table}.${from} → ${to}`);
  }
  for (const [table, column, definition] of columnAdds) {
    if (!existing.has(table)) continue;   // schema.sql creates the table with the column
    if ((await columns(db, table)).has(column)) continue;
    await db.prepare(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`).run();
    done.push(`column ${table}.${column} added`);
  }
  // A JSON rename has to look at every row of its table, on every deploy and engine run. Once it finds nothing left,
  // it is marked done in migrations_done and skipped from then on (since 4.0 nothing writes the old names).
  if (!existing.has("migrations_done")) {
    await db.prepare("CREATE TABLE IF NOT EXISTS migrations_done (step TEXT PRIMARY KEY)").run();
  }
  const { results: doneRows } = await db.prepare("SELECT step FROM migrations_done").all();
  const finished = new Set((doneRows || []).map((r) => r.step));
  for (const [table, column, from, to] of JSON_RENAMES) {
    if (!existing.has(table)) continue;
    const step = `json ${table}.${column} ${from}`;
    if (finished.has(step)) continue;
    // the value as JSON text, whatever its type, so json_set keeps objects, strings and true/false as they were
    const value = `json(CASE json_type(${column}, '${from}') WHEN 'text' THEN json_quote(json_extract(${column}, '${from}'))
      WHEN 'true' THEN 'true' WHEN 'false' THEN 'false' WHEN 'null' THEN 'null' ELSE json_extract(${column}, '${from}') END)`;
    const result = await db.prepare(
      `UPDATE ${table} SET ${column} = json_remove(json_set(${column}, '${to}', ${value}), '${from}')
       WHERE json_valid(${column}) AND json_type(${column}, '${from}') IS NOT NULL`,
    ).run();
    const changed = Number(((result || {}).meta || {}).changes || 0);
    if (changed) done.push(`json ${table}.${column} ${from} → ${to} (${changed} rows)`);
    else await db.prepare("INSERT OR IGNORE INTO migrations_done (step) VALUES (?)").bind(step).run();
  }
  return done;
}
