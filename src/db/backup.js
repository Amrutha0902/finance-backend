/**
 * Online backup, verification and restore for the SQLite database.
 *
 * - Backups use `VACUUM INTO`, which writes a transactionally consistent,
 *   compacted snapshot inside a single read transaction while the application
 *   keeps running. (The incremental online-backup API restarts whenever another
 *   connection writes, so under continuous writes it may never finish.)
 * - Each backup is verified (integrity_check, foreign_key_check, schema
 *   version) and accompanied by a manifest with its SHA-256 checksum.
 * - Restore never deletes anything: the current database is checkpointed and
 *   moved aside before the verified backup is copied into place. It must run
 *   while the application is stopped.
 */
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const Database = require("better-sqlite3");
const { migrationStatus } = require("./migrator");

const COUNTED_TABLES = ["users", "financial_records", "financial_record_history", "audit_log", "sessions"];

class BackupError extends Error {}

function sha256File(file) {
  return createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function timestamp(date = new Date()) {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.(\d{3})Z$/, "$1Z"); // e.g. 20261209T052732713Z
}

function tableCounts(db) {
  const counts = {};
  for (const t of COUNTED_TABLES) {
    const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
    if (exists) counts[t] = db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
  }
  return counts;
}

/** Opens a database file read-only and checks that it is sound and current. */
function verifyDatabaseFile(file) {
  if (!fs.existsSync(file)) throw new BackupError(`File not found: ${file}`);
  const db = new Database(file, { readonly: true, fileMustExist: true });
  try {
    const integrity = db.pragma("integrity_check", { simple: true });
    if (integrity !== "ok") throw new BackupError(`integrity_check failed: ${integrity}`);
    const fkViolations = db.pragma("foreign_key_check");
    if (fkViolations.length) throw new BackupError(`${fkViolations.length} foreign key violation(s)`);
    const status = migrationStatus(db);
    if (status.unknown.length) throw new BackupError(`Backup has unknown migrations: ${status.unknown.join(", ")}`);
    return { migrations: status.applied, pending: status.pending, counts: tableCounts(db) };
  } finally {
    db.close();
  }
}

/**
 * Writes a verified backup of `db` into `directory` and returns its manifest.
 * Keeps at most `keep` backups (oldest removed) when `keep` is given.
 */
async function createBackup(db, directory, { keep } = {}) {
  fs.mkdirSync(directory, { recursive: true });
  const name = `finledger-${timestamp()}`;
  const file = path.join(directory, `${name}.db`);
  if (fs.existsSync(file)) throw new BackupError(`Backup already exists: ${file}`);

  db.prepare("VACUUM INTO ?").run(file);
  const verification = verifyDatabaseFile(file);
  const manifest = {
    file: path.basename(file),
    created_at: new Date().toISOString(),
    sha256: sha256File(file),
    bytes: fs.statSync(file).size,
    ...verification,
  };
  fs.writeFileSync(path.join(directory, `${name}.json`), JSON.stringify(manifest, null, 2) + "\n");

  if (keep) pruneBackups(directory, keep);
  return { file, manifest };
}

function listBackups(directory) {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory).filter((f) => /^finledger-\d{8}T\d{9}Z\.db$/.test(f)).sort();
}

function pruneBackups(directory, keep) {
  const all = listBackups(directory);
  for (const f of all.slice(0, Math.max(0, all.length - keep))) {
    fs.rmSync(path.join(directory, f));
    fs.rmSync(path.join(directory, f.replace(/\.db$/, ".json")), { force: true });
  }
}

/** Verifies a backup file against its manifest (when present) and its own integrity. */
function verifyBackup(file) {
  const manifestFile = file.replace(/\.db$/, ".json");
  if (fs.existsSync(manifestFile)) {
    const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
    if (manifest.sha256 !== sha256File(file)) {
      throw new BackupError("Checksum mismatch: the backup file differs from its manifest.");
    }
  }
  return verifyDatabaseFile(file);
}

/**
 * Restores `backupFile` to `dbPath`. The application must be stopped.
 * The current database (and any -wal/-shm files) is moved to
 * `<dbPath>.pre-restore-<timestamp>` rather than deleted.
 */
function restoreBackup({ backupFile, dbPath }) {
  const verification = verifyBackup(backupFile);
  let preserved = null;

  if (fs.existsSync(dbPath)) {
    // Fold any WAL content into the main file so the preserved copy is complete.
    const current = new Database(dbPath, { fileMustExist: true });
    try {
      current.pragma("wal_checkpoint(TRUNCATE)");
    } finally {
      current.close();
    }
    preserved = `${dbPath}.pre-restore-${timestamp()}`;
    fs.renameSync(dbPath, preserved);
    for (const suffix of ["-wal", "-shm"]) {
      if (fs.existsSync(dbPath + suffix)) fs.renameSync(dbPath + suffix, preserved + suffix);
    }
  }

  fs.copyFileSync(backupFile, dbPath, fs.constants.COPYFILE_EXCL);
  const restored = verifyDatabaseFile(dbPath);
  return { preserved, verification, restored };
}

module.exports = { createBackup, verifyBackup, verifyDatabaseFile, restoreBackup, listBackups, pruneBackups, BackupError };
