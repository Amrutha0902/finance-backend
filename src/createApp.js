const express   = require("express");
const swaggerUi = require("swagger-ui-express");

const { getConfig }       = require("./config/env");
const swaggerSpec         = require("./config/swagger");
const { getDb }           = require("./config/database");
const { migrationStatus } = require("./db/migrator");
const logger              = require("./utils/logger");
const routes              = require("./routes");
const { requestContext }  = require("./middlewares/requestContext.middleware");
const { requestLogger }   = require("./middlewares/requestLogger.middleware");
const { apiSecurityHeaders, docsSecurityHeaders } = require("./middlewares/securityHeaders.middleware");
const { notFound, globalErrorHandler } = require("./middlewares/error.middleware");
const { apiLimiter, createRateLimiters } = require("./middlewares/rateLimiter.middleware");

/**
 * Builds a fully configured Express application.
 * A factory (rather than a module singleton) lets tests build isolated apps.
 */
function createApp({ config = getConfig() } = {}) {
  logger.setLevel(config.logLevel);

  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", config.trustProxy);
  app.locals.rateLimiters = createRateLimiters(config.rateLimit);

  app.use(requestContext);
  app.use(requestLogger);

  // ── API documentation (own, Swagger-compatible CSP) ───────────────────────
  if (config.apiDocsEnabled) {
    app.use(
      "/api-docs",
      docsSecurityHeaders,
      swaggerUi.serve,
      swaggerUi.setup(swaggerSpec, {
        customSiteTitle: "FinLedger API",
        swaggerOptions: {
          persistAuthorization: false, // never keep access tokens in browser storage
          displayRequestDuration: true,
          defaultModelsExpandDepth: 1,
          docExpansion: "list",
        },
      })
    );
    app.get("/api-docs.json", apiSecurityHeaders, (req, res) => res.json(swaggerSpec));
  }

  // ── Everything else is a JSON API with the strictest headers ──────────────
  app.use(apiSecurityHeaders);
  app.use(express.json({ limit: config.jsonBodyLimit, strict: true }));
  app.use(express.urlencoded({ extended: false, limit: config.jsonBodyLimit, parameterLimit: 50 }));

  // ── Liveness: the process is up ────────────────────────────────────────────
  app.get("/health", (req, res) => {
    res.json({
      success:   true,
      message:   "FinLedger API is running.",
      status:    "ok",
      timestamp: new Date().toISOString(),
    });
  });

  // ── Readiness: the database is reachable and the schema is current ────────
  app.get("/ready", (req, res) => {
    try {
      const db = getDb();
      db.prepare("SELECT 1").get();
      const { pending, unknown } = migrationStatus(db);
      const ready = pending.length === 0 && unknown.length === 0;
      res.status(ready ? 200 : 503).json({
        success: ready,
        status:  ready ? "ready" : "not_ready",
        checks:  { database: "ok", migrations: ready ? "current" : "pending" },
      });
    } catch (err) {
      logger.error("readiness check failed", { err });
      res.status(503).json({ success: false, status: "not_ready", checks: { database: "unavailable" } });
    }
  });

  app.use("/api", apiLimiter);
  app.use("/api", routes);

  app.use(notFound);
  app.use(globalErrorHandler);

  return app;
}

module.exports = { createApp };
