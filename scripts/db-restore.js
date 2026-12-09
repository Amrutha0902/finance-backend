#!/usr/bin/env node
/**
 * Restore a verified backup:  npm run db:restore -- --from backups/finledger-<ts>.db --confirm
 *
 * STOP THE API FIRST. The current database is moved aside (never deleted) to
 * <DB_PATH>.pre-restore-<timestamp>. Without --confirm only verification runs.
 */
require("dotenv").config({ quiet: true });
const { parseArgs } = require("node:util");

function main() {
  const { values } = parseArgs({
    options: { from: { type: "string" }, db: { type: "string" }, confirm: { type: "boolean", default: false } },
  });
  if (!values.from) throw new Error("Provide --from <backup file>.");
  const dbPath = values.db || process.env.DB_PATH || "./finance.db";
  const { verifyBackup, restoreBackup } = require("../src/db/backup");

  if (!values.confirm) {
    const v = verifyBackup(values.from);
    process.stdout.write(`db:restore: backup verified (${v.migrations.length} migrations, counts ${JSON.stringify(v.counts)}).\n`);
    process.stdout.write("db:restore: dry run only. Stop the API and re-run with --confirm to restore.\n");
    return;
  }
  const result = restoreBackup({ backupFile: values.from, dbPath });
  process.stdout.write(`db:restore: restored ${values.from} to ${dbPath}.\n`);
  if (result.preserved) process.stdout.write(`db:restore: previous database preserved at ${result.preserved}\n`);
}

try {
  main();
} catch (err) {
  process.stderr.write(`db:restore: ${err.message}\n`);
  process.exit(1);
}
