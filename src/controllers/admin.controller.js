const { listAudit } = require("../services/audit.service");
const metrics = require("../utils/metrics");
const { getDb } = require("../config/database");
const { success, paginated } = require("../utils/response");

function auditLog(req, res, next) {
  try {
    const { data, pagination } = listAudit(req.query);
    return paginated(res, data, pagination, "Audit log retrieved.");
  } catch (err) {
    next(err);
  }
}

function getMetrics(req, res, next) {
  try {
    const db = getDb();
    const pageCount = db.pragma("page_count", { simple: true });
    const pageSize = db.pragma("page_size", { simple: true });
    const data = {
      ...metrics.snapshot(),
      database: {
        sizeBytes: pageCount * pageSize,
        activeSessions: db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE revoked_at IS NULL AND expires_at > unixepoch()").get().n,
        activeRecords: db.prepare("SELECT COUNT(*) AS n FROM financial_records WHERE deleted_at IS NULL").get().n,
      },
    };
    return success(res, data, "Metrics retrieved.");
  } catch (err) {
    next(err);
  }
}

module.exports = { auditLog, getMetrics };
