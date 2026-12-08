#!/usr/bin/env node
/**
 * Read-only upgrade preflight:  npm run db:preflight [-- --db <path>]
 * Exit codes: 0 no blocking problems, 3 blocking problems found, 1 error.
 */
require("dotenv").config({ quiet: true });
const { parseArgs } = require("node:util");
const Database = require("better-sqlite3");

async function main() {
  const { values } = parseArgs({ options: { db: { type: "string" }, json: { type: "boolean", default: false } } });
  const dbPath = values.db || process.env.DB_PATH || "./finance.db";
  const db = new Database(dbPath, { readonly: true, fileMustExist: true });
  try {
    const { runPreflight } = require("../src/db/preflight");
    const report = await runPreflight(db);
    if (values.json) {
      process.stdout.write(JSON.stringify(report, null, 2) + "\n");
    } else {
      process.stdout.write(`Preflight for ${dbPath}\n`);
      process.stdout.write(`  migrations applied: ${report.migrations.applied.length}, pending: ${report.migrations.pending.join(", ") || "none"}\n`);
      for (const b of report.blocking) process.stdout.write(`  BLOCKING [${b.check}] ${b.message}\n`);
      for (const w of report.warnings) process.stdout.write(`  WARNING  [${w.check}] ${w.message}\n`);
      process.stdout.write(report.ok ? "  Result: OK to upgrade.\n" : "  Result: resolve blocking problems before upgrading.\n");
    }
    process.exitCode = report.ok ? 0 : 3;
  } finally {
    db.close();
  }
}

main().catch((err) => {
  process.stderr.write(`db:preflight: ${err.message}\n`);
  process.exit(1);
});
