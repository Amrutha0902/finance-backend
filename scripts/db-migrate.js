#!/usr/bin/env node
/**
 * Apply pending migrations without starting the API:  npm run db:migrate [-- --status]
 * The API also migrates at startup; this command lets operators migrate
 * deliberately (after `db:preflight` and `db:backup`) and inspect status.
 */
require("dotenv").config({ quiet: true });
const { parseArgs } = require("node:util");

function main() {
  const { values } = parseArgs({ options: { status: { type: "boolean", default: false } } });
  const { getDb, resetDb } = require("../src/config/database");
  const { runMigrations, migrationStatus } = require("../src/db/migrator");
  try {
    const db = getDb();
    if (values.status) {
      const s = migrationStatus(db);
      process.stdout.write(`applied: ${s.applied.join(", ") || "none"}\npending: ${s.pending.join(", ") || "none"}\n`);
      if (s.unknown.length) process.stdout.write(`UNKNOWN (newer than this code): ${s.unknown.join(", ")}\n`);
      return;
    }
    const ran = runMigrations(db);
    process.stdout.write(ran.length ? `db:migrate: applied ${ran.join(", ")}\n` : "db:migrate: schema already current\n");
  } finally {
    resetDb();
  }
}

try {
  main();
} catch (err) {
  process.stderr.write(`db:migrate: ${err.message}\n`);
  process.exit(1);
}
