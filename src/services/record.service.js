const { randomUUID } = require("node:crypto");
const { getDb }      = require("../config/database");
const { getConfig }  = require("../config/env");
const { getContext } = require("../utils/requestContext");
const { parsePagination, buildPaginationMeta } = require("../utils/pagination");
const { minorToMajorNumber } = require("../utils/money");
const idempotency = require("./idempotency.service");
const { notFound, conflict } = require("../utils/errors");

const SELECT_RECORD = `
  SELECT r.*, u.name AS created_by_name
  FROM financial_records r
  LEFT JOIN users u ON r.created_by = u.id
`;

function escapeLike(value) {
  return value.replace(/[\\%_]/g, (c) => "\\" + c);
}

/** API representation: exact minor units plus a major-unit number for compatibility. */
function presentRecord(row) {
  return {
    id: row.id,
    amount: minorToMajorNumber(row.amount_minor),
    amount_minor: row.amount_minor,
    currency: row.currency,
    type: row.type,
    category: row.category,
    date: row.date,
    notes: row.notes,
    version: row.version,
    created_by: row.created_by,
    created_by_name: row.created_by_name ?? null,
    updated_by: row.updated_by,
    created_at: row.created_at,
    updated_at: row.updated_at,
    deleted_at: row.deleted_at,
  };
}

/** Snapshot stored in history: the business fields only. */
function snapshot(row) {
  return {
    amount_minor: row.amount_minor, currency: row.currency, type: row.type, category: row.category,
    date: row.date, notes: row.notes, deleted_at: row.deleted_at,
  };
}

function appendHistory(db, { recordId, version, action, userId, before, after }) {
  db.prepare(`
    INSERT INTO financial_record_history (record_id, version, action, changed_by, request_id, before, after)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(recordId, version, action, userId, getContext().requestId || null,
    before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null);
}

function buildFilters(query) {
  const where = ["r.deleted_at IS NULL"];
  const params = [];
  if (query.type) {
    where.push("r.type = ?");
    params.push(query.type);
  }
  if (query.category) {
    where.push("r.category LIKE ? ESCAPE '\\'");
    params.push(`%${escapeLike(query.category)}%`);
  }
  if (query.startDate) {
    where.push("r.date >= ?");
    params.push(query.startDate);
  }
  if (query.endDate) {
    where.push("r.date <= ?");
    params.push(query.endDate);
  }
  if (query.search) {
    where.push("(r.category LIKE ? ESCAPE '\\' OR r.notes LIKE ? ESCAPE '\\')");
    const term = `%${escapeLike(query.search)}%`;
    params.push(term, term);
  }
  return { where: "WHERE " + where.join(" AND "), params };
}

/**
 * Lists active records with filters, search and pagination. Ordering is
 * deterministic: the record ID breaks ties so pages never overlap or skip.
 */
function listRecords(query = {}) {
  const db = getDb();
  const { page, limit, offset } = parsePagination(query);
  const { where, params } = buildFilters(query);

  const SORTABLE = { date: "r.date", amount: "r.amount_minor", created_at: "r.created_at" };
  const sortBy = SORTABLE[query.sortBy] || "r.date";
  const sortOrder = query.sortOrder === "asc" ? "ASC" : "DESC";

  const total = db.prepare(`SELECT COUNT(*) AS count FROM financial_records r ${where}`).get(...params).count;
  const rows = db
    .prepare(`${SELECT_RECORD} ${where} ORDER BY ${sortBy} ${sortOrder}, r.id ${sortOrder} LIMIT ? OFFSET ?`)
    .all(...params, limit, offset);

  return { data: rows.map(presentRecord), pagination: buildPaginationMeta(page, limit, total) };
}

/** Iterates every active record matching the filters (for exports), in date order. */
function* iterateRecords(query = {}) {
  const { where, params } = buildFilters(query);
  yield* getDb().prepare(`${SELECT_RECORD} ${where} ORDER BY r.date ASC, r.id ASC`).iterate(...params);
}

function loadActive(db, id) {
  return db.prepare(`${SELECT_RECORD} WHERE r.id = ? AND r.deleted_at IS NULL`).get(id);
}

function getRecordById(id) {
  const row = loadActive(getDb(), id);
  if (!row) throw notFound("Financial record not found.");
  return presentRecord(row);
}

/**
 * Creates a record and its first history entry atomically. With an
 * idempotency key, a retry of the same request returns the original response.
 */
function createRecord(data, userId, { idempotencyKey, requestHash } = {}) {
  const db = getDb();
  return db.transaction(() => {
    if (idempotencyKey) {
      const replay = idempotency.findReplay(db, { userId, key: idempotencyKey, hash: requestHash });
      if (replay) return { ...replay, replayed: true };
    }

    const id = randomUUID();
    db.prepare(`
      INSERT INTO financial_records (id, amount_minor, currency, type, category, date, notes, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, data.amount, getConfig().currency, data.type, data.category, data.date, data.notes ?? null, userId);

    const row = loadActive(db, id);
    appendHistory(db, { recordId: id, version: 1, action: "create", userId, after: snapshot(row) });
    const body = presentRecord(row);

    if (idempotencyKey) {
      idempotency.storeResponse(db, {
        userId, key: idempotencyKey, hash: requestHash, method: "POST", path: "/api/records", statusCode: 201, body,
      });
    }
    return { statusCode: 201, body, replayed: false };
  }).immediate();
}

