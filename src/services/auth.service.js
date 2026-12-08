const { randomUUID } = require("node:crypto");
const { getDb }      = require("../config/database");
const { normalizeEmail } = require("../utils/email");
const {
  hashPassword, verifyPassword, needsRehash, burnPasswordCheck, passwordPolicyIssues,
} = require("../utils/password");
const sessions = require("./session.service");
const { recordAudit } = require("./audit.service");
const { AppError, unauthorized, forbidden, notFound, unprocessable, conflict } = require("../utils/errors");

const USER_COLUMNS = "id, name, email, role, status, created_at, updated_at";
const INVALID_CREDENTIALS = "Invalid email or password.";

function getSafeUser(id) {
  return getDb().prepare(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`).get(id);
}

function assertPasswordPolicy(password, context) {
  const issues = passwordPolicyIssues(password, context);
  if (issues.length) {
    throw unprocessable("Validation failed.", {
      details: issues.map((message) => ({ field: "password", message })),
    });
  }
}

/**
 * Self-registration — creates a viewer account.
 * (Replaced by invitation-only registration in a later change.)
 */
async function register(name, email, password) {
  const normalized = normalizeEmail(email);
  assertPasswordPolicy(password, { email: normalized, name });
  const db = getDb();

  if (db.prepare("SELECT 1 FROM users WHERE email = ?").get(normalized)) {
    throw conflict("Email is already registered.");
  }

  const id = randomUUID();
  const hashed = await hashPassword(password);
  db.prepare(`
    INSERT INTO users (id, name, email, password, role, status, password_changed_at)
    VALUES (?, ?, ?, ?, 'viewer', 'active', datetime('now'))
  `).run(id, name, normalized, hashed);

  const user = getSafeUser(id);
  recordAudit({ action: "user.register", entityType: "user", entityId: id, actorId: id });
  const session = sessions.createSession(user);
  return { token: session.token, expiresAt: session.expiresAt, user };
}

/**
 * Authenticates by e-mail and password.
 * - Unknown e-mails still perform a bcrypt comparison (timing equalisation).
 * - The password is verified before account status is revealed.
 * - Hashes with an outdated work factor are transparently upgraded.
 */
async function login(email, password) {
  const db = getDb();
  const user = db.prepare("SELECT * FROM users WHERE email = ?").get(normalizeEmail(email));

  if (!user) {
    await burnPasswordCheck(password);
    throw unauthorized(INVALID_CREDENTIALS);
  }

  if (!(await verifyPassword(password, user.password))) {
    recordAudit({ action: "auth.login_failed", entityType: "user", entityId: user.id, actorId: null });
    throw unauthorized(INVALID_CREDENTIALS);
  }

  if (user.status !== "active") {
    throw forbidden("Account is inactive. Contact an administrator.");
  }

  if (needsRehash(user.password)) {
    const upgraded = await hashPassword(password);
    db.prepare("UPDATE users SET password = ? WHERE id = ? AND password = ?").run(upgraded, user.id, user.password);
  }

  const { password: _hash, ...safeUser } = user;
  const session = sessions.createSession(safeUser);
  recordAudit({ action: "auth.login", entityType: "session", entityId: session.sessionId, actorId: user.id });
  return { token: session.token, expiresAt: session.expiresAt, user: getSafeUser(user.id) };
}

function getProfile(userId) {
  const user = getSafeUser(userId);
  if (!user) throw notFound("User not found.");
  return user;
}

function logout(user, sessionId, { allSessions = false } = {}) {
  const revoked = allSessions
    ? sessions.revokeUserSessions(user.id, "logout_all")
    : sessions.revokeSession(sessionId, "logout");
  recordAudit({ action: allSessions ? "auth.logout_all" : "auth.logout", entityType: "session", entityId: allSessions ? user.id : sessionId });
  return { revokedSessions: revoked };
}

/**
 * Changes the caller's password after re-verifying the current one.
 * Every existing session (including the current one) is revoked and a new
 * session is issued, so a stolen token stops working immediately.
 */
async function changePassword(userId, currentPassword, newPassword) {
  const db = getDb();
  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(userId);
  if (!user) throw notFound("User not found.");

  if (!(await verifyPassword(currentPassword, user.password))) {
    throw new AppError("Current password is incorrect.", 400);
  }
  if (currentPassword === newPassword) {
    throw unprocessable("New password must differ from the current password.");
  }
  assertPasswordPolicy(newPassword, { email: user.email, name: user.name });

  const hashed = await hashPassword(newPassword);
  const result = db.transaction(() => {
    db.prepare(`
      UPDATE users SET password = ?, password_changed_at = datetime('now'), updated_at = datetime('now')
      WHERE id = ?
    `).run(hashed, userId);
    const revoked = sessions.revokeUserSessions(userId, "password_changed");
    recordAudit({ action: "auth.password_changed", entityType: "user", entityId: userId, details: { revokedSessions: revoked } });
    return sessions.createSession(getSafeUser(userId));
  }).immediate();

  return { token: result.token, expiresAt: result.expiresAt };
}

module.exports = { register, login, getProfile, logout, changePassword, assertPasswordPolicy, getSafeUser };
