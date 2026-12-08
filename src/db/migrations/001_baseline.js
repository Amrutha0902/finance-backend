/**
 * Baseline: the schema as it existed before versioned migrations were introduced.
 * Uses IF NOT EXISTS so existing installations adopt the migration history
 * without any data change.
 */
module.exports = {
  id: "001_baseline",
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id          TEXT PRIMARY KEY,
        name        TEXT NOT NULL,
        email       TEXT NOT NULL UNIQUE,
        password    TEXT NOT NULL,
        role        TEXT NOT NULL CHECK(role IN ('admin', 'analyst', 'viewer')),
        status      TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'inactive')),
        created_at  TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS financial_records (
        id          TEXT PRIMARY KEY,
        amount      REAL NOT NULL CHECK(amount > 0),
        type        TEXT NOT NULL CHECK(type IN ('income', 'expense')),
        category    TEXT NOT NULL,
        date        TEXT NOT NULL,
        notes       TEXT,
        deleted_at  TEXT DEFAULT NULL,
        created_by  TEXT NOT NULL REFERENCES users(id),
        created_at  TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX IF NOT EXISTS idx_records_type     ON financial_records(type);
      CREATE INDEX IF NOT EXISTS idx_records_category ON financial_records(category);
      CREATE INDEX IF NOT EXISTS idx_records_date     ON financial_records(date);
      CREATE INDEX IF NOT EXISTS idx_records_deleted  ON financial_records(deleted_at);
    `);
  },
};
