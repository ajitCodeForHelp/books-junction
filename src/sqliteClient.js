// Knex SQLite client backed by Node's built-in `node:sqlite` (Node >= 22.5) — no native module to compile,
// so `npm install` works on Windows without Python / Visual Studio build tools.
const Client = require('knex/lib/dialects/better-sqlite3');
const { DatabaseSync } = require('node:sqlite');

class NodeSqliteClient extends Client {
  _driver() { return {}; }
  async acquireRawConnection() {
    const db = new DatabaseSync(this.connectionSettings.filename);
    db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
    return {
      prepare(sql) {
        const st = db.prepare(sql);
        const reader = st.columns().length > 0;
        const clean = (b) => b.map((v) => (v === undefined ? null : v));
        return {
          reader, safeIntegers() {},
          all: (b) => st.all(...clean(b)).map((r) => ({ ...r })),
          run: (b) => { const r = st.run(...clean(b)); return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) }; },
        };
      },
      close() { db.close(); },
    };
  }
}
module.exports = NodeSqliteClient;
