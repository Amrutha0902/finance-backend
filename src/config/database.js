const Database = require("better-sqlite3");
const path = require("path");
const { getConfig } = require("./env");
const { runMigrations } = require("../db/migrator");

let db;

/**
 * Opens (once) the SQLite connection with durability and integrity pragmas:
 * - WAL journalling for concurrent readers with a single writer (file databases),
 * - synchronous=FULL so committed financial writes survive power loss,
 * - foreign key enforcement,
 * - a busy timeout so a competing writer waits instead of failing immediately.
 */
function getDb() {
  if (!db) {
    const { dbPath } = getConfig();
    const finalPath = dbPath === ":memory:" ? ":memory:" : path.resolve(dbPath);

    db = new Database(finalPath);
    if (dbPath !== ":memory:") {
      db.pragma("journal_mode = WAL");
    }
    db.pragma("synchronous = FULL");
    db.pragma("foreign_keys = ON");
    db.pragma("busy_timeout = 5000");
  }
  return db;
}

/**
 * Closes the database connection. Used for test isolation and graceful shutdown.
 */
function resetDb() {
  if (db) {
    db.close();
    db = null;
  }
}

/**
 * Brings the schema up to date by applying pending versioned migrations.
 * Name kept for compatibility with existing callers.
 */
function initializeSchema() {
  return runMigrations(getDb());
}

module.exports = { getDb, resetDb, initializeSchema };
