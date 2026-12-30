// SQLite on this computer, through Node's own driver.
import { DatabaseSync } from 'node:sqlite';

export function openDb(path) {
  const db = new DatabaseSync(path), cache = new Map();
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  const st = (sql) => { let s = cache.get(sql); if (!s) { s = db.prepare(sql); if (cache.size > 800) cache.clear(); cache.set(sql, s); } return s; };
  const clean = (p) => p.map((v) => (v === undefined ? null : v === true ? 1 : v === false ? 0 : v));
  let depth = 0, parts = 0;
  return {
    all: (sql, p = []) => st(sql).all(...clean(p)),
    get: (sql, p = []) => st(sql).get(...clean(p)),
    run: (sql, p = []) => { st(sql).run(...clean(p)); },
    exec: (sql) => db.exec(sql),
    tx(fn) {
      if (depth) return fn();
      db.exec('BEGIN IMMEDIATE');
      depth = 1;
      try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } finally { depth = 0; }
    },
    /** A part of a transaction that can fail on its own, leaving the rest in place. */
    nest(fn) {
      const n = `part${++parts}`;
      db.exec(`SAVEPOINT ${n}`);
      try { const r = fn(); db.exec(`RELEASE ${n}`); return r; } catch (e) { db.exec(`ROLLBACK TO ${n}; RELEASE ${n}`); throw e; }
    },
    backupTo: (file) => db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`),
    close: () => { cache.clear(); db.close(); },
  };
}
