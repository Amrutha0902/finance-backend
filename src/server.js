require("dotenv").config({ quiet: true });

const { getConfig }                  = require("./config/env");
const { initializeSchema, resetDb }  = require("./config/database");
const logger                         = require("./utils/logger");

function start() {
  const config = getConfig();
  logger.setLevel(config.logLevel);

  const applied = initializeSchema();
  if (applied.length) logger.info("database migrations applied", { migrations: applied });

  const app = require("./app");
  const server = app.listen(config.port, () => {
    logger.info("FinLedger API listening", { port: config.port, environment: config.nodeEnv });
  });

  let shuttingDown = false;
  function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info("shutdown requested", { signal });

    const forceExit = setTimeout(() => {
      logger.error("graceful shutdown timed out; forcing exit");
      process.exit(1);
    }, config.shutdownTimeoutMs);
    forceExit.unref();

    server.close((err) => {
      resetDb();
      if (err) {
        logger.error("error while closing HTTP server", { err });
        process.exitCode = 1;
      }
      logger.info("shutdown complete");
    });
    server.closeIdleConnections();
  }

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
  return server;
}

try {
  start();
} catch (err) {
  logger.error("startup failed", { err: { name: err.name, message: err.message } });
  process.exit(1);
}
