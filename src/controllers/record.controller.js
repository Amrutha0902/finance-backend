const recordService = require("../services/record.service");
const idempotency = require("../services/idempotency.service");
const { success, paginated, error } = require("../utils/response");

function listRecords(req, res, next) {
  try {
    const { data, pagination } = recordService.listRecords(req.query);
    return paginated(res, data, pagination, "Records retrieved.");
  } catch (err) {
    next(err);
  }
}

function getRecordById(req, res, next) {
  try {
    return success(res, recordService.getRecordById(req.params.id), "Record retrieved.");
  } catch (err) {
    next(err);
  }
}

function getRecordHistory(req, res, next) {
  try {
    return success(res, recordService.getRecordHistory(req.params.id), "Record history retrieved.");
  } catch (err) {
    next(err);
  }
}

/**
 * Optional `Idempotency-Key` header (8-128 of A-Z a-z 0-9 _ . : -): retries with
 * the same key and body return the original 201 response without a duplicate.
 */
function createRecord(req, res, next) {
  try {
    const key = req.get("Idempotency-Key");
    if (key !== undefined && !idempotency.isValidKey(key)) {
      return error(res, "Idempotency-Key must be 8-128 characters of A-Z, a-z, 0-9, '_', '.', ':' or '-'.", 422);
    }
    const result = recordService.createRecord(req.body, req.user.id, {
      idempotencyKey: key,
      requestHash: key ? idempotency.requestHash("POST", "/api/records", req.body) : undefined,
    });
    if (result.replayed) res.setHeader("Idempotent-Replayed", "true");
    return success(res, result.body, "Record created successfully.", result.statusCode);
  } catch (err) {
    next(err);
  }
}

function updateRecord(req, res, next) {
  try {
    return success(res, recordService.updateRecord(req.params.id, req.body, req.user.id), "Record updated successfully.");
  } catch (err) {
    next(err);
  }
}

function deleteRecord(req, res, next) {
  try {
    recordService.deleteRecord(req.params.id, req.user.id);
    return success(res, null, "Record deleted successfully.");
  } catch (err) {
    next(err);
  }
}

module.exports = { listRecords, getRecordById, getRecordHistory, createRecord, updateRecord, deleteRecord };
