/**
 * Read-only upgrade preflight. Inspects a database (normally a copy or the live
 * file opened read-only) and reports problems that would make a migration fail
 * or that need operator attention. Nothing is modified.
 */
const { migrationStatus } = require("./migrator");
const { findAccountsWithDefaultCredentials } = require("../services/startupChecks.service");
const { findLegacyRecordProblems } = require("./migrations/003_money_minor_units");

function tableExists(db, name) {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
}

async function runPreflight(db) {
  const blocking = [];
  const warnings = [];

  const integrity = db.pragma("quick_check", { simple: true });
  if (integrity !== "ok") blocking.push({ check: "integrity", message: `SQLite quick_check reported: ${integrity}` });

  let migrations = { applied: [], pending: [], unknown: [] };
  if (tableExists(db, "schema_migrations")) {
    migrations = migrationStatus(db);
  } else {
    migrations.pending = require("./migrations").map((m) => m.id);
  }
  if (migrations.unknown.length) {
    blocking.push({ check: "migrations", message: `Unknown (newer) migrations present: ${migrations.unknown.join(", ")}` });
  }

  if (tableExists(db, "users")) {
    const collisions = db.prepare(`
      SELECT lower(trim(email)) AS normalized, group_concat(id) AS ids, COUNT(*) AS n
      FROM users GROUP BY lower(trim(email)) HAVING COUNT(*) > 1
    `).all();
    for (const c of collisions) {
      blocking.push({ check: "email_normalization", message: `${c.n} accounts differ only by e-mail case/whitespace`, userIds: c.ids.split(",") });
    }

    const defaults = await findAccountsWithDefaultCredentials(db);
    for (const d of defaults) {
      warnings.push({ check: "default_credentials", message: `Active ${d.role} account ${d.email} accepts the formerly published default password`, userId: d.id });
    }
  }

  if (tableExists(db, "financial_records")) {
    for (const p of findLegacyRecordProblems(db)) {
      blocking.push({ check: "financial_records", message: `Record ${p.id}: ${p.field} ${p.reason}`, recordId: p.id, field: p.field, value: p.value });
    }
    const columns = db.prepare("PRAGMA table_info(financial_records)").all().map((c) => c.name);
    if (columns.includes("currency")) {
      const currencies = db.prepare("SELECT DISTINCT currency FROM financial_records").all().map((r) => r.currency);
      if (currencies.length > 1) {
        blocking.push({ check: "currency", message: `Records use several currencies (${currencies.join(", ")}); totals would mix them.` });
      }
    }
  }

  return { ok: blocking.length === 0, blocking, warnings, migrations };
}

module.exports = { runPreflight };
