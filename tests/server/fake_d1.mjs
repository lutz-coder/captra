// A fake Cloudflare D1 database (real SQLite from Node).
// In memory for the tests, in a file for the preview (npm start, scripts/preview.mjs).
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const SCHEMA = readFileSync(new URL("../../server/schema.sql", import.meta.url), "utf8");

// D1 binds ?1, ?2 … by number (the same number may come several times). Older Node versions (before 22.13
// and 23.x) bind positional values only to plain "?". So ?N becomes ? with the values in the matching order.
// "?" inside quotes stays as it is.
export function plainPlaceholders(sql, params) {
  if (!/\?\d/.test(sql)) return { sql, params };
  const ordered = [];
  const text = sql.replace(/('(?:[^']|'')*')|\?(\d+)/g, (match, quoted, n) => {
    if (quoted) return quoted;
    ordered.push(params[Number(n) - 1] ?? null);
    return "?";
  });
  return { sql: text, params: ordered };
}

class Statement {
  constructor(db, sql, params = []) {
    this.db = db;
    this.sql = sql;
    this.params = params;
  }
  prepared() {
    const { sql, params } = plainPlaceholders(this.sql, this.params);
    return { statement: this.db.prepare(sql), params };
  }
  bind(...params) {
    // D1 turns true/false into 1/0; node:sqlite does not accept booleans
    return new Statement(this.db, this.sql, params.map((p) => (typeof p === "boolean" ? Number(p) : p === undefined ? null : p)));
  }
  async all() {
    const { statement, params } = this.prepared();
    // Does the statement return rows? (statement.columns() is missing in older Node versions)
    const returnsRows = typeof statement.columns === "function"
      ? statement.columns().length > 0
      : /^\s*(SELECT|WITH|PRAGMA)\b|\bRETURNING\b/i.test(this.sql);
    if (!returnsRows) {
      const info = statement.run(...params);
      return { results: [], meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) } };
    }
    return { results: statement.all(...params).map((row) => ({ ...row })), meta: {} };
  }
  async first() {
    const { statement, params } = this.prepared();
    const row = statement.get(...params);
    return row ? { ...row } : null;
  }
  async run() {
    const { statement, params } = this.prepared();
    const info = statement.run(...params);
    return { meta: { changes: Number(info.changes) } };
  }
}

export function fakeD1(file = ":memory:") {
  const db = new DatabaseSync(file);
  db.exec(SCHEMA);
  return {
    raw: db,   // the SQLite database itself, for tests that need to set up old-style tables
    prepare: (sql) => new Statement(db, sql),
    async exec(sql) {
      db.exec(sql);
      return { count: 0 };
    },
    async batch(statements) {
      db.exec("BEGIN");
      try {
        const results = [];
        for (const s of statements) results.push(await s.all());
        db.exec("COMMIT");
        return results;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}
