/**
 * Versioned, forward-only schema migrations for SQLite.
 *
 * - Each migration runs inside its own IMMEDIATE transaction together with the
 *   insert into `schema_migrations`, so a failed migration leaves no partial state.
 * - Migrations that rebuild tables set `disableForeignKeys: true`; foreign keys
 *   are switched off outside the transaction (SQLite ignores the pragma inside
 *   one) and `PRAGMA foreign_key_check` must be clean before commit.
 * - A database that contains migrations unknown to this code version is refused,
 *   which prevents an older build from running against a newer schema.
 */
const defaultMigrations = require("./migrations");

class MigrationError extends Error {
  constructor(message) {
    super(message);
    this.name = "MigrationError";
  }
}

function ensureMigrationsTable(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id          TEXT PRIMARY KEY,
      applied_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
  `);
}

function appliedMigrationIds(db) {
  ensureMigrationsTable(db);
  return db.prepare("SELECT id FROM schema_migrations ORDER BY id").all().map((r) => r.id);
}

function validateMigrationList(migrations) {
  const ids = migrations.map((m) => m.id);
  const sorted = [...ids].sort();
  if (ids.some((id, i) => id !== sorted[i]) || new Set(ids).size !== ids.length) {
    throw new MigrationError("Migration list must be unique and in ascending order.");
  }
}

function migrationStatus(db, migrations = defaultMigrations) {
  validateMigrationList(migrations);
  const applied = appliedMigrationIds(db);
  const known = new Set(migrations.map((m) => m.id));
  return {
    applied,
    pending: migrations.filter((m) => !applied.includes(m.id)).map((m) => m.id),
    unknown: applied.filter((id) => !known.has(id)),
  };
}

function runMigrations(db, migrations = defaultMigrations) {
  const status = migrationStatus(db, migrations);
  if (status.unknown.length) {
    throw new MigrationError(
      `Database contains migrations unknown to this version: ${status.unknown.join(", ")}. ` +
        "Refusing to start an older application against a newer schema."
    );
  }

  const ran = [];
  for (const migration of migrations) {
    if (!status.pending.includes(migration.id)) continue;

    if (migration.disableForeignKeys) db.pragma("foreign_keys = OFF");
    try {
      db.transaction(() => {
        migration.up(db);
        if (migration.disableForeignKeys) {
          const violations = db.pragma("foreign_key_check");
          if (violations.length) {
            throw new MigrationError(
              `Migration ${migration.id} would leave ${violations.length} foreign key violation(s).`
            );
          }
        }
        db.prepare("INSERT INTO schema_migrations (id) VALUES (?)").run(migration.id);
      }).immediate();
    } finally {
      if (migration.disableForeignKeys) db.pragma("foreign_keys = ON");
    }
    ran.push(migration.id);
  }
  return ran;
}

module.exports = { runMigrations, migrationStatus, MigrationError };
