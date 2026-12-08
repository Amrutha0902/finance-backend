/**
 * Authentication and security schema:
 * - normalises stored e-mail addresses (refusing to run if normalisation would
 *   merge two distinct accounts),
 * - server-side sessions (only the JWT ID is stored, never the token),
 * - one-time account tokens for invitations and password resets (SHA-256 hashes only),
 * - an append-only audit log protected by triggers.
 */
module.exports = {
  id: "002_auth_security",
  up(db) {
    const collisions = db
      .prepare(`
        SELECT lower(trim(email)) AS normalized, COUNT(*) AS n
        FROM users
        GROUP BY lower(trim(email))
        HAVING COUNT(*) > 1
      `)
      .all();
    if (collisions.length) {
      throw new Error(
        `E-mail normalisation would merge ${collisions.length} group(s) of accounts ` +
          "(addresses differing only by case or surrounding spaces). Resolve them manually " +
          "before upgrading; run `npm run db:preflight` for details."
      );
    }

    db.exec(`
      UPDATE users SET email = lower(trim(email)) WHERE email <> lower(trim(email));

      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_normalized ON users(lower(email));
      CREATE INDEX IF NOT EXISTS idx_users_role_status ON users(role, status);
      CREATE INDEX IF NOT EXISTS idx_records_created_by ON financial_records(created_by);

      ALTER TABLE users ADD COLUMN password_changed_at TEXT;

      CREATE TABLE sessions (
        id              TEXT PRIMARY KEY,
        user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at      INTEGER NOT NULL,
        expires_at      INTEGER NOT NULL,
        revoked_at      INTEGER,
        revoked_reason  TEXT,
        CHECK (expires_at > created_at)
      );
      CREATE INDEX idx_sessions_user    ON sessions(user_id);
      CREATE INDEX idx_sessions_expires ON sessions(expires_at);

      CREATE TABLE account_tokens (
        id          TEXT PRIMARY KEY,
        purpose     TEXT NOT NULL CHECK (purpose IN ('invitation', 'password_reset')),
        token_hash  TEXT NOT NULL UNIQUE,
        email       TEXT,
        role        TEXT CHECK (role IS NULL OR role IN ('admin', 'analyst', 'viewer')),
        user_id     TEXT REFERENCES users(id) ON DELETE CASCADE,
        created_by  TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at  INTEGER NOT NULL,
        expires_at  INTEGER NOT NULL,
        used_at     INTEGER,
        revoked_at  INTEGER,
        CHECK (
          (purpose = 'invitation'     AND email IS NOT NULL AND role IS NOT NULL) OR
          (purpose = 'password_reset' AND user_id IS NOT NULL)
        )
      );
      CREATE INDEX idx_account_tokens_email ON account_tokens(email);
      CREATE INDEX idx_account_tokens_user  ON account_tokens(user_id);

      CREATE TABLE audit_log (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        occurred_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        actor_id     TEXT,
        action       TEXT NOT NULL,
        entity_type  TEXT NOT NULL,
        entity_id    TEXT,
        request_id   TEXT,
        details      TEXT
      );
      CREATE INDEX idx_audit_entity ON audit_log(entity_type, entity_id);
      CREATE INDEX idx_audit_actor  ON audit_log(actor_id);

      CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log
      BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;

      CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log
      BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
    `);
  },
};
