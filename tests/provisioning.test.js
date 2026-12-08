const { describe, it, beforeEach, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const bcrypt = require("bcryptjs");
const Database = require("better-sqlite3");

const { setupTestDb, createTestUser } = require("./helpers");
const { getDb } = require("../src/config/database");
const { provisionAdmin, ProvisioningError } = require("../src/services/provisioning.service");
const { findAccountsWithDefaultCredentials } = require("../src/services/startupChecks.service");
const { runPreflight } = require("../src/db/preflight");
const { runMigrations } = require("../src/db/migrator");
const migrations = require("../src/db/migrations");

const STRONG = "Ledger-Ready-2026";
const OTHER = "Another-Good-Pass-9";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "finledger-test-"));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

beforeEach(() => setupTestDb());

describe("administrator provisioning service", () => {
  it("creates the first administrator on a fresh database", async () => {
    const r = await provisionAdmin({ email: "Ops@Example.test", name: "Ops Admin", password: STRONG });
    assert.equal(r.action, "created");
    const u = getDb().prepare("SELECT * FROM users WHERE id = ?").get(r.userId);
    assert.equal(u.email, "ops@example.test");
    assert.equal(u.role, "admin");
    assert.equal(await bcrypt.compare(STRONG, u.password), true);
    assert.ok(getDb().prepare("SELECT 1 FROM audit_log WHERE action = 'admin.provisioned' AND entity_id = ?").get(r.userId));
  });

  it("is idempotent and never changes an existing administrator's password", async () => {
    await provisionAdmin({ email: "ops@example.test", password: STRONG });
    const r = await provisionAdmin({ email: "ops@example.test", password: OTHER });
    assert.equal(r.action, "unchanged");
    const u = getDb().prepare("SELECT password FROM users WHERE email = 'ops@example.test'").get();
    assert.equal(await bcrypt.compare(STRONG, u.password), true);
    assert.equal(getDb().prepare("SELECT COUNT(*) AS n FROM users").get().n, 1);
  });

  it("refuses to promote an existing non-admin account", async () => {
    createTestUser(getDb(), { email: "viewer@example.test", role: "viewer" });
    await assert.rejects(provisionAdmin({ email: "viewer@example.test", password: STRONG }), ProvisioningError);
    assert.equal(getDb().prepare("SELECT role FROM users WHERE email = 'viewer@example.test'").get().role, "viewer");
  });

  it("refuses to reactivate an inactive administrator", async () => {
    createTestUser(getDb(), { email: "old@example.test", role: "admin", status: "inactive" });
    await assert.rejects(provisionAdmin({ email: "old@example.test", password: STRONG }), /not an active administrator/);
  });

  it("refuses to add another administrator unless explicitly allowed", async () => {
    await provisionAdmin({ email: "first@example.test", password: STRONG });
    await assert.rejects(provisionAdmin({ email: "second@example.test", password: STRONG }), /already exists/);
    const r = await provisionAdmin({ email: "second@example.test", password: STRONG, allowAdditional: true });
    assert.equal(r.action, "created");
  });

  it("concurrent provisioning on an empty database creates exactly one administrator", async () => {
    const results = await Promise.allSettled([
      provisionAdmin({ email: "a@example.test", password: STRONG }),
      provisionAdmin({ email: "b@example.test", password: STRONG }),
    ]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(getDb().prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").get().n, 1);
  });

  it("rejects invalid e-mail, name and weak passwords with exit code 1", async () => {
    for (const input of [
      { email: "not-an-email", password: STRONG },
      { email: "ops@example.test", name: "x", password: STRONG },
      { email: "ops@example.test", password: "admin123" },
    ]) {
      await assert.rejects(provisionAdmin(input), (e) => e instanceof ProvisioningError && e.exitCode === 1);
    }
    assert.equal(getDb().prepare("SELECT COUNT(*) AS n FROM users").get().n, 0);
  });

  it("rotates an administrator password and revokes their sessions", async () => {
    const { userId } = await provisionAdmin({ email: "ops@example.test", password: STRONG });
    getDb().prepare("INSERT INTO sessions (id, user_id, created_at, expires_at) VALUES ('s1', ?, 1, 9999999999)").run(userId);
    const r = await provisionAdmin({ email: "ops@example.test", password: OTHER, mode: "rotate" });
    assert.equal(r.action, "rotated");
    assert.equal(r.revokedSessions, 1);
    const u = getDb().prepare("SELECT password FROM users WHERE id = ?").get(userId);
    assert.equal(await bcrypt.compare(OTHER, u.password), true);
  });

  it("refuses to rotate a non-administrator or unknown account", async () => {
    createTestUser(getDb(), { email: "viewer@example.test", role: "viewer" });
    await assert.rejects(provisionAdmin({ email: "viewer@example.test", password: OTHER, mode: "rotate" }), /No administrator/);
    await assert.rejects(provisionAdmin({ email: "ghost@example.test", password: OTHER, mode: "rotate" }), /No administrator/);
    await assert.rejects(provisionAdmin({ email: "ghost@example.test", password: OTHER, mode: "bogus" }), /Unknown mode/);
  });
});

describe("published default credential detection", () => {
  it("finds active accounts that accept the old published passwords", async () => {
    createTestUser(getDb(), { email: "admin@finance.com", role: "admin", password: bcrypt.hashSync("admin123", 4) });
    createTestUser(getDb(), { email: "viewer@finance.com", role: "viewer", password: bcrypt.hashSync("rotated-already-1", 4) });
    createTestUser(getDb(), { email: "analyst@finance.com", role: "analyst", status: "inactive", password: bcrypt.hashSync("analyst123", 4) });
    const found = await findAccountsWithDefaultCredentials();
    assert.deepEqual(found.map((f) => f.email), ["admin@finance.com"]);
  });
});

// ── Real CLI processes against isolated temporary database files ────────────
function cli(script, args, { env = {}, input } = {}) {
  return spawnSync(process.execPath, [script, ...args], {
    cwd: path.resolve(__dirname, ".."),
    env: { ...process.env, LOG_LEVEL: "silent", ...env },
    input,
    encoding: "utf8",
  });
}

describe("admin:provision CLI", () => {
  const dbPath = () => path.join(tmp, `cli-${Date.now()}-${Math.random()}.db`);

  it("refuses passwords on the command line", () => {
    const r = cli("scripts/provision-admin.js", ["--email", "a@example.test", "--password", STRONG], { env: { DB_PATH: dbPath() } });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /command-line arguments/);
  });

  it("creates from a password file, never prints the password, and is repeatable", () => {
    const db = dbPath();
    const pwFile = path.join(tmp, "pw.txt");
    fs.writeFileSync(pwFile, STRONG + "\n");
    const args = ["--email", "ops@example.test", "--name", "Ops Admin", "--password-file", pwFile];
    const first = cli("scripts/provision-admin.js", args, { env: { DB_PATH: db } });
    assert.equal(first.status, 0, first.stderr);
    assert.match(first.stdout, /created/);
    assert.equal((first.stdout + first.stderr).includes(STRONG), false);

    const second = cli("scripts/provision-admin.js", args, { env: { DB_PATH: db } });
    assert.equal(second.status, 0);
    assert.match(second.stdout, /nothing changed/);

    const conn = new Database(db, { readonly: true });
    const u = conn.prepare("SELECT password FROM users WHERE email = 'ops@example.test'").get();
    conn.close();
    assert.equal(bcrypt.compareSync(STRONG, u.password), true, "trailing newline stripped from file");
  });

  it("reads the password from stdin and rotates", () => {
    const db = dbPath();
    assert.equal(cli("scripts/provision-admin.js", ["--email", "ops@example.test", "--password-stdin"], { env: { DB_PATH: db }, input: STRONG }).status, 0);
    const r = cli("scripts/provision-admin.js", ["--email", "ops@example.test", "--password-stdin", "--rotate-password"], { env: { DB_PATH: db }, input: OTHER + "\n" });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /rotated/);
  });

  it("exits 2 when refusing and 1 without a password source", () => {
    const db = dbPath();
    cli("scripts/provision-admin.js", ["--email", "first@example.test", "--password-stdin"], { env: { DB_PATH: db }, input: STRONG });
    const refused = cli("scripts/provision-admin.js", ["--email", "second@example.test", "--password-stdin"], { env: { DB_PATH: db }, input: STRONG });
    assert.equal(refused.status, 2);
    const noSource = cli("scripts/provision-admin.js", ["--email", "x@example.test"], { env: { DB_PATH: db, ADMIN_PASSWORD: "" }, input: "" });
    assert.equal(noSource.status, 1);
    const unknownFlag = cli("scripts/provision-admin.js", ["--email", "x@example.test", "--make-me-admin"], { env: { DB_PATH: db } });
    assert.equal(unknownFlag.status, 1);
  });

  it("accepts ADMIN_EMAIL / ADMIN_PASSWORD from the environment (platform secrets)", () => {
    const r = cli("scripts/provision-admin.js", [], { env: { DB_PATH: dbPath(), ADMIN_EMAIL: "env@example.test", ADMIN_PASSWORD: STRONG } });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.includes(STRONG), false);
  });
});

