/**
 * Detects accounts that still use the credentials formerly published in this
 * project's README and seed script. Earlier versions created
 * admin@finance.com / admin123 automatically on every start, so existing
 * installations may still accept them.
 */
const { getDb } = require("../config/database");
const { verifyPassword } = require("../utils/password");

const LEGACY_DEFAULT_CREDENTIALS = [
  ["admin@finance.com", "admin123"],
  ["analyst@finance.com", "analyst123"],
  ["viewer@finance.com", "viewer123"],
];

/** Returns the IDs and roles of active accounts that accept a published default password. */
async function findAccountsWithDefaultCredentials(db = getDb()) {
  const found = [];
  for (const [email, password] of LEGACY_DEFAULT_CREDENTIALS) {
    const user = db.prepare("SELECT id, role, status, password FROM users WHERE lower(email) = ?").get(email);
    if (user && user.status === "active" && (await verifyPassword(password, user.password))) {
      found.push({ id: user.id, email, role: user.role });
    }
  }
  return found;
}

module.exports = { findAccountsWithDefaultCredentials, LEGACY_DEFAULT_CREDENTIALS };
