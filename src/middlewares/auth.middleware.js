const { verifyToken }        = require("../utils/jwt");
const { findActiveSession }  = require("../services/session.service");
const { error }              = require("../utils/response");

// Exactly "Bearer <header>.<payload>.<signature>" — nothing more, nothing less.
const BEARER_PATTERN = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/;
const MAX_HEADER_LENGTH = 4096;

/**
 * Authenticates a request:
 *  1. strictly parses the Authorization header,
 *  2. verifies the JWT (signature, algorithm, issuer, audience, lifetime, claims),
 *  3. requires a matching, unrevoked, unexpired server-side session,
 *  4. loads the current user from the database — roles and status come from the
 *     database, never from the token, so changes take effect immediately.
 * The password hash is never attached to the request.
 */
function authenticate(req, res, next) {
  const header = req.headers.authorization;
  if (!header) {
    return error(res, "Authentication required. Provide a Bearer token.", 401);
  }

  const match = header.length <= MAX_HEADER_LENGTH ? BEARER_PATTERN.exec(header) : null;
  if (!match) {
    return error(res, "Invalid authorization header.", 401);
  }

  let decoded;
  try {
    decoded = verifyToken(match[1]);
  } catch (err) {
    if (err.name === "TokenExpiredError") {
      return error(res, "Token has expired. Please log in again.", 401);
    }
    return error(res, "Invalid token.", 401);
  }

  const session = findActiveSession(decoded.jti, decoded.id);
  if (!session) {
    return error(res, "Session is no longer valid. Please log in again.", 401);
  }

  if (session.user.status !== "active") {
    return error(res, "Account is inactive. Contact an administrator.", 403);
  }

  req.user = session.user;
  req.sessionId = session.sessionId;
  if (req.context) req.context.userId = session.user.id;
  next();
}

module.exports = { authenticate };
