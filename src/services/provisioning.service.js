/**
 * Operator-controlled administrator provisioning (used by `npm run admin:provision`).
 *
 * Safety properties:
 * - Idempotent: provisioning an e-mail that already belongs to an active
 *   administrator changes nothing (the password is not touched).
 * - No privilege escalation: an existing non-admin or inactive account is never
 *   promoted; role changes must go through the audited API.
 * - No silent replacement: if an active administrator already exists, a new
 *   one is created only with `allowAdditional`.
 * - Rotation (`mode: "rotate"`) updates an existing administrator's password and
 *   revokes all of their sessions — the recovery path for a lost admin password
 *   and for installations that still use the old published default.
 * - Every check and write happens inside one IMMEDIATE transaction.
 */
const { randomUUID } = require("node:crypto");
const { getDb } = require("../config/database");
const { emailSchema } = require("../validators/user.validator");
const { hashPassword, passwordPolicyIssues } = require("../utils/password");
const sessions = require("./session.service");
const { recordAudit } = require("./audit.service");

class ProvisioningError extends Error {
  constructor(message, exitCode = 2) {
    super(message);
    this.name = "ProvisioningError";
    this.exitCode = exitCode;
  }
}

function validateInput({ email, name, password }) {
  const parsedEmail = emailSchema.safeParse(email);
  if (!parsedEmail.success) throw new ProvisioningError("A valid administrator e-mail address is required.", 1);

  const cleanName = typeof name === "string" ? name.trim() : "";
  if (cleanName.length < 2 || cleanName.length > 100 || /[\u0000-\u001f\u007f]/.test(cleanName)) {
    throw new ProvisioningError("Administrator name must be 2-100 printable characters.", 1);
  }

  const issues = passwordPolicyIssues(password, { email: parsedEmail.data, name: cleanName });
  if (issues.length) throw new ProvisioningError(`Password rejected: ${issues.join(" ")}`, 1);

  return { email: parsedEmail.data, name: cleanName };
}

async function provisionAdmin({ email, name = "Administrator", password, mode = "create", allowAdditional = false }) {
  if (!["create", "rotate"].includes(mode)) throw new ProvisioningError(`Unknown mode: ${mode}`, 1);
  const input = validateInput({ email, name, password });
  const hashed = await hashPassword(password);
  const db = getDb();

  return db.transaction(() => {
    const existing = db.prepare("SELECT id, role, status FROM users WHERE email = ?").get(input.email);

    if (mode === "rotate") {
      if (!existing || existing.role !== "admin") {
        throw new ProvisioningError("No administrator account exists with this e-mail; nothing was rotated.");
      }
      db.prepare(`
        UPDATE users SET password = ?, password_changed_at = datetime('now'), updated_at = datetime('now') WHERE id = ?
      `).run(hashed, existing.id);
      const revoked = sessions.revokeUserSessions(existing.id, "password_rotated_by_operator");
      recordAudit({ action: "admin.password_rotated", entityType: "user", entityId: existing.id, actorId: null, details: { via: "cli", revokedSessions: revoked } });
      return { action: "rotated", userId: existing.id, status: existing.status, revokedSessions: revoked };
    }

    if (existing) {
      if (existing.role === "admin" && existing.status === "active") {
        return { action: "unchanged", userId: existing.id };
      }
      throw new ProvisioningError(
        "An account with this e-mail exists but is not an active administrator. Refusing to change its " +
          "privileges; an administrator must change roles through the audited API."
      );
    }

    const activeAdmins = db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND status = 'active'").get().n;
    if (activeAdmins > 0 && !allowAdditional) {
      throw new ProvisioningError(
        "An active administrator already exists. Use the API to invite further administrators, or pass " +
          "--allow-additional-admin if you really intend to create another one from the command line."
      );
    }

    const id = randomUUID();
    db.prepare(`
      INSERT INTO users (id, name, email, password, role, status, password_changed_at)
      VALUES (?, ?, ?, ?, 'admin', 'active', datetime('now'))
    `).run(id, input.name, input.email, hashed);
    recordAudit({ action: "admin.provisioned", entityType: "user", entityId: id, actorId: null, details: { via: "cli" } });
    return { action: "created", userId: id };
  }).immediate();
}

module.exports = { provisionAdmin, ProvisioningError };
