const { describe, it, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const Database = require("better-sqlite3");
require("./helpers");

const { runMigrations } = require("../src/db/migrator");
const { createBackup, verifyBackup, restoreBackup, listBackups, BackupError } = require("../src/db/backup");

const ROOT = path.resolve(__dirname, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "finledger-db-"));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
let n = 0;
const fresh = (label) => path.join(tmp, `${label}-${++n}.db`);

/** A migrated, WAL-mode file database with one admin and `records` records. */
function seededDb(file, records = 3) {
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  runMigrations(db);
  db.prepare("INSERT INTO users (id, name, email, password, role) VALUES ('admin', 'Admin', 'admin@x.test', 'x', 'admin')").run();
  const ins = db.prepare("INSERT INTO financial_records (id, amount_minor, currency, type, category, date, created_by) VALUES (?, ?, 'USD', 'income', 'Seed', '2024-01-01', 'admin')");
  for (let i = 0; i < records; i++) ins.run(`rec-${i}`, 100 + i);
  return db;
}

const count = (db) => db.prepare("SELECT COUNT(*) AS n FROM financial_records").get().n;

function node(args, env = {}) {
  return spawnSync(process.execPath, args, { cwd: ROOT, env: { ...process.env, LOG_LEVEL: "silent", ...env }, encoding: "utf8" });
}

describe("online backup", () => {
  it("writes a verified backup with a checksummed manifest", async () => {
    const db = seededDb(fresh("src"), 5);
    const dir = path.join(tmp, "b1");
    const { file, manifest } = await createBackup(db, dir);
    assert.equal(manifest.counts.financial_records, 5);
    assert.equal(manifest.pending.length, 0);
    assert.match(manifest.sha256, /^[0-9a-f]{64}$/);
    assert.deepEqual(verifyBackup(file).counts, manifest.counts);
    db.close();
  });

  it("completes a consistent snapshot while another process keeps writing", async () => {
    const file = fresh("busy");
    seededDb(file, 2000).close();

    const writer = spawn(process.execPath, ["-e", `
      const db = new (require("better-sqlite3"))(process.env.F);
      db.pragma("busy_timeout = 5000");

      const ins = db.prepare("INSERT INTO financial_records (id, amount_minor, currency, type, category, date, created_by) VALUES (?, 1, 'USD', 'expense', 'Live', '2024-02-01', 'admin')");

      let i = 0;

      ins.run("live-" + i++);
      process.stdout.write("started\\n");

      const end = Date.now() + 2000;

      while (Date.now() < end) {
        ins.run("live-" + i++);
      }

      db.close();
      process.stdout.write(JSON.stringify({ total: i }) + "\\n");
    `], {
      cwd: ROOT,
      env: { ...process.env, F: file, FORCE_COLOR: "0" }
    });

    let out = "";
    let errOut = "";
    let readyTimer;

    const completion = new Promise((resolve) => {
      writer.once("error", (error) => resolve({ error }));
      writer.once("close", (code, signal) => resolve({ code, signal }));
    });

    writer.stderr.on("data", (d) => {
      errOut += d.toString();
    });

    const ready = new Promise((resolve, reject) => {
      readyTimer = setTimeout(() => {
        reject(new Error("Writer readiness timeout"));
      }, 10000);

      writer.stdout.on("data", (d) => {
        out += d.toString();

        if (out.includes("started\n")) {
          clearTimeout(readyTimer);
          resolve();
        }
      });
    });

    try {
      await Promise.race([
        ready,
        completion.then((result) => {
          throw new Error("Writer exited before readiness: " +
            JSON.stringify(result));
        })
      ]);

      const db = new Database(file);

      let backup;
      let manifest;

      try {
        db.pragma("busy_timeout = 5000");

        ({ file: backup, manifest } = await createBackup(
          db, path.join(tmp, "b2")
        ));
      } finally {
        db.close();
      }

      const result = await completion;

      assert.equal(result.error, undefined);
      assert.equal(result.code, 0, errOut);
      assert.equal(result.signal, null);
      assert.equal(errOut, "");

      const lines = out.trim().split(/\r?\n/);
      const { total } = JSON.parse(lines[lines.length - 1]);

      assert.ok(Number.isSafeInteger(total));
      assert.ok(total > 0, "writer committed records");

      const sourceDb = new Database(file, { readonly: true });

      try {
        const live = sourceDb.prepare(
          "SELECT COUNT(*) AS n FROM financial_records WHERE category = 'Live'"
        ).get().n;

        assert.equal(live, total);
        assert.equal(count(sourceDb), 2000 + total);
      } finally {
        sourceDb.close();
      }

      assert.deepEqual(
        verifyBackup(backup).counts,
        manifest.counts
      );

      assert.ok(manifest.counts.financial_records > 2000);
      assert.ok(manifest.counts.financial_records <= 2000 + total);

      const snapshot = new Database(backup, { readonly: true });

      try {
        const live = snapshot.prepare(
          "SELECT COUNT(*) AS n FROM financial_records WHERE category = 'Live'"
        ).get().n;

        assert.equal(count(snapshot), 2000 + live);
        assert.equal(count(snapshot), manifest.counts.financial_records);
        assert.ok(live > 0 && live <= total);
      } finally {
        snapshot.close();
      }
    } finally {
      clearTimeout(readyTimer);

      if (writer.exitCode === null && writer.signalCode === null) {
        writer.kill();
      }

      await completion;
    }
  });

  it("detects a tampered backup by checksum", async () => {
    const db = seededDb(fresh("tamper"));
    const { file } = await createBackup(db, path.join(tmp, "b3"));
    fs.appendFileSync(file, Buffer.from([0]));
    assert.throws(() => verifyBackup(file), /Checksum mismatch/);
    db.close();
  });

  it("rejects a corrupted database file", () => {
    const file = fresh("corrupt");
    fs.writeFileSync(file, Buffer.alloc(8192, 7));
    assert.throws(() => verifyBackup(file));
  });

  it("keeps only the requested number of backups", async () => {
    const db = seededDb(fresh("prune"));
    const dir = path.join(tmp, "b4");
    for (let i = 0; i < 4; i++) {
      await createBackup(db, dir, { keep: 2 });
      await new Promise((r) => setTimeout(r, 5));
    }
    assert.equal(listBackups(dir).length, 2);
    assert.equal(fs.readdirSync(dir).filter((f) => f.endsWith(".json")).length, 2);
    db.close();
  });
});

