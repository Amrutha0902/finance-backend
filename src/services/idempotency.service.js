/**
 * Idempotency keys for state-changing POST requests.
 *
 * Lookup and storage run inside the same IMMEDIATE transaction as the write
 * they protect, so concurrent retries with one key produce exactly one record.
 * A key reused with a different request body is rejected rather than replayed.
 */
const { createHash } = require("node:crypto");
const { getDb } = require("../config/database");
const { unprocessable } = require("../utils/errors");

const TTL_SECONDS = 24 * 60 * 60;
const KEY_PATTERN = /^[A-Za-z0-9_.:-]{8,128}$/;
const now = () => Math.floor(Date.now() / 1000);

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function requestHash(method, path, body) {
  return createHash("sha256").update(`${method} ${path}\n${canonicalJson(body)}`).digest("hex");
}

function isValidKey(key) {
  return typeof key === "string" && KEY_PATTERN.test(key);
}

/** Must be called inside a transaction. Returns a stored response or null. */
function findReplay(db, { userId, key, hash }) {
  const row = db.prepare("SELECT * FROM idempotency_keys WHERE user_id = ? AND key = ?").get(userId, key);
  if (!row) return null;
  if (row.expires_at <= now()) {
    db.prepare("DELETE FROM idempotency_keys WHERE user_id = ? AND key = ?").run(userId, key);
    return null;
  }
  if (row.request_hash !== hash) {
    throw unprocessable("Idempotency-Key was already used for a different request.");
  }
  return { statusCode: row.status_code, body: JSON.parse(row.response_body) };
}

/** Must be called inside the same transaction as the write. */
function storeResponse(db, { userId, key, hash, method, path, statusCode, body }) {
  const created = now();
  db.prepare(`
    INSERT INTO idempotency_keys (user_id, key, method, path, request_hash, status_code, response_body, created_at, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(userId, key, method, path, hash, statusCode, JSON.stringify(body), created, created + TTL_SECONDS);
}

function purgeIdempotencyKeys() {
  return getDb().prepare("DELETE FROM idempotency_keys WHERE expires_at <= ?").run(now()).changes;
}

module.exports = { requestHash, isValidKey, findReplay, storeResponse, purgeIdempotencyKeys, canonicalJson };
