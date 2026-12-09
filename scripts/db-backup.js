#!/usr/bin/env node
/**
 * Online, verified backup:  npm run db:backup [-- --dir ./backups --keep 14]
 * Safe while the API is running. Exit 0 on success, 1 on failure.
 */
require("dotenv").config({ quiet: true });
const { parseArgs } = require("node:util");
const Database = require("better-sqlite3");

async function main() {
  const { values } = parseArgs({ options: { dir: { type: "string" }, keep: { type: "string" }, db: { type: "string" } } });
  const dbPath = values.db || process.env.DB_PATH || "./finance.db";
  const dir = values.dir || process.env.BACKUP_DIR || "./backups";
  const keep = values.keep ? Number(values.keep) : undefined;
  if (keep !== undefined && (!Number.isInteger(keep) || keep < 1)) throw new Error("--keep must be a positive integer.");

  const { createBackup } = require("../src/db/backup");
  const db = new Database(dbPath, { fileMustExist: true });
  db.pragma("busy_timeout = 5000");
  try {
    const { file, manifest } = await createBackup(db, dir, { keep });
    process.stdout.write(`db:backup: wrote ${file} (${manifest.bytes} bytes, sha256 ${manifest.sha256.slice(0, 16)}…)\n`);
    process.stdout.write(`db:backup: verified — integrity ok, ${manifest.migrations.length} migrations, counts ${JSON.stringify(manifest.counts)}\n`);
  } finally {
    db.close();
  }
}

main().catch((err) => {
  process.stderr.write(`db:backup: ${err.message}\n`);
  process.exit(1);
});
