require("dotenv").config({ quiet: true });

const { getConfig }                  = require("./config/env");
const { initializeSchema, resetDb }  = require("./config/database");
const logger                         = require("./utils/logger");

const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;

/**
 * Refuses to serve production traffic while any account still accepts a
 * password that earlier versions of this project published.
 */
async function checkDefaultCredentials(config) {
  const { findAccountsWithDefaultCredentials } = require("./services/startupChecks.service");
  const accounts = await findAccountsWithDefaultCredentials();
  if (!accounts.length) return;

  const detail = accounts.map((a) => `${a.email} (${a.role})`).join(", ");
  const remedy =
    "Rotate with `npm run admin:provision -- --email <email> --rotate-password` (administrators) " +
    "or deactivate/reset the accounts through the API, then restart.";
  if (config.isProduction) {
    throw new Error(`Accounts accept published default passwords: ${detail}. ${remedy}`);
  }
  logger.warn("accounts accept published default passwords", { accounts: detail, remedy });
}

/**
 * The ledger is single-currency: refuse to start if stored records use a
 * currency other than LEDGER_CURRENCY (totals would silently mix currencies).
 */
function checkLedgerCurrency(config) {
  const { getDb } = require("./config/database");
  const others = getDb()
    .prepare("SELECT DISTINCT currency FROM financial_records WHERE currency <> ?")
    .all(config.currency)
    .map((r) => r.currency);
  if (others.length) {
    throw new Error(
      `Stored records use ${others.join(", ")} but LEDGER_CURRENCY is ${config.currency}. ` +
        "Changing the ledger currency is not supported; restore the original LEDGER_CURRENCY."
    );
  }
}

function runCleanup() {
  try {
    const { purgeSessions } = require("./services/session.service");
    const { purgeAccountTokens } = require("./services/accountToken.service");
    const { purgeIdempotencyKeys } = require("./services/idempotency.service");
    const sessions = purgeSessions();
    const tokens = purgeAccountTokens();
    const idempotencyKeys = purgeIdempotencyKeys();
    if (sessions || tokens || idempotencyKeys) logger.info("expired entries purged", { sessions, tokens, idempotencyKeys });
  } catch (err) {
    logger.error("cleanup job failed", { err });
  }
}

async function start() {
  const config = getConfig();
  logger.setLevel(config.logLevel);

  const applied = initializeSchema();
  if (applied.length) logger.info("database migrations applied", { migrations: applied });

  checkLedgerCurrency(config);
  await checkDefaultCredentials(config);
  runCleanup();
  const cleanupTimer = setInterval(runCleanup, CLEANUP_INTERVAL_MS);
  cleanupTimer.unref();

  const app = require("./app");
  const server = app.listen(config.port, () => {
    logger.info("FinLedger API listening", { port: config.port, environment: config.nodeEnv });
  });

  let shuttingDown = false;
  function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info("shutdown requested", { signal });
    clearInterval(cleanupTimer);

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

start().catch((err) => {
  logger.error("startup failed", { err: { name: err.name, message: err.message } });
  resetDb();
  process.exit(1);
});