describe("seed:demo CLI", () => {
  it("refuses to run in production", () => {
    const r = cli("scripts/seed-demo.js", [], {
      env: { NODE_ENV: "production", DB_PATH: path.join(tmp, "prod.db"), TRUST_PROXY: "false", BCRYPT_COST: "12", DEMO_PASSWORD: STRONG },
    });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /production/);
    assert.equal(fs.existsSync(path.join(tmp, "prod.db")), false, "no database file is created");
  });

  it("requires DEMO_PASSWORD and enforces the policy", () => {
    const db = path.join(tmp, "demo-policy.db");
    assert.equal(cli("scripts/seed-demo.js", [], { env: { DB_PATH: db, DEMO_PASSWORD: "" } }).status, 1);
    const weak = cli("scripts/seed-demo.js", [], { env: { DB_PATH: db, DEMO_PASSWORD: "admin123" } });
    assert.equal(weak.status, 1);
    assert.match(weak.stderr, /DEMO_PASSWORD rejected/);
  });

  it("is idempotent and never prints the password", () => {
    const db = path.join(tmp, "demo.db");
    const first = cli("scripts/seed-demo.js", [], { env: { DB_PATH: db, DEMO_PASSWORD: STRONG } });
    assert.equal(first.status, 0, first.stderr);
    assert.match(first.stdout, /3 demo account\(s\) and 20 sample record\(s\)/);
    assert.equal(first.stdout.includes(STRONG), false);
    const second = cli("scripts/seed-demo.js", [], { env: { DB_PATH: db, DEMO_PASSWORD: STRONG } });
    assert.match(second.stdout, /0 demo account\(s\) and 0 sample record\(s\)/);
    const conn = new Database(db, { readonly: true });
    assert.equal(conn.prepare("SELECT COUNT(*) AS n FROM financial_records").get().n, 20);
    assert.equal(conn.prepare("SELECT COUNT(*) AS n FROM users WHERE email LIKE '%@finance.com'").get().n, 0);
    conn.close();
  });
});

