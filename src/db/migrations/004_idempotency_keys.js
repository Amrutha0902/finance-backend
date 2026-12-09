/**
 * Idempotency keys: a retried POST with the same Idempotency-Key (per user)
 * replays the stored response instead of creating a duplicate record.
 */
module.exports = {
  id: "004_idempotency_keys",
  up(db) {
    db.exec(`
      CREATE TABLE idempotency_keys (
        user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        key            TEXT NOT NULL,
        method         TEXT NOT NULL,
        path           TEXT NOT NULL,
        request_hash   TEXT NOT NULL,
        status_code    INTEGER NOT NULL,
        response_body  TEXT NOT NULL,
        created_at     INTEGER NOT NULL,
        expires_at     INTEGER NOT NULL,
        PRIMARY KEY (user_id, key)
      );
      CREATE INDEX idx_idempotency_expires ON idempotency_keys(expires_at);
    `);
  },
};
