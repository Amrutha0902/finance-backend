const { randomUUID } = require("node:crypto");
const { getDb } = require("../config/database");
const { parsePagination, buildPaginationMeta } = require("../utils/pagination");
const { normalizeEmail } = require("../utils/email");
const { hashPassword } = require("../utils/password");
const { assertPasswordPolicy } = require("./auth.service");
const sessions = require("./session.service");
const { recordAudit } = require("./audit.service");
const { badRequest, notFound, conflict } = require("../utils/errors");

const USER_COLUMNS = "id, name, email, role, status, created_at, updated_at";

function escapeLike(value) {
  return value.replace(/[\\%_]/g, (c) => "\\" + c);
}

/**
 * Lists users with optional search, filters and deterministic pagination.
 */
function listUsers(query = {}) {
  const db = getDb();
  const { page, limit, offset } = parsePagination(query);

  const whereClauses = [];
  const params = [];

  if (query.search) {
    whereClauses.push("(name LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\')");
    const term = `%${escapeLike(query.search)}%`;
    params.push(term, term);
  }
  if (query.role) {
    whereClauses.push("role = ?");
    params.push(query.role);
  }
  if (query.status) {
    whereClauses.push("status = ?");
    params.push(query.status);
  }

  const where = whereClauses.length ? "WHERE " + whereClauses.join(" AND ") : "";
  const total = db.prepare(`SELECT COUNT(*) AS count FROM users ${where}`).get(...params).count;
  const users = db
    .prepare(`SELECT ${USER_COLUMNS} FROM users ${where} ORDER BY created_at DESC, id ASC LIMIT ? OFFSET ?`)
    .all(...params, limit, offset);

  return { data: users, pagination: buildPaginationMeta(page, limit, total) };
}

function getUserById(id) {
  const user = getDb().prepare(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`).get(id);
  if (!user) throw notFound("User not found.");
  return user;
}

/**
 * Creates a user (admin only). The password must satisfy the password policy.
 */
async function createUser({ name, email, password, role }) {
  const normalized = normalizeEmail(email);
  assertPasswordPolicy(password, { email: normalized, name });
  const db = getDb();

  if (db.prepare("SELECT 1 FROM users WHERE email = ?").get(normalized)) {
    throw conflict("Email is already registered.");
  }

  const id = randomUUID();
  const hashed = await hashPassword(password);
  db.transaction(() => {
    db.prepare(`
      INSERT INTO users (id, name, email, password, role, status, password_changed_at)
      VALUES (?, ?, ?, ?, ?, 'active', datetime('now'))
    `).run(id, name, normalized, hashed, role);
    recordAudit({ action: "user.create", entityType: "user", entityId: id, details: { role, email: normalized } });
  }).immediate();

  return getUserById(id);
}

/** Number of active administrators other than `excludeId`. */
function otherActiveAdmins(db, excludeId) {
  return db
    .prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND status = 'active' AND id <> ?")
    .get(excludeId).n;
}

/**
 * Updates a user's name, role or status inside an IMMEDIATE transaction so that
 * the "at least one active administrator" check and the write are atomic, even
 * across processes sharing the database file.
 *
 * - Removing the last active administrator (demotion or deactivation) is refused.
 * - Deactivation and role changes revoke all of the user's sessions; revoked
 *   sessions never become valid again, even if the account is reactivated.
 */
function updateUser(id, updates) {
  const db = getDb();

  db.transaction(() => {
    const user = db.prepare("SELECT id, name, role, status FROM users WHERE id = ?").get(id);
    if (!user) throw notFound("User not found.");

    const nextRole = updates.role ?? user.role;
    const nextStatus = updates.status ?? user.status;
    const losesAdmin = user.role === "admin" && user.status === "active" &&
      (nextRole !== "admin" || nextStatus !== "active");

    if (losesAdmin && otherActiveAdmins(db, id) === 0) {
      throw conflict("This change would leave no active administrator.");
    }

    const fields = [];
    const params = [];
    for (const key of ["name", "role", "status"]) {
      if (updates[key] !== undefined) {
        fields.push(`${key} = ?`);
        params.push(updates[key]);
      }
    }
    fields.push("updated_at = datetime('now')");
    db.prepare(`UPDATE users SET ${fields.join(", ")} WHERE id = ?`).run(...params, id);

    let revoked = 0;
    if (nextStatus !== user.status && nextStatus === "inactive") {
      revoked = sessions.revokeUserSessions(id, "account_deactivated");
    } else if (nextRole !== user.role) {
      revoked = sessions.revokeUserSessions(id, "role_changed");
    }

    const changes = {};
    for (const key of ["name", "role", "status"]) {
      if (updates[key] !== undefined && updates[key] !== user[key]) {
        changes[key] = { from: user[key], to: updates[key] };
      }
    }
    recordAudit({ action: "user.update", entityType: "user", entityId: id, details: { changes, revokedSessions: revoked } });
  }).immediate();

  return getUserById(id);
}

/**
 * Permanently deletes a user who has no financial history.
 * Users who created or modified financial records are kept for attribution and
 * must be deactivated instead. The last active administrator cannot be deleted.
 */
function deleteUser(id, requestingUserId) {
  const db = getDb();

  if (id === requestingUserId) {
    throw badRequest("You cannot delete your own account.");
  }

  db.transaction(() => {
    const user = db.prepare("SELECT id, email, role, status FROM users WHERE id = ?").get(id);
    if (!user) throw notFound("User not found.");

    if (user.role === "admin" && user.status === "active" && otherActiveAdmins(db, id) === 0) {
      throw conflict("The last active administrator cannot be deleted.");
    }

    if (hasFinancialHistory(db, id)) {
      throw conflict(
        "This user is referenced by financial records and cannot be deleted. Deactivate the account instead."
      );
    }

    db.prepare("DELETE FROM users WHERE id = ?").run(id);
    recordAudit({ action: "user.delete", entityType: "user", entityId: id, details: { email: user.email, role: user.role } });
  }).immediate();
}

function hasFinancialHistory(db, userId) {
  const columns = db.prepare("PRAGMA table_info(financial_records)").all().map((c) => c.name);
  const refs = ["created_by", "updated_by", "deleted_by"].filter((c) => columns.includes(c));
  const clause = refs.map((c) => `${c} = ?`).join(" OR ");
  return Boolean(db.prepare(`SELECT 1 FROM financial_records WHERE ${clause} LIMIT 1`).get(...refs.map(() => userId)));
}

/** Administrator action: sign a user out everywhere. */
function revokeAllSessions(id) {
  getUserById(id);
  const revoked = sessions.revokeUserSessions(id, "revoked_by_admin");
  recordAudit({ action: "user.sessions_revoked", entityType: "user", entityId: id, details: { revokedSessions: revoked } });
  return { revokedSessions: revoked };
}

module.exports = { listUsers, getUserById, createUser, updateUser, deleteUser, revokeAllSessions };
