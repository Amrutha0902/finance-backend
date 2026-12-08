/**
 * Minimal structured (JSON lines) logger with recursive redaction.
 *
 * Request bodies are never logged. Any field whose key looks like a credential,
 * token or financial value is replaced with "[REDACTED]" before output.
 */
const { getContext } = require("./requestContext");

const LEVELS = { silent: 0, error: 1, warn: 2, info: 3, debug: 4 };
const SENSITIVE_KEY = /pass(word)?|secret|token|authorization|cookie|api[-_]?key|amount|notes|balance|income|expense/i;
const MAX_DEPTH = 6;

let level = "info";
let sink = (line, lvl) => {
  (lvl === "error" || lvl === "warn" ? process.stderr : process.stdout).write(line + "\n");
};

function redact(value, depth = 0) {
  if (value === null || typeof value !== "object") return value;
  if (depth >= MAX_DEPTH) return "[TRUNCATED]";
  if (value instanceof Error) {
    return { name: value.name, message: value.message, code: value.code, stack: value.stack };
  }
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  const out = {};
  for (const [key, v] of Object.entries(value)) {
    out[key] = SENSITIVE_KEY.test(key) ? "[REDACTED]" : redact(v, depth + 1);
  }
  return out;
}

function write(lvl, message, fields = {}) {
  if (LEVELS[lvl] > LEVELS[level]) return;
  const ctx = getContext();
  const entry = {
    time: new Date().toISOString(),
    level: lvl,
    msg: message,
    ...(ctx.requestId ? { requestId: ctx.requestId } : {}),
    ...redact(fields),
  };
  sink(JSON.stringify(entry), lvl);
}

module.exports = {
  error: (msg, fields) => write("error", msg, fields),
  warn:  (msg, fields) => write("warn", msg, fields),
  info:  (msg, fields) => write("info", msg, fields),
  debug: (msg, fields) => write("debug", msg, fields),
  setLevel(newLevel) {
    if (!(newLevel in LEVELS)) throw new Error(`Unknown log level: ${newLevel}`);
    level = newLevel;
  },
  /** Test hook: capture log lines instead of writing to stdout/stderr. Returns the previous sink. */
  setSink(fn) {
    const previous = sink;
    sink = fn;
    return previous;
  },
  redact,
};
