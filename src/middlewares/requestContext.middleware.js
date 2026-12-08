const { randomUUID } = require("node:crypto");
const { runWithContext } = require("../utils/requestContext");

// Accept a caller-supplied correlation ID only if it is short and log-safe.
const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{8,64}$/;

/**
 * Assigns every request a correlation ID (reusing a safe incoming X-Request-Id),
 * echoes it in the response and makes it available to loggers and the audit log.
 */
function requestContext(req, res, next) {
  const incoming = req.get("x-request-id");
  const requestId = incoming && SAFE_REQUEST_ID.test(incoming) ? incoming : randomUUID();

  req.id = requestId;
  res.setHeader("X-Request-Id", requestId);

  const context = { requestId, userId: null };
  req.context = context;
  runWithContext(context, next);
}

module.exports = { requestContext };
