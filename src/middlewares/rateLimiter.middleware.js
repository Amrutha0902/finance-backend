const rateLimit = require("express-rate-limit");
const { error } = require("../utils/response");
const { normalizeEmail } = require("../utils/email");
const logger = require("../utils/logger");

/**
 * Rate limiting.
 *
 * Limiter instances are created ONCE per application (in createApp) and kept
 * in app.locals, so hit counts accumulate across requests. (Previously a new
 * limiter — with a new, empty store — was created for every request, which
 * meant no request was ever limited.)
 *
 * Client identity is req.ip, which only honours X-Forwarded-For for proxies
 * listed in TRUST_PROXY; with the default (no trusted proxy) a client cannot
 * pick its own bucket by sending a forged header.
 *
 * Stores are in-process memory: correct for the single-instance deployment
 * that SQLite implies. Running several instances would need a shared store
 * (e.g. Redis) — see SECURITY.md.
 */
function jsonHandler(message, name) {
  return (req, res, next, options) => {
    logger.warn("rate limit exceeded", { limiter: name, path: req.path });
    return error(res, message, options.statusCode);
  };
}

function createRateLimiters(rateLimitConfig) {
  const { windowMs, apiMax, authMax, accountFailureMax } = rateLimitConfig;
  const common = {
    windowMs,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    // X-Forwarded-For is deliberately ignored unless a proxy is trusted; this
    // validation would only log noise about forged headers we already ignore.
    validate: { xForwardedForHeader: false },
  };

  const api = rateLimit({
    ...common,
    limit: apiMax,
    handler: jsonHandler("Too many requests. Please try again later.", "api"),
  });

  // Per client IP, across login, registration, password reset and change.
  const auth = rateLimit({
    ...common,
    limit: authMax,
    handler: jsonHandler("Too many authentication attempts. Please try again later.", "auth"),
  });

  // Per target account: only failed attempts count, so a legitimate user who
  // signs in successfully is unaffected. Slows distributed password guessing
  // against one account that per-IP limits cannot catch.
  const account = rateLimit({
    ...common,
    limit: accountFailureMax,
    skipSuccessfulRequests: true,
    keyGenerator: (req) => {
      const email = req.body && typeof req.body.email === "string" ? normalizeEmail(req.body.email) : "";
      return email ? `account:${email}` : `ip:${req.ip}`;
    },
    handler: jsonHandler("Too many failed sign-in attempts for this account. Please try again later.", "account"),
  });

  return { api, auth, account };
}

/** Delegates to the limiter instance owned by the current application. */
const use = (name) => (req, res, next) => req.app.locals.rateLimiters[name](req, res, next);

module.exports = {
  createRateLimiters,
  apiLimiter: use("api"),
  authLimiter: use("auth"),
  accountLimiter: use("account"),
};
