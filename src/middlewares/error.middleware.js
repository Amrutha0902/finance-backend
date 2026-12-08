const { error } = require("../utils/response");
const logger = require("../utils/logger");

/**
 * 404 handler — catches requests to undefined routes.
 * The path is reported without its query string.
 */
function notFound(req, res) {
  const pathOnly = req.originalUrl.split("?")[0];
  return error(res, `Route ${req.method} ${pathOnly} not found.`, 404);
}

/**
 * Global error handler.
 * - Client errors (4xx) are answered with their safe message and logged without stack traces.
 * - Unexpected errors are logged with stack and request ID, and answered with a generic message.
 */
// eslint-disable-next-line no-unused-vars
function globalErrorHandler(err, req, res, next) {
  if (res.headersSent) {
    logger.error("error after response started", { err });
    return req.socket.destroy();
  }

  // body-parser errors (malformed JSON, oversize payloads, bad encodings)
  if (err.type === "entity.parse.failed") {
    logger.warn("malformed JSON body rejected");
    return error(res, "Malformed JSON request body.", 400);
  }
  if (err.type === "entity.too.large") {
    logger.warn("oversized request body rejected", { limit: err.limit });
    return error(res, "Request body is too large.", 413);
  }
  if (err.type && typeof err.status === "number" && err.status >= 400 && err.status < 500) {
    logger.warn("request body rejected", { type: err.type });
    return error(res, "Request body could not be processed.", err.status);
  }

  if (err.code === "SQLITE_CONSTRAINT_UNIQUE" || err.code === "SQLITE_CONSTRAINT_PRIMARYKEY") {
    logger.warn("unique constraint conflict");
    return error(res, "A record with this value already exists.", 409);
  }
  if (err.code === "SQLITE_CONSTRAINT_FOREIGNKEY") {
    logger.warn("foreign key constraint conflict");
    return error(res, "The operation conflicts with related records.", 409);
  }
  if (err.code === "SQLITE_BUSY") {
    logger.warn("database busy");
    res.setHeader("Retry-After", "1");
    return error(res, "The service is busy. Please retry.", 503);
  }

  const statusCode = Number.isInteger(err.statusCode) ? err.statusCode : 500;
  if (statusCode >= 500 || !err.expose) {
    logger.error("unhandled error", { err });
    return error(res, "Internal server error.", 500);
  }

  logger.info("request rejected", { status: statusCode, reason: err.message });
  return error(res, err.message, statusCode, err.details || null);
}

module.exports = { notFound, globalErrorHandler };
