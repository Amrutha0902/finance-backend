const helmet = require("helmet");

/**
 * API responses are JSON only, so they get the strictest possible policy.
 */
const apiSecurityHeaders = helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: ["'none'"],
      frameAncestors: ["'none'"],
      baseUri: ["'none'"],
      formAction: ["'none'"],
    },
  },
  crossOriginResourcePolicy: { policy: "same-origin" },
  referrerPolicy: { policy: "no-referrer" },
});

/**
 * Swagger UI is served from local swagger-ui-dist assets, so no third-party
 * script origin is needed. Scripts are restricted to 'self' (no inline scripts);
 * inline styles remain allowed because Swagger UI sets style attributes at runtime.
 */
const docsSecurityHeaders = helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:"],
      fontSrc: ["'self'", "data:"],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      frameAncestors: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
    },
  },
  referrerPolicy: { policy: "no-referrer" },
});

/**
 * Financial data must not be stored by browsers or shared caches.
 */
function noStore(req, res, next) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Pragma", "no-cache");
  next();
}

module.exports = { apiSecurityHeaders, docsSecurityHeaders, noStore };
