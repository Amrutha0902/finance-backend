const { randomUUID } = require("node:crypto");
const { getDb } = require("../config/database");
const { signToken, tokenLifetimeSeconds } = require("../utils/jwt");

const now = () => Math.floor(Date.now() / 1000);

/**
 * Creates a server-side session and returns a signed access token whose `jti`
 * is the session ID. Only the session ID is stored — never the token itself.
 */
function createSession(user) {
  const id = randomUUID();
  const createdAt = now();
  const expiresAt = createdAt + tokenLifetimeSeconds();

  getDb()
    .prepare("INSERT INTO sessions (id, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)")
    .run(id, user.id, createdAt, expiresAt);

  const token = signToken({ id: user.id, role: user.role }, { sessionId: id });
  return { token, sessionId: id, expiresAt: new Date(expiresAt * 1000).toISOString() };
}

/**
 * Loads the session together with the current user record (without the password
 * hash). Returns null when the session does not exist, belongs to another user,
 * is revoked or has expired.
 */
function findActiveSession(sessionId, userId) {
  const row = getDb()
    .prepare(`
      SELECT s.id AS session_id, s.expires_at, s.revoked_at,
             u.id, u.name, u.email, u.role, u.status, u.created_at, u.updated_at
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.id = ? AND s.user_id = ?
    `)
    .get(sessionId, userId);

  if (!row || row.revoked_at !== null || row.expires_at <= now()) return null;
  const { session_id, expires_at, revoked_at, ...user } = row;
  return { sessionId: session_id, user };
}

function revokeSession(sessionId, reason = "logout") {
  return getDb()
    .prepare("UPDATE sessions SET revoked_at = ?, revoked_reason = ? WHERE id = ? AND revoked_at IS NULL")
    .run(now(), reason, sessionId).changes;
}

/** Revokes every active session of a user (optionally keeping one). */
function revokeUserSessions(userId, reason, { exceptSessionId = null } = {}) {
  return getDb()
    .prepare(`
      UPDATE sessions SET revoked_at = ?, revoked_reason = ?
      WHERE user_id = ? AND revoked_at IS NULL AND (? IS NULL OR id <> ?)
    `)
    .run(now(), reason, userId, exceptSessionId, exceptSessionId).changes;
}

/**
 * Deletes sessions that expired or were revoked more than `retentionSeconds` ago.
 * Revoked rows are kept for a while to support incident investigation.
 */
function purgeSessions(retentionSeconds = 7 * 24 * 60 * 60) {
  const cutoff = now() - retentionSeconds;
  return getDb()
    .prepare("DELETE FROM sessions WHERE expires_at < ? OR (revoked_at IS NOT NULL AND revoked_at < ?)")
    .run(cutoff, cutoff).changes;
}

module.exports = { createSession, findActiveSession, revokeSession, revokeUserSessions, purgeSessions };
