// A stand-in for a Cloudflare D1 binding, backed by Node's built-in SQLite.
// It implements the subset of the D1 API the server code uses, and applies
// every file in migrations/ so tests run against the real schema.
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const MIGRATIONS_DIR = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..", "..", "..", "migrations"
);

class Statement {
  constructor(sqlite, sql, args = []) {
    this.sqlite = sqlite;
    this.sql = sql;
    this.args = args;
  }
  bind(...args) {
    return new Statement(this.sqlite, this.sql, args);
  }
  _runSync() {
    const stmt = this.sqlite.prepare(this.sql);
    const isQuery = /^\s*(select|with|pragma)/i.test(this.sql) || /\breturning\b/i.test(this.sql);
    if (isQuery) {
      const results = stmt.all(...this.args).map((r) => ({ ...r }));
      return { success: true, results, meta: { changes: 0, last_row_id: 0 } };
    }
    const info = stmt.run(...this.args);
    return {
      success: true,
      results: [],
      meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) },
    };
  }
  async all() {
    return this._runSync();
  }
  async run() {
    return this._runSync();
  }
  async first() {
    const { results } = this._runSync();
    return results.length ? results[0] : null;
  }
}

export function createFakeD1() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  for (const file of fs.readdirSync(MIGRATIONS_DIR).sort()) {
    if (file.endsWith(".sql")) sqlite.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8"));
  }
  const db = {
    prepare: (sql) => new Statement(sqlite, sql),
    async batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const out = statements.map((s) => s._runSync());
        sqlite.exec("COMMIT");
        return out;
      } catch (err) {
        sqlite.exec("ROLLBACK");
        throw err;
      }
    },
  };
  return { db, sqlite, close: () => sqlite.close() };
}
