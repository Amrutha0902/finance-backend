const logger = require("../utils/logger");

/**
 * Logs one structured line per request. The query string and body are never
 * logged because they may contain search terms, credentials or financial data.
 */
function requestLogger(req, res, next) {
  const start = process.hrtime.bigint();
  res.on("finish", () => {
    const durationMs = Number(process.hrtime.bigint() - start) / 1e6;
    const status = res.statusCode;
    const level = status >= 500 ? "error" : status >= 400 ? "warn" : "info";
    logger[level]("request completed", {
      method: req.method,
      path: (req.originalUrl || req.url).split("?")[0],
      status,
      durationMs: Math.round(durationMs * 10) / 10,
      userId: req.user ? req.user.id : undefined,
      ip: req.ip,
    });
  });
  next();
}

module.exports = { requestLogger };
