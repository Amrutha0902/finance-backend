/**
 * One-time account tokens: invitations (account creation) and administrator-
 * issued password resets.
 *
 * - Tokens are 256-bit random values shown exactly once to the issuing admin,
 *   who delivers them out of band. Only their SHA-256 hash is stored.
 * - Tokens expire, are single use, and issuing a new one revokes older pending
 *   tokens for the same e-mail / user.
 * - Consumption re-checks the token inside an IMMEDIATE transaction, so two
 *   concurrent uses cannot both succeed.
 */
const { randomBytes, createHash, randomUUID } = require("node:crypto");
const { getDb } = require("../config/database");
const { normalizeEmail } = require("../utils/email");
const { hashPassword } = require("../utils/password");
const { assertPasswordPolicy, getSafeUser } = require("./auth.service");
const sessions = require("./session.service");
const { recordAudit } = require("./audit.service");
const { badRequest, notFound, conflict } = require("../utils/errors");

const INVITATION_TTL_SECONDS = 72 * 60 * 60;
const RESET_TTL_SECONDS = 60 * 60;

const now = () => Math.floor(Date.now() / 1000);
const iso = (seconds) => new Date(seconds * 1000).toISOString();
const hashToken = (token) => createHash("sha256").update(token, "utf8").digest("hex");

function newToken() {
  return randomBytes(32).toString("base64url");
}

function findPending(db, purpose, token) {
  const row = db.prepare("SELECT * FROM account_tokens WHERE token_hash = ? AND purpose = ?").get(hashToken(token), purpose);
  if (!row || row.used_at !== null || row.revoked_at !== null || row.expires_at <= now()) return null;
  return row;
}

function presentInvitation(row) {
  const status = row.used_at ? "accepted" : row.revoked_at ? "revoked" : row.expires_at <= now() ? "expired" : "pending";
  return {
    id: row.id, email: row.email, role: row.role, status,
    created_by: row.created_by, created_at: iso(row.created_at), expires_at: iso(row.expires_at),
  };
}

// ── Invitations ─────────────────────────────────────────────────────────────

function createInvitation({ email, role }, actorId) {
  const db = getDb();
  const normalized = normalizeEmail(email);
  const token = newToken();
  const id = randomUUID();
  const createdAt = now();

  db.transaction(() => {
    if (db.prepare("SELECT 1 FROM users WHERE email = ?").get(normalized)) {
      throw conflict("Email is already registered.");
    }
    db.prepare(`
      UPDATE account_tokens SET revoked_at = ?
      WHERE purpose = 'invitation' AND email = ? AND used_at IS NULL AND revoked_at IS NULL
    `).run(createdAt, normalized);
    db.prepare(`
      INSERT INTO account_tokens (id, purpose, token_hash, email, role, created_by, created_at, expires_at)
      VALUES (?, 'invitation', ?, ?, ?, ?, ?, ?)
    `).run(id, hashToken(token), normalized, role, actorId, createdAt, createdAt + INVITATION_TTL_SECONDS);
    recordAudit({ action: "invitation.create", entityType: "invitation", entityId: id, details: { email: normalized, role } });
  }).immediate();

  const row = db.prepare("SELECT * FROM account_tokens WHERE id = ?").get(id);
  return { invitation: presentInvitation(row), token };
}

function listInvitations({ status } = {}) {
  const rows = getDb()
    .prepare("SELECT * FROM account_tokens WHERE purpose = 'invitation' ORDER BY created_at DESC, id ASC")
    .all()
    .map(presentInvitation);
  return status ? rows.filter((r) => r.status === status) : rows;
}

function revokeInvitation(id) {
  const db = getDb();
  const changes = db.prepare(`
    UPDATE account_tokens SET revoked_at = ?
    WHERE id = ? AND purpose = 'invitation' AND used_at IS NULL AND revoked_at IS NULL
  `).run(now(), id).changes;
  if (!changes) throw notFound("Pending invitation not found.");
  recordAudit({ action: "invitation.revoke", entityType: "invitation", entityId: id });
}

/**
 * Creates the invited account (with the role chosen by the inviting admin)
 * and signs the new user in.
 */
