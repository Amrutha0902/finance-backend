/**
 * Password hashing and policy.
 *
 * bcrypt only uses the first 72 bytes of its input. New passwords are limited
 * to 72 UTF-8 bytes so nothing is ever silently truncated. Hashing is
 * asynchronous (bcryptjs yields to the event loop between rounds) so a slow
 * hash does not block other requests.
 */
const bcrypt = require("bcryptjs");
const { getConfig } = require("../config/env");

const MIN_LENGTH = 12;
const MAX_BYTES = 72;
const LOGIN_MAX_LENGTH = 256; // legacy accounts may hold passwords longer than 72 bytes

// Frequently breached passwords of policy-compliant length and the project's
// former published demo passwords. Compared case-insensitively.
const COMMON_PASSWORDS = new Set([
  "password1234", "password12345", "password123456", "passwordpassword",
  "123456789012", "1234567890123", "12345678901234", "qwertyuiop12", "qwertyuiop123",
  "qwerty123456", "iloveyou1234", "administrator", "administrator1", "changeme1234",
  "welcome12345", "letmein12345", "football1234", "baseball1234", "trustno11234",
  "abc123456789", "aaaaaaaaaaaa", "111111111111", "000000000000", "admin1234567",
  "admin123admin", "finance12345", "finledger123", "superadmin123", "p@ssw0rd1234",
  "admin123", "analyst123", "viewer123",
]);

/**
 * Returns a list of human-readable policy violations (empty when compliant).
 */
function passwordPolicyIssues(password, { email, name } = {}) {
  const issues = [];
  if (typeof password !== "string") return ["Password must be a string."];

  if ([...password].length < MIN_LENGTH) {
    issues.push(`Password must be at least ${MIN_LENGTH} characters.`);
  }
  if (Buffer.byteLength(password, "utf8") > MAX_BYTES) {
    issues.push(`Password must be at most ${MAX_BYTES} bytes (bcrypt limit); use fewer or simpler characters.`);
  }
  if (/[\u0000-\u001f\u007f]/.test(password)) {
    issues.push("Password must not contain control characters.");
  }
  if (new Set(password).size < 5) {
    issues.push("Password must contain at least 5 different characters.");
  }
  if (COMMON_PASSWORDS.has(password.toLowerCase())) {
    issues.push("Password is too common.");
  }
  const lower = password.toLowerCase();
  const localPart = typeof email === "string" ? email.split("@")[0].toLowerCase() : "";
  if (localPart.length >= 4 && lower.includes(localPart)) {
    issues.push("Password must not contain your e-mail address.");
  }
  if (typeof name === "string" && name.trim().length >= 4 && lower.includes(name.trim().toLowerCase())) {
    issues.push("Password must not contain your name.");
  }
  return issues;
}

function hashPassword(password) {
  return bcrypt.hash(password, getConfig().bcryptCost);
}

async function verifyPassword(password, hash) {
  if (typeof password !== "string" || typeof hash !== "string") return false;
  try {
    return await bcrypt.compare(password, hash);
  } catch {
    return false;
  }
}

/** True when a stored hash uses a lower work factor than currently configured. */
function needsRehash(hash) {
  try {
    return bcrypt.getRounds(hash) < getConfig().bcryptCost;
  } catch {
    return false;
  }
}

let dummyHashPromise;
/**
 * Performs a comparison against a throwaway hash so that a login for an unknown
 * e-mail costs the same time as one for a known e-mail (limits enumeration).
 */
async function burnPasswordCheck(password) {
  if (!dummyHashPromise) dummyHashPromise = bcrypt.hash("finledger-timing-equaliser", getConfig().bcryptCost);
  await verifyPassword(typeof password === "string" ? password : "", await dummyHashPromise);
  return false;
}

module.exports = {
  MIN_LENGTH,
  MAX_BYTES,
  LOGIN_MAX_LENGTH,
  passwordPolicyIssues,
  hashPassword,
  verifyPassword,
  needsRehash,
  burnPasswordCheck,
};