describe("startup with published default credentials", () => {
  it("refuses to start in production while the old admin123 password works", () => {
    const db = path.join(tmp, "legacy-prod.db");
    const conn = new Database(db);
    runMigrations(conn);
    conn.prepare("INSERT INTO users (id, name, email, password, role) VALUES ('legacy', 'Super Admin', 'admin@finance.com', ?, 'admin')")
      .run(bcrypt.hashSync("admin123", 10));
    conn.close();
    const r = spawnSync(process.execPath, ["src/server.js"], {
      cwd: path.resolve(__dirname, ".."),
      env: { ...process.env, NODE_ENV: "production", DB_PATH: db, TRUST_PROXY: "false", BCRYPT_COST: "12", PORT: "39999", LOG_LEVEL: "error" },
      encoding: "utf8",
      timeout: 20000,
    });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /published default passwords/);
    assert.equal(r.stderr.includes("admin123"), false, "the password itself is not logged");
  });
});

describe("db:preflight", () => {
  function legacyDb(file) {
    const conn = new Database(file);
    runMigrations(conn, [migrations[0]]); // baseline only = pre-upgrade installation
    return conn;
  }

  it("reports e-mail normalisation collisions as blocking, and the migration refuses them", async () => {
    const file = path.join(tmp, "collide.db");
    const conn = legacyDb(file);
    conn.prepare("INSERT INTO users (id, name, email, password, role) VALUES ('u1', 'A', 'Same@Example.test', 'x', 'viewer'), ('u2', 'B', 'same@example.test', 'x', 'viewer')").run();
    const report = await runPreflight(conn);
    assert.equal(report.ok, false);
    assert.deepEqual(report.blocking[0].userIds.sort(), ["u1", "u2"]);
    assert.throws(() => runMigrations(conn), /merge 1 group/);
    assert.equal(conn.prepare("SELECT COUNT(*) AS n FROM users").get().n, 2, "no data changed");
    conn.close();

    const r = cli("scripts/db-preflight.js", ["--db", file]);
    assert.equal(r.status, 3);
    assert.match(r.stdout, /BLOCKING/);
  });

  it("normalises e-mails during migration when there is no collision", () => {
    const conn = legacyDb(path.join(tmp, "normalize.db"));
    conn.prepare("INSERT INTO users (id, name, email, password, role) VALUES ('u1', 'A', '  Mixed.Case@Example.test ', 'x', 'viewer')").run();
    runMigrations(conn);
    assert.equal(conn.prepare("SELECT email FROM users").get().email, "mixed.case@example.test");
    conn.close();
  });

  it("warns about default credentials and passes a clean database", async () => {
    const conn = legacyDb(path.join(tmp, "defaults.db"));
    conn.prepare("INSERT INTO users (id, name, email, password, role) VALUES ('u1', 'A', 'admin@finance.com', ?, 'admin')").run(bcrypt.hashSync("admin123", 4));
    const report = await runPreflight(conn);
    assert.equal(report.ok, true);
    assert.equal(report.warnings[0].check, "default_credentials");
    assert.deepEqual(report.migrations.pending, migrations.slice(1).map((m) => m.id));
    conn.close();

    const r = cli("scripts/db-preflight.js", ["--db", path.join(tmp, "defaults.db"), "--json"]);
    assert.equal(r.status, 0);
    assert.equal(JSON.parse(r.stdout).warnings.length, 1);
  });

  it("fails cleanly for a missing database file", () => {
    const r = cli("scripts/db-preflight.js", ["--db", path.join(tmp, "missing.db")]);
    assert.equal(r.status, 1);
  });
});