describe("restore", () => {
  it("restores the backed-up state and preserves the replaced database", async () => {
    const file = fresh("restore");
    const db = seededDb(file, 3);
    const { file: backup } = await createBackup(db, path.join(tmp, "b5"));
    db.prepare("DELETE FROM financial_records WHERE id = 'rec-0'").run(); // a mistake to undo
    db.prepare("INSERT INTO financial_records (id, amount_minor, currency, type, category, date, created_by) VALUES ('later', 1, 'USD', 'income', 'X', '2024-01-01', 'admin')").run();
    db.close(); // the API must be stopped

    const result = restoreBackup({ backupFile: backup, dbPath: file });
    const restored = new Database(file, { readonly: true });
    assert.deepEqual(restored.prepare("SELECT id FROM financial_records ORDER BY id").all().map((r) => r.id), ["rec-0", "rec-1", "rec-2"]);
    restored.close();

    const preserved = new Database(result.preserved, { readonly: true });
    assert.equal(preserved.prepare("SELECT COUNT(*) AS n FROM financial_records WHERE id = 'later'").get().n, 1, "post-backup writes kept aside");
    preserved.close();
  });

  it("refuses to restore an unverifiable backup and leaves the database untouched", () => {
    const file = fresh("keep");
    seededDb(file).close();
    const bad = fresh("bad-backup");
    fs.writeFileSync(bad, "not a database");
    assert.throws(() => restoreBackup({ backupFile: bad, dbPath: file }));
    const db = new Database(file, { readonly: true });
    assert.equal(count(db), 3);
    db.close();
  });

  it("refuses a backup from a newer schema", async () => {
    const db = seededDb(fresh("newer"));
    db.prepare("INSERT INTO schema_migrations (id) VALUES ('999_future')").run();
    const { file } = await createBackup(db, path.join(tmp, "b6")).catch((e) => ({ error: e }));
    assert.equal(file, undefined);
    db.close();
    assert.ok(BackupError);
  });
});