/**
 * Updates a record. If `version` is supplied the update only applies when it
 * matches the stored version (409 otherwise), preventing lost updates.
 */
function updateRecord(id, updates, userId) {
  const db = getDb();
  return db.transaction(() => {
    const current = loadActive(db, id);
    if (!current) throw notFound("Financial record not found.");
    if (updates.version !== undefined && updates.version !== current.version) {
      throw conflict(`Record was modified by someone else (current version ${current.version}). Reload and retry.`);
    }

    const next = {
      amount_minor: updates.amount ?? current.amount_minor,
      type: updates.type ?? current.type,
      category: updates.category ?? current.category,
      date: updates.date ?? current.date,
      notes: updates.notes !== undefined ? updates.notes : current.notes,
    };
    const changed = Object.keys(next).some((k) => next[k] !== current[k]);
    if (!changed) return presentRecord(current);

    const version = current.version + 1;
    db.prepare(`
      UPDATE financial_records
      SET amount_minor = ?, type = ?, category = ?, date = ?, notes = ?, version = ?, updated_by = ?, updated_at = datetime('now')
      WHERE id = ? AND version = ? AND deleted_at IS NULL
    `).run(next.amount_minor, next.type, next.category, next.date, next.notes, version, userId, id, current.version);

    const row = loadActive(db, id);
    appendHistory(db, { recordId: id, version, action: "update", userId, before: snapshot(current), after: snapshot(row) });
    return presentRecord(row);
  }).immediate();
}

/**
 * Soft-deletes a record: it disappears from listings and totals, but the row
 * and its full history remain for audit. Deleted records cannot be modified.
 */
function deleteRecord(id, userId) {
  const db = getDb();
  db.transaction(() => {
    const current = loadActive(db, id);
    if (!current) throw notFound("Financial record not found.");
    const version = current.version + 1;
    db.prepare(`
      UPDATE financial_records
      SET deleted_at = datetime('now'), deleted_by = ?, version = ?, updated_at = datetime('now')
      WHERE id = ? AND deleted_at IS NULL
    `).run(userId, version, id);
    const row = db.prepare("SELECT * FROM financial_records WHERE id = ?").get(id);
    appendHistory(db, { recordId: id, version, action: "delete", userId, before: snapshot(current), after: snapshot(row) });
  }).immediate();
}

/** Full, ordered change history of a record (including deleted records). */
function getRecordHistory(id) {
  const db = getDb();
  if (!db.prepare("SELECT 1 FROM financial_records WHERE id = ?").get(id)) {
    throw notFound("Financial record not found.");
  }
  return db.prepare(`
    SELECT h.version, h.action, h.changed_by, u.name AS changed_by_name, h.changed_at, h.request_id, h.before, h.after
    FROM financial_record_history h
    LEFT JOIN users u ON u.id = h.changed_by
    WHERE h.record_id = ?
    ORDER BY h.version ASC
  `).all(id).map((h) => ({ ...h, before: h.before ? JSON.parse(h.before) : null, after: h.after ? JSON.parse(h.after) : null }));
}

module.exports = {
  listRecords, iterateRecords, getRecordById, createRecord, updateRecord, deleteRecord, getRecordHistory, presentRecord,
};
