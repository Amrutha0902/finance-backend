/**
 * Centralised, validated runtime configuration.
 *
 * Every setting is parsed once from the environment and validated. Invalid or
 * unsafe values throw at startup so the service fails closed instead of running
 * with a silently degraded security posture.
 */

const net = require("node:net");

const NODE_ENVS = ["development", "test", "production"];
const LOG_LEVELS = ["silent", "error", "warn", "info", "debug"];
const PROXY_KEYWORDS = ["loopback", "linklocal", "uniquelocal"];
// ISO 4217 currencies whose minor unit is not 1/100 (amounts are stored in hundredths).
const NON_TWO_DECIMAL_CURRENCIES = new Set([
  "BIF", "CLP", "DJF", "GNF", "ISK", "JPY", "KMF", "KRW", "PYG", "RWF", "UGX", "UYI", "VND", "VUV", "XAF", "XOF", "XPF",
  "BHD", "IQD", "JOD", "KWD", "LYD", "OMR", "TND", "CLF", "UYW",
]);

class ConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = "ConfigError";
  }
}

function parseIntSetting(env, name, fallback, { min, max }) {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  if (!/^\d+$/.test(raw)) {
    throw new ConfigError(`${name} must be a whole number.`);
  }
  const value = Number(raw);
  if (value < min || value > max) {
    throw new ConfigError(`${name} must be between ${min} and ${max}.`);
  }
  return value;
}

function parseBoolean(env, name, fallback) {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  if (raw === "true") return true;
  if (raw === "false") return false;
  throw new ConfigError(`${name} must be "true" or "false".`);
}

function isValidCidrOrIp(value) {
  const [ip, prefix, ...rest] = value.split("/");
  if (rest.length) return false;
  const version = net.isIP(ip);
  if (!version) return false;
  if (prefix === undefined) return true;
  if (!/^\d{1,3}$/.test(prefix)) return false;
  return Number(prefix) <= (version === 4 ? 32 : 128);
}

/**
 * Parses TRUST_PROXY. `true` (trust every hop) is rejected because it lets any
 * client choose its own IP address through X-Forwarded-For.
 */
function parseTrustProxy(raw) {
  if (raw === undefined || raw === "" || raw === "false") return false;
  if (raw === "true") {
    throw new ConfigError(
      "TRUST_PROXY=true trusts spoofable X-Forwarded-For headers. " +
        "Use a hop count (e.g. 1) or an explicit list of proxy addresses."
    );
  }
  if (/^\d+$/.test(raw)) {
    const hops = Number(raw);
    if (hops < 1 || hops > 10) {
      throw new ConfigError("TRUST_PROXY hop count must be between 1 and 10.");
    }
    return hops;
  }
  const entries = raw.split(",").map((s) => s.trim()).filter(Boolean);
  if (!entries.length) throw new ConfigError("TRUST_PROXY is empty.");
  for (const entry of entries) {
    if (!PROXY_KEYWORDS.includes(entry) && !isValidCidrOrIp(entry)) {
      throw new ConfigError(`TRUST_PROXY entry "${entry}" is not a valid address, CIDR or keyword.`);
    }
  }
  return entries;
}

function parseBodyLimit(raw) {
  const value = raw === undefined || raw === "" ? "32kb" : raw;
  const match = /^(\d+)(b|kb)$/.exec(value);
  if (!match) throw new ConfigError('JSON_BODY_LIMIT must look like "32kb".');
  const bytes = Number(match[1]) * (match[2] === "kb" ? 1024 : 1);
  if (bytes < 1024 || bytes > 1024 * 1024) {
    throw new ConfigError("JSON_BODY_LIMIT must be between 1kb and 1024kb.");
  }
  return value;
}

function loadConfig(env = process.env) {
  const nodeEnv = env.NODE_ENV || "development";
  if (!NODE_ENVS.includes(nodeEnv)) {
    throw new ConfigError(`NODE_ENV must be one of: ${NODE_ENVS.join(", ")}.`);
  }
  const isProduction = nodeEnv === "production";

  const logLevel = env.LOG_LEVEL || (nodeEnv === "test" ? "silent" : "info");
  if (!LOG_LEVELS.includes(logLevel)) {
    throw new ConfigError(`LOG_LEVEL must be one of: ${LOG_LEVELS.join(", ")}.`);
  }

  if (isProduction && !env.DB_PATH) {
    throw new ConfigError("DB_PATH must be set explicitly in production.");
  }
  if (isProduction && env.DB_PATH === ":memory:") {
    throw new ConfigError("An in-memory database cannot be used in production.");
  }
  if (isProduction && env.TRUST_PROXY === undefined) {
    throw new ConfigError(
      'TRUST_PROXY must be set explicitly in production ("false", a hop count, or proxy addresses).'
    );
  }

  const bcryptCost = parseIntSetting(env, "BCRYPT_COST", 12, { min: 10, max: 15 });
  if (isProduction && bcryptCost < 12) {
    throw new ConfigError("BCRYPT_COST must be at least 12 in production.");
  }

  const currency = env.LEDGER_CURRENCY || "USD";
  if (!/^[A-Z]{3}$/.test(currency)) {
    throw new ConfigError("LEDGER_CURRENCY must be a three-letter ISO 4217 code.");
  }
  if (NON_TWO_DECIMAL_CURRENCIES.has(currency)) {
    throw new ConfigError(
      `LEDGER_CURRENCY ${currency} does not use two decimal places; this ledger stores amounts in hundredths.`
    );
  }

  return Object.freeze({
    nodeEnv,
    isProduction,
    isTest: nodeEnv === "test",
    port: parseIntSetting(env, "PORT", 3000, { min: 1, max: 65535 }),
    dbPath: env.DB_PATH || "./finance.db",
    logLevel,
    trustProxy: parseTrustProxy(env.TRUST_PROXY),
    jsonBodyLimit: parseBodyLimit(env.JSON_BODY_LIMIT),
    apiDocsEnabled: parseBoolean(env, "API_DOCS_ENABLED", true),
    bcryptCost,
    currency,
    rateLimit: Object.freeze({
      windowMs: parseIntSetting(env, "RATE_LIMIT_WINDOW_MS", 15 * 60 * 1000, { min: 1000, max: 24 * 60 * 60 * 1000 }),
      apiMax: parseIntSetting(env, "RATE_LIMIT_API_MAX", 300, { min: 1, max: 1_000_000 }),
      authMax: parseIntSetting(env, "RATE_LIMIT_AUTH_MAX", 20, { min: 1, max: 1_000_000 }),
      accountFailureMax: parseIntSetting(env, "RATE_LIMIT_ACCOUNT_FAILURES", 10, { min: 1, max: 1_000_000 }),
    }),
    shutdownTimeoutMs: parseIntSetting(env, "SHUTDOWN_TIMEOUT_MS", 10_000, { min: 1000, max: 120_000 }),
  });
}

let cached;
function getConfig() {
  if (!cached) cached = loadConfig(process.env);
  return cached;
}

/** Test hook: forget the cached configuration so a new environment is read. */
function resetConfig() {
  cached = undefined;
}

module.exports = { loadConfig, getConfig, resetConfig, ConfigError };