async function acceptInvitation({ invitationToken, name, password }) {
  const db = getDb();
  const invalid = () => badRequest("Invitation is invalid or has expired.");

  const pending = findPending(db, "invitation", invitationToken);
  if (!pending) throw invalid();
  assertPasswordPolicy(password, { email: pending.email, name });
  const hashed = await hashPassword(password);

  return db.transaction(() => {
    // Re-check inside the write lock: the token may have been used meanwhile.
    const row = findPending(db, "invitation", invitationToken);
    if (!row) throw invalid();
    if (db.prepare("SELECT 1 FROM users WHERE email = ?").get(row.email)) {
      throw conflict("Email is already registered.");
    }

    const userId = randomUUID();
    db.prepare(`
      INSERT INTO users (id, name, email, password, role, status, password_changed_at)
      VALUES (?, ?, ?, ?, ?, 'active', datetime('now'))
    `).run(userId, name, row.email, hashed, row.role);
    db.prepare("UPDATE account_tokens SET used_at = ? WHERE id = ?").run(now(), row.id);
    recordAudit({
      action: "invitation.accept", entityType: "user", entityId: userId, actorId: userId,
      details: { invitationId: row.id, role: row.role },
    });

    const user = getSafeUser(userId);
    const session = sessions.createSession(user);
    return { token: session.token, expiresAt: session.expiresAt, user };
  }).immediate();
}

// ── Administrator-assisted password reset ───────────────────────────────────

function createPasswordReset(userId, actorId) {
  const db = getDb();
  const token = newToken();
  const id = randomUUID();
  const createdAt = now();

  db.transaction(() => {
    if (!db.prepare("SELECT 1 FROM users WHERE id = ?").get(userId)) throw notFound("User not found.");
    db.prepare(`
      UPDATE account_tokens SET revoked_at = ?
      WHERE purpose = 'password_reset' AND user_id = ? AND used_at IS NULL AND revoked_at IS NULL
    `).run(createdAt, userId);
    db.prepare(`
      INSERT INTO account_tokens (id, purpose, token_hash, user_id, created_by, created_at, expires_at)
      VALUES (?, 'password_reset', ?, ?, ?, ?, ?)
    `).run(id, hashToken(token), userId, actorId, createdAt, createdAt + RESET_TTL_SECONDS);
    recordAudit({ action: "password_reset.issue", entityType: "user", entityId: userId });
  }).immediate();

  return { token, expires_at: iso(createdAt + RESET_TTL_SECONDS) };
}

/**
 * Sets a new password from a reset token and revokes every session of the user.
 * The user must sign in again afterwards.
 */
async function completePasswordReset({ token, newPassword }) {
  const db = getDb();
  const invalid = () => badRequest("Reset token is invalid or has expired.");

  const pending = findPending(db, "password_reset", token);
  if (!pending) throw invalid();
  const user = db.prepare("SELECT id, email, name FROM users WHERE id = ?").get(pending.user_id);
  assertPasswordPolicy(newPassword, { email: user.email, name: user.name });
  const hashed = await hashPassword(newPassword);

  db.transaction(() => {
    const row = findPending(db, "password_reset", token);
    if (!row) throw invalid();
    db.prepare(`
      UPDATE users SET password = ?, password_changed_at = datetime('now'), updated_at = datetime('now') WHERE id = ?
    `).run(hashed, row.user_id);
    db.prepare("UPDATE account_tokens SET used_at = ? WHERE id = ?").run(now(), row.id);
    const revoked = sessions.revokeUserSessions(row.user_id, "password_reset");
    recordAudit({
      action: "password_reset.complete", entityType: "user", entityId: row.user_id, actorId: row.user_id,
      details: { revokedSessions: revoked },
    });
  }).immediate();
}

/** Removes tokens that expired, were used or were revoked more than `retentionSeconds` ago. */
function purgeAccountTokens(retentionSeconds = 30 * 24 * 60 * 60) {
  const cutoff = now() - retentionSeconds;
  return getDb().prepare(`
    DELETE FROM account_tokens
    WHERE expires_at < ? OR (used_at IS NOT NULL AND used_at < ?) OR (revoked_at IS NOT NULL AND revoked_at < ?)
  `).run(cutoff, cutoff, cutoff).changes;
}

module.exports = {
  createInvitation, listInvitations, revokeInvitation, acceptInvitation,
  createPasswordReset, completePasswordReset, purgeAccountTokens, hashToken,
};
