// A fake Cloudflare D1 database (real SQLite from Node).
// In memory for the tests, in a file for the preview (npm start, scripts/preview.mjs).
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const SCHEMA = readFileSync(new URL("../../server/schema.sql", import.meta.url), "utf8");

class Statement {
  constructor(db, sql, params = []) {
    this.db = db;
    this.sql = sql;   // ?1, ?2 … SQLite understands itself (the same number several times too)
    this.params = params;
  }
  bind(...params) {
    // D1 turns true/false into 1/0; node:sqlite does not accept booleans
    return new Statement(this.db, this.sql, params.map((p) => (typeof p === "boolean" ? Number(p) : p === undefined ? null : p)));
  }
  async all() {
    const statement = this.db.prepare(this.sql);
    if (!statement.columns().length) {
      const info = statement.run(...this.params);
      return { results: [], meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) } };
    }
    return { results: statement.all(...this.params).map((row) => ({ ...row })), meta: {} };
  }
  async first() {
    const row = this.db.prepare(this.sql).get(...this.params);
    return row ? { ...row } : null;
  }
  async run() {
    const info = this.db.prepare(this.sql).run(...this.params);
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
