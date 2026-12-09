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

/**
 * Queries the audit log (administrators). Filters are exact matches except the
 * time range; ordering is newest first with the sequence ID as tie-breaker.
 */
function listAudit(query = {}) {
  const { parsePagination, buildPaginationMeta } = require("../utils/pagination");
  const { page, limit, offset } = parsePagination(query);
  const where = [];
  const params = [];
  for (const [field, column] of [["action", "action"], ["entityType", "entity_type"], ["entityId", "entity_id"], ["actorId", "actor_id"], ["requestId", "request_id"]]) {
    if (query[field]) {
      where.push(`${column} = ?`);
      params.push(query[field]);
    }
  }
  if (query.from) {
    where.push("occurred_at >= ?");
    params.push(`${query.from}T00:00:00.000Z`);
  }
  if (query.to) {
    where.push("occurred_at <= ?");
    params.push(`${query.to}T23:59:59.999Z`);
  }
  const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const db = getDb();
  const total = db.prepare(`SELECT COUNT(*) AS n FROM audit_log ${clause}`).get(...params).n;
  const rows = db
    .prepare(`SELECT * FROM audit_log ${clause} ORDER BY occurred_at DESC, id DESC LIMIT ? OFFSET ?`)
    .all(...params, limit, offset)
    .map((r) => ({ ...r, details: r.details ? JSON.parse(r.details) : null }));
  return { data: rows, pagination: buildPaginationMeta(page, limit, total) };
}

module.exports.listAudit = listAudit;
