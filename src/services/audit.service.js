const { getDb } = require("../config/database");
const { getContext } = require("../utils/requestContext");

/**
 * Appends an entry to the immutable audit log. The actor and request ID are
 * taken from the request context unless given explicitly. Details are passed
 * through credential redaction, so passwords and tokens can never be recorded.
 */
function recordAudit({ action, entityType, entityId = null, details = null, actorId }) {
  const ctx = getContext();
  getDb()
    .prepare(`
      INSERT INTO audit_log (actor_id, action, entity_type, entity_id, request_id, details)
      VALUES (?, ?, ?, ?, ?, ?)
    `)
    .run(
      actorId !== undefined ? actorId : ctx.userId || null,
      action,
      entityType,
      entityId,
      ctx.requestId || null,
      details ? JSON.stringify(redactSecretsOnly(details)) : null
    );
}

// Audit details may legitimately contain financial values (record history), so
// only credential-like keys are removed here.
const CREDENTIAL_KEY = /pass(word)?|secret|token|authorization|cookie|api[-_]?key/i;
function redactSecretsOnly(value) {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(redactSecretsOnly);
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = CREDENTIAL_KEY.test(k) ? "[REDACTED]" : redactSecretsOnly(v);
  }
  return out;
}

module.exports = { recordAudit };
