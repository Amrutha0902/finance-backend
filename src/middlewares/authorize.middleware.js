const { PERMISSIONS } = require("../config/constants");
const { error }        = require("../utils/response");

/**
 * Middleware factory: restricts a route to users holding a named permission.
 * `req.user.role` is the role currently stored in the database (loaded by
 * `authenticate`), never a claim taken from the token.
 * Usage: can('CREATE_RECORD')
 */
function can(permission) {
  const allowedRoles = PERMISSIONS[permission];
  if (!allowedRoles) {
    // Fail at startup rather than at request time for a misspelt permission.
    throw new Error(`Unknown permission: ${permission}`);
  }

  return (req, res, next) => {
    if (!req.user) {
      return error(res, "Authentication required.", 401);
    }
    if (!allowedRoles.includes(req.user.role)) {
      return error(res, "You do not have permission to perform this action.", 403);
    }
    next();
  };
}

module.exports = { can };
