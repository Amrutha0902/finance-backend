const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const Database = require("better-sqlite3");
const { runMigrations, migrationStatus, MigrationError } = require("../src/db/migrator");
const migrations = require("../src/db/migrations");

function memoryDb() {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  return db;
}

describe("versioned migration runner", () => {
  it("applies all migrations to a fresh database and records them", () => {
    const db = memoryDb();
    const ran = runMigrations(db);
    assert.deepEqual(ran, migrations.map((m) => m.id));
    assert.deepEqual(migrationStatus(db).pending, []);
    db.close();
  });

  it("is idempotent when run again", () => {
    const db = memoryDb();
    runMigrations(db);
    assert.deepEqual(runMigrations(db), []);
    db.close();
  });

  it("rolls back a failing migration completely", () => {
    const db = memoryDb();
    const failing = [
      { id: "001_ok", up: (d) => d.exec("CREATE TABLE a (x INTEGER)") },
      { id: "002_bad", up: (d) => { d.exec("CREATE TABLE b (x INTEGER)"); throw new Error("boom"); } },
    ];
    assert.throws(() => runMigrations(db, failing), /boom/);
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name);
    assert.ok(tables.includes("a"));
    assert.ok(!tables.includes("b"), "partial migration must not persist");
    assert.deepEqual(migrationStatus(db, failing).pending, ["002_bad"]);
    db.close();
  });

  it("refuses to run against a database with unknown (newer) migrations", () => {
    const db = memoryDb();
    runMigrations(db);
    db.prepare("INSERT INTO schema_migrations (id) VALUES ('999_future')").run();
    assert.throws(() => runMigrations(db), MigrationError);
    db.close();
  });

  it("rejects an unordered migration list", () => {
    const db = memoryDb();
    const unordered = [{ id: "002_b", up() {} }, { id: "001_a", up() {} }];
    assert.throws(() => runMigrations(db, unordered), /ascending/);
    db.close();
  });

  it("aborts a foreign-key-disabling migration that leaves violations", () => {
    const db = memoryDb();
    const list = [
      { id: "001_tables", up: (d) => d.exec("CREATE TABLE p (id TEXT PRIMARY KEY); CREATE TABLE c (pid TEXT REFERENCES p(id))") },
      { id: "002_orphan", disableForeignKeys: true, up: (d) => d.exec("INSERT INTO c VALUES ('missing')") },
    ];
    assert.throws(() => runMigrations(db, list), /foreign key/);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM c").get().n, 0);
    assert.equal(db.pragma("foreign_keys", { simple: true }), 1, "foreign keys must be re-enabled");
    db.close();
  });
});