describe("database CLIs", () => {
  it("backs up, verifies (dry run) and restores through npm scripts' entry points", () => {
    const file = fresh("cli");
    seededDb(file, 4).close();
    const dir = path.join(tmp, "cli-backups");
    const backup = node(["scripts/db-backup.js", "--db", file, "--dir", dir, "--keep", "3"]);
    assert.equal(backup.status, 0, backup.stderr);
    assert.match(backup.stdout, /verified/);
    const [name] = listBackups(dir);

    const dry = node(["scripts/db-restore.js", "--from", path.join(dir, name), "--db", file]);
    assert.equal(dry.status, 0, dry.stderr);
    assert.match(dry.stdout, /dry run/);

    const real = node(["scripts/db-restore.js", "--from", path.join(dir, name), "--db", file, "--confirm"]);
    assert.equal(real.status, 0, real.stderr);
    assert.match(real.stdout, /preserved/);

    assert.equal(node(["scripts/db-backup.js", "--db", path.join(tmp, "missing.db"), "--dir", dir]).status, 1);
    assert.equal(node(["scripts/db-restore.js"]).status, 1);
  });

  it("reports and applies migrations with db:migrate", () => {
    const file = fresh("migrate");
    const status = node(["scripts/db-migrate.js", "--status"], { DB_PATH: file });
    assert.match(status.stdout, /pending: 001_baseline/);
    const apply = node(["scripts/db-migrate.js"], { DB_PATH: file });
    assert.match(apply.stdout, /applied 001_baseline, 002_auth_security, 003_money_minor_units, 004_idempotency_keys/);
    assert.match(node(["scripts/db-migrate.js"], { DB_PATH: file }).stdout, /already current/);
  });
});

describe("concurrency on a shared database file", () => {
  it("WAL readers keep a consistent snapshot while a write transaction is open", () => {
    const file = fresh("wal");
    const writer = seededDb(file, 3);
    const reader = new Database(file, { readonly: true });
    writer.prepare("BEGIN IMMEDIATE").run();
    writer.prepare("INSERT INTO financial_records (id, amount_minor, currency, type, category, date, created_by) VALUES ('pending', 1, 'USD', 'income', 'X', '2024-01-01', 'admin')").run();
    assert.equal(count(reader), 3, "uncommitted rows are invisible and the reader is not blocked");
    writer.prepare("COMMIT").run();
    assert.equal(count(reader), 4);
    reader.close();
    writer.close();
  });

  it("a second writer waits for the first and fails cleanly with SQLITE_BUSY after its timeout", () => {
    const file = fresh("busy-writer");
    const a = seededDb(file);
    const b = new Database(file);
    b.pragma("busy_timeout = 50");
    a.prepare("BEGIN IMMEDIATE").run();
    assert.throws(() => b.transaction(() => {}).immediate(), (e) => e.code === "SQLITE_BUSY");
    a.prepare("COMMIT").run();
    b.transaction(() => {}).immediate();
    a.close();
    b.close();
  });

  function runChild(script, env) {
    return new Promise((resolve) => {
      const child = spawn(process.execPath, ["-e", script], { cwd: ROOT, env: { ...process.env, LOG_LEVEL: "silent", ...env } });
      let out = "";
      let errOut = "";
      child.stdout.on("data", (d) => (out += d));
      child.stderr.on("data", (d) => (errOut += d));
      child.on("close", (code) => resolve({ code, out, errOut }));
    });
  }

  it("separate processes provisioning concurrently create exactly one administrator", async () => {
    const file = fresh("procs-admin");
    const db = new Database(file);
    db.pragma("journal_mode = WAL");
    runMigrations(db);
    db.close();
    const script = `
      const { provisionAdmin } = require("./src/services/provisioning.service");
      provisionAdmin({ email: process.env.E, password: "Ledger-Ready-2026" })
        .then((r) => { console.log(r.action); })
        .catch((e) => { console.log("refused:" + e.name); });`;
    const results = await Promise.all(["a", "b", "c", "d"].map((x) => runChild(script, { DB_PATH: file, E: `${x}@x.test` })));
    const outputs = results.map((r) => r.out.trim()).sort();
    assert.equal(outputs.filter((o) => o === "created").length, 1, JSON.stringify(results));
    const check = new Database(file, { readonly: true });
    assert.equal(check.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").get().n, 1);
    check.close();
  });

  it("separate processes retrying with one idempotency key create exactly one record", async () => {
    const file = fresh("procs-idem");
    seededDb(file, 0).close();
    const script = `
      const svc = require("./src/services/record.service");
      const idem = require("./src/services/idempotency.service");
      const body = { amount: 1050, type: "income", category: "Retry", date: "2024-03-01" };
      const r = svc.createRecord(body, "admin", { idempotencyKey: "retry-key-0001", requestHash: idem.requestHash("POST", "/api/records", body) });
      console.log(r.body.id);`;
    const results = await Promise.all([1, 2, 3, 4].map(() => runChild(script, { DB_PATH: file })));
    assert.ok(results.every((r) => r.code === 0), JSON.stringify(results.map((r) => r.errOut)));
    assert.equal(new Set(results.map((r) => r.out.trim())).size, 1);
    const check = new Database(file, { readonly: true });
    assert.equal(count(check), 1);
    check.close();
  });
});
