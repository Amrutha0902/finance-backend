/**
 * Canonical e-mail form used for storage, lookup and uniqueness:
 * surrounding whitespace removed and lower-cased.
 */
function normalizeEmail(email) {
  return typeof email === "string" ? email.trim().toLowerCase() : email;
}

module.exports = { normalizeEmail };
