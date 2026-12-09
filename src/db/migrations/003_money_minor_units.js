/**
 * Financial data integrity:
 * - financial_records.amount (REAL) becomes amount_minor (INTEGER hundredths)
 *   plus an explicit currency column;
 * - strict CHECK constraints on amount, date (a real calendar date),
 *   category and notes;
 * - attribution columns (updated_by, deleted_by) and an optimistic-locking
 *   version counter;
 * - an append-only financial_record_history table.
 *
 * Fail-closed: if any legacy row holds a value that cannot be converted
 * exactly (more than two decimals, non-numeric, non-positive, too large) or
 * an impossible date, the migration aborts and nothing changes. Every
 * original REAL value is preserved in legacy_amount_backup.
 */
const { getConfig } = require("../../config/env");
const { legacyRealToMinor, MAX_AMOUNT_MINOR } = require("../../utils/money");
const { isValidCalendarDate } = require("../../utils/dates");

const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

/** Returns the problems that would block conversion of legacy rows (read-only). */
function findLegacyRecordProblems(db) {
  const columns = db.prepare("PRAGMA table_info(financial_records)").all().map((c) => c.name);
  if (!columns.includes("amount")) return [];

  const problems = [];
  const rows = db.prepare(`
    SELECT id, amount, typeof(amount) AS amount_type, date, category, notes FROM financial_records ORDER BY id
  `).all();
  for (const r of rows) {
    if (!["real", "integer"].includes(r.amount_type) || legacyRealToMinor(Number(r.amount)) === null) {
      problems.push({ id: r.id, field: "amount", value: r.amount, reason: "not exactly representable as a positive amount with at most 2 decimals (max 999999999.99)" });
    }
    if (!isValidCalendarDate(r.date)) {
      problems.push({ id: r.id, field: "date", value: r.date, reason: "not a valid calendar date between 1900-01-01 and 2100-12-31" });
    }
    if (typeof r.category !== "string" || r.category.trim().length === 0 || r.category.length > 100 || CONTROL_CHARS.test(r.category)) {
      problems.push({ id: r.id, field: "category", value: r.category, reason: "must be 1-100 characters without control characters" });
    }
    if (r.notes !== null && (typeof r.notes !== "string" || r.notes.length > 500 || CONTROL_CHARS.test(r.notes))) {
      problems.push({ id: r.id, field: "notes", value: null, reason: "must be at most 500 characters without control characters" });
    }
  }
  return problems;
}

module.exports = {
  id: "003_money_minor_units",
  disableForeignKeys: true,
  findLegacyRecordProblems,
  up(db) {
    const problems = findLegacyRecordProblems(db);
    if (problems.length) {
      const sample = problems.slice(0, 10).map((p) => `${p.id} (${p.field})`).join(", ");
      throw new Error(
        `${problems.length} financial record value(s) cannot be migrated exactly: ${sample}` +
          `${problems.length > 10 ? ", …" : ""}. No data was changed. Run \`npm run db:preflight\` for the full list, ` +
          "correct the values deliberately, then restart."
      );
    }

    const currency = getConfig().currency;

    db.exec(`
      CREATE TABLE legacy_amount_backup (
        record_id    TEXT PRIMARY KEY,
        amount_real  REAL NOT NULL,
        migrated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );
      INSERT INTO legacy_amount_backup (record_id, amount_real) SELECT id, amount FROM financial_records;

      CREATE TABLE financial_records_new (
        id            TEXT PRIMARY KEY,
        amount_minor  INTEGER NOT NULL CHECK (typeof(amount_minor) = 'integer' AND amount_minor > 0 AND amount_minor <= ${MAX_AMOUNT_MINOR}),
        currency      TEXT NOT NULL CHECK (length(currency) = 3 AND currency = upper(currency)),
        type          TEXT NOT NULL CHECK (type IN ('income', 'expense')),
        category      TEXT NOT NULL CHECK (length(trim(category)) BETWEEN 1 AND 100),
        date          TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(date) IS date AND date BETWEEN '1900-01-01' AND '2100-12-31'),
        notes         TEXT CHECK (notes IS NULL OR length(notes) <= 500),
        version       INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
        created_by    TEXT NOT NULL REFERENCES users(id),
        updated_by    TEXT REFERENCES users(id),
        deleted_by    TEXT REFERENCES users(id),
        deleted_at    TEXT DEFAULT NULL,
        created_at    TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `);

    const insert = db.prepare(`
      INSERT INTO financial_records_new
        (id, amount_minor, currency, type, category, date, notes, created_by, deleted_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const r of db.prepare("SELECT * FROM financial_records").all()) {
      insert.run(r.id, legacyRealToMinor(Number(r.amount)), currency, r.type, r.category.trim(), r.date, r.notes,
        r.created_by, r.deleted_at, r.created_at, r.updated_at);
    }

    db.exec(`
      DROP TABLE financial_records;
      ALTER TABLE financial_records_new RENAME TO financial_records;

      CREATE INDEX idx_records_type          ON financial_records(type);
      CREATE INDEX idx_records_category      ON financial_records(category);
      CREATE INDEX idx_records_date          ON financial_records(date);
      CREATE INDEX idx_records_deleted       ON financial_records(deleted_at);
      CREATE INDEX idx_records_created_by    ON financial_records(created_by);
      CREATE INDEX idx_records_active_date   ON financial_records(deleted_at, date, id);

      CREATE TABLE financial_record_history (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        record_id   TEXT NOT NULL,
        version     INTEGER NOT NULL,
        action      TEXT NOT NULL CHECK (action IN ('migrate', 'create', 'update', 'delete')),
        changed_by  TEXT,
        changed_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        request_id  TEXT,
        before      TEXT,
        after       TEXT,
        UNIQUE (record_id, version)
      );
      CREATE INDEX idx_history_record ON financial_record_history(record_id, version);

      CREATE TRIGGER record_history_no_update BEFORE UPDATE ON financial_record_history
      BEGIN SELECT RAISE(ABORT, 'financial_record_history is append-only'); END;
      CREATE TRIGGER record_history_no_delete BEFORE DELETE ON financial_record_history
      BEGIN SELECT RAISE(ABORT, 'financial_record_history is append-only'); END;

      CREATE TRIGGER legacy_backup_no_update BEFORE UPDATE ON legacy_amount_backup
      BEGIN SELECT RAISE(ABORT, 'legacy_amount_backup is read-only'); END;
      CREATE TRIGGER legacy_backup_no_delete BEFORE DELETE ON legacy_amount_backup
      BEGIN SELECT RAISE(ABORT, 'legacy_amount_backup is read-only'); END;
    `);

    // Version 1 of every pre-existing record is documented as a migration.
    db.exec(`
      INSERT INTO financial_record_history (record_id, version, action, changed_by, before, after)
      SELECT r.id, 1, 'migrate', NULL,
             json_object('amount_real', b.amount_real),
             json_object('amount_minor', r.amount_minor, 'currency', r.currency, 'type', r.type,
                         'category', r.category, 'date', r.date, 'notes', r.notes, 'deleted_at', r.deleted_at)
      FROM financial_records r JOIN legacy_amount_backup b ON b.record_id = r.id;
    `);
  },
};
