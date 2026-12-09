const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const Database = require("better-sqlite3");
require("./helpers");

const { runMigrations } = require("../src/db/migrator");
const migrations = require("../src/db/migrations");
const { runPreflight } = require("../src/db/preflight");

/** A database as an installation of the previous release would have it. */
function legacyDb() {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  runMigrations(db, migrations.slice(0, 2)); // baseline + auth: amount is still REAL
  db.prepare("INSERT INTO users (id, name, email, password, role) VALUES ('admin-1', 'Super Admin', 'admin@finance.com', 'x', 'admin')").run();
  return db;
}

function addLegacy(db, id, amount, { date = "2024-01-15", deleted = false, category = "Salary", notes = null, type = "income" } = {}) {
  db.prepare(`INSERT INTO financial_records (id, amount, type, category, date, notes, created_by, deleted_at)
              VALUES (?, ?, ?, ?, ?, ?, 'admin-1', ?)`).run(id, amount, type, category, date, notes, deleted ? "2024-02-01 10:00:00" : null);
}

describe("migration 003: REAL amounts to integer minor units", () => {
  it("converts realistic legacy values exactly and preserves everything else", () => {
    const db = legacyDb();
    addLegacy(db, "r1", 5000);
    addLegacy(db, "r2", 0.1, { type: "expense", category: "Fees" });
    addLegacy(db, "r3", 1234567.89, { notes: "big invoice" });
    addLegacy(db, "r4", 19.99, { deleted: true });
    addLegacy(db, "r5", 999999999.99, { date: "2024-02-29" });
    const before = db.prepare("SELECT id, type, category, date, notes, created_by, deleted_at, created_at FROM financial_records ORDER BY id").all();

    runMigrations(db);

    const rows = db.prepare("SELECT * FROM financial_records ORDER BY id").all();
    assert.deepEqual(rows.map((r) => r.amount_minor), [500000, 10, 123456789, 1999, 99999999999]);
    assert.ok(rows.every((r) => r.currency === "USD" && r.version === 1));
    assert.deepEqual(
      rows.map(({ id, type, category, date, notes, created_by, deleted_at, created_at }) => ({ id, type, category, date, notes, created_by, deleted_at, created_at })),
      before
    );
    assert.equal(db.prepare("SELECT amount_real FROM legacy_amount_backup WHERE record_id = 'r3'").get().amount_real, 1234567.89);
    const hist = db.prepare("SELECT * FROM financial_record_history WHERE record_id = 'r2'").get();
    assert.equal(hist.action, "migrate");
    assert.equal(JSON.parse(hist.before).amount_real, 0.1);
    assert.equal(JSON.parse(hist.after).amount_minor, 10);
    assert.deepEqual(db.pragma("foreign_key_check"), []);
    assert.equal(db.pragma("integrity_check", { simple: true }), "ok");
    db.close();
  });

  it("integer totals are exact where floating-point accumulation is not", () => {
    const db = legacyDb();
    for (let i = 0; i < 10; i++) addLegacy(db, `c${i}`, 0.1);
    // Accumulating the stored doubles in application code drifts (0.9999999999999999).
    // (SQLite's own SUM uses compensated summation and happens to hide it here.)
    const floatSum = db.prepare("SELECT amount FROM financial_records").all().reduce((a, r) => a + r.amount, 0);
    assert.notEqual(floatSum, 1);
    runMigrations(db);
    assert.equal(db.prepare("SELECT SUM(amount_minor) AS s FROM financial_records").get().s, 100);
    db.close();
  });

  it("aborts without changing anything when values are ambiguous or invalid", async () => {
    const db = legacyDb();
    addLegacy(db, "ok", 10);
    addLegacy(db, "three-decimals", 10.005);
    addLegacy(db, "text", "abc"); // REAL affinity keeps non-numeric text; the old CHECK let it through
    addLegacy(db, "too-big", 1e12);
    addLegacy(db, "bad-date", 5, { date: "2023-02-29" });
    addLegacy(db, "long-category", 5, { category: "x".repeat(150) });
    const snapshot = JSON.stringify(db.prepare("SELECT * FROM financial_records ORDER BY id").all());

    assert.throws(() => runMigrations(db), /5 financial record value\(s\) cannot be migrated exactly/);
    assert.equal(JSON.stringify(db.prepare("SELECT * FROM financial_records ORDER BY id").all()), snapshot, "data untouched");
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => t.name);
    assert.ok(!tables.includes("legacy_amount_backup"));
    assert.ok(!tables.includes("financial_record_history"));
    assert.ok(!db.prepare("SELECT 1 FROM schema_migrations WHERE id = '003_money_minor_units'").get());
    assert.equal(db.pragma("foreign_keys", { simple: true }), 1);

    const report = await runPreflight(db);
    assert.equal(report.ok, false);
    const flagged = report.blocking.filter((b) => b.check === "financial_records").map((b) => `${b.recordId}:${b.field}`).sort();
    assert.deepEqual(flagged, ["bad-date:date", "long-category:category", "text:amount", "three-decimals:amount", "too-big:amount"]);
    db.close();
  });

  it("succeeds once an operator has corrected the flagged values", () => {
    const db = legacyDb();
    addLegacy(db, "three-decimals", 10.005);
    assert.throws(() => runMigrations(db));
    db.prepare("UPDATE financial_records SET amount = 10.01 WHERE id = 'three-decimals'").run();
    runMigrations(db);
    assert.equal(db.prepare("SELECT amount_minor FROM financial_records").get().amount_minor, 1001);
    db.close();
  });

  it("protects the legacy backup table from modification", () => {
    const db = legacyDb();
    addLegacy(db, "r1", 1);
    runMigrations(db);
    assert.throws(() => db.prepare("UPDATE legacy_amount_backup SET amount_real = 2").run(), /read-only/);
    assert.throws(() => db.prepare("DELETE FROM legacy_amount_backup").run(), /read-only/);
    db.close();
  });

  it("migrates an empty legacy ledger", () => {
    const db = legacyDb();
    runMigrations(db);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM financial_records").get().n, 0);
    db.close();
  });

  it("preflight flags a ledger holding several currencies", async () => {
    const db = new Database(":memory:");
    runMigrations(db);
    db.prepare("INSERT INTO users (id, name, email, password, role) VALUES ('a', 'A', 'a@x.test', 'x', 'admin')").run();
    db.prepare("INSERT INTO financial_records (id, amount_minor, currency, type, category, date, created_by) VALUES ('1', 1, 'USD', 'income', 'A', '2024-01-01', 'a'), ('2', 1, 'EUR', 'income', 'A', '2024-01-01', 'a')").run();
    const report = await runPreflight(db);
    assert.ok(report.blocking.some((b) => b.check === "currency"));
    db.close();
  });
});
