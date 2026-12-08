const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");

require("./helpers");
const app = require("../src/app");
const logger = require("../src/utils/logger");
const { globalErrorHandler } = require("../src/middlewares/error.middleware");

function captureLogs(fn) {
  const lines = [];
  logger.setLevel("debug");
  const previous = logger.setSink((line) => lines.push(JSON.parse(line)));
  return Promise.resolve(fn()).finally(() => {
    logger.setSink(previous);
    logger.setLevel("silent");
  }).then(() => lines);
}

describe("HTTP security baseline", () => {
  it("assigns a request ID and echoes it in the response", async () => {
    const res = await request(app).get("/health");
    assert.match(res.headers["x-request-id"], /^[0-9a-f-]{36}$/);
  });

  it("reuses a safe incoming X-Request-Id", async () => {
    const res = await request(app).get("/health").set("X-Request-Id", "client-trace-12345");
    assert.equal(res.headers["x-request-id"], "client-trace-12345");
  });

  it("replaces an unsafe incoming X-Request-Id", async () => {
    const res = await request(app).get("/health").set("X-Request-Id", "bad id <script> with spaces");
    assert.notEqual(res.headers["x-request-id"], "bad id <script> with spaces");
    assert.match(res.headers["x-request-id"], /^[0-9a-f-]{36}$/);
  });

  it("does not disclose the framework", async () => {
    const res = await request(app).get("/health");
    assert.equal(res.headers["x-powered-by"], undefined);
  });

  it("applies a deny-all CSP to API responses", async () => {
    const res = await request(app).get("/health");
    const csp = res.headers["content-security-policy"];
    assert.match(csp, /default-src 'none'/);
    assert.match(csp, /frame-ancestors 'none'/);
  });

  it("serves Swagger UI without third-party or inline scripts", async () => {
    const res = await request(app).get("/api-docs/");
    assert.equal(res.statusCode, 200);
    const csp = res.headers["content-security-policy"];
    assert.match(csp, /script-src 'self'(;|$)/);
    assert.doesNotMatch(csp, /unpkg|unsafe-eval/);
    assert.doesNotMatch(csp.match(/script-src[^;]*/)[0], /unsafe-inline/);
  });

  it("serves the OpenAPI document as JSON", async () => {
    const res = await request(app).get("/api-docs.json");
    assert.equal(res.statusCode, 200);
    assert.match(res.body.openapi, /^3\./);
  });

  it("answers malformed JSON with 400 and no internal detail", async () => {
    const res = await request(app)
      .post("/api/auth/login")
      .set("Content-Type", "application/json")
      .send('{"email": "a@b.com", ');
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.message, "Malformed JSON request body.");
    assert.equal(JSON.stringify(res.body).includes("SyntaxError"), false);
    assert.ok(res.body.requestId);
  });

  it("rejects oversized bodies with 413", async () => {
    const res = await request(app)
      .post("/api/auth/login")
      .send({ email: "a@b.com", password: "x".repeat(64 * 1024) });
    assert.equal(res.statusCode, 413);
  });

  it("does not echo query strings in 404 responses", async () => {
    const res = await request(app).get("/nope?token=secret-value");
    assert.equal(res.statusCode, 404);
    assert.doesNotMatch(res.body.message, /secret-value/);
  });

  it("reports readiness when the schema is current", async () => {
    const { setupTestDb } = require("./helpers");
    setupTestDb();
    const res = await request(app).get("/ready");
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.status, "ready");
  });

  it("does not log request bodies or query strings", async () => {
    const lines = await captureLogs(() =>
      request(app).post("/api/auth/login?search=payroll").send({ email: "nobody@test.com", password: "TopSecret!123" })
    );
    const text = JSON.stringify(lines);
    assert.doesNotMatch(text, /TopSecret/);
    assert.doesNotMatch(text, /payroll/);
    assert.ok(lines.some((l) => l.msg === "request completed" && l.path === "/api/auth/login"));
  });
});

describe("global error handler", () => {
  function fakeRes() {
    const res = {
      headersSent: false,
      req: { id: "req-1" },
      statusCode: 200,
      headers: {},
      status(code) { this.statusCode = code; return this; },
      setHeader(k, v) { this.headers[k] = v; },
      json(body) { this.body = body; return this; },
    };
    return res;
  }

  it("hides internal error messages behind a generic 500", async () => {
    const res = fakeRes();
    const lines = await captureLogs(() => globalErrorHandler(new Error("db path C:/secret/x.db failed"), { method: "GET" }, res, () => {}));
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.message, "Internal server error.");
    assert.equal(res.body.requestId, "req-1");
    assert.ok(lines.some((l) => l.level === "error" && l.err && l.err.stack), "5xx are logged with stack");
  });

  it("logs expected client errors without stack traces", async () => {
    const { AppError } = require("../src/utils/errors");
    const res = fakeRes();
    const lines = await captureLogs(() => globalErrorHandler(new AppError("Nope.", 404), {}, res, () => {}));
    assert.equal(res.statusCode, 404);
    assert.equal(res.body.message, "Nope.");
    assert.ok(lines.every((l) => !JSON.stringify(l).includes("stack")));
  });

  it("maps SQLite constraint and busy errors to safe statuses", () => {
    for (const [code, status] of [
      ["SQLITE_CONSTRAINT_UNIQUE", 409],
      ["SQLITE_CONSTRAINT_FOREIGNKEY", 409],
      ["SQLITE_BUSY", 503],
    ]) {
      const res = fakeRes();
      const err = Object.assign(new Error("raw sqlite text"), { code });
      globalErrorHandler(err, {}, res, () => {});
      assert.equal(res.statusCode, status);
      assert.doesNotMatch(res.body.message, /raw sqlite/);
    }
  });

  it("treats non-exposed errors with 4xx codes as internal", () => {
    const res = fakeRes();
    globalErrorHandler(Object.assign(new Error("internal"), { statusCode: 400 }), {}, res, () => {});
    assert.equal(res.statusCode, 500);
  });
});

describe("log redaction", () => {
  it("redacts credentials, tokens and financial fields recursively", () => {
    const out = logger.redact({
      password: "p", nested: { authorization: "Bearer x", amount: 10, ok: 1 },
      list: [{ token: "t" }], newPassword: "n",
    });
    assert.equal(out.password, "[REDACTED]");
    assert.equal(out.newPassword, "[REDACTED]");
    assert.equal(out.nested.authorization, "[REDACTED]");
    assert.equal(out.nested.amount, "[REDACTED]");
    assert.equal(out.nested.ok, 1);
    assert.equal(out.list[0].token, "[REDACTED]");
  });

  it("bounds recursion depth", () => {
    let deep = {};
    const root = deep;
    for (let i = 0; i < 20; i++) { deep.child = {}; deep = deep.child; }
    assert.match(JSON.stringify(logger.redact(root)), /TRUNCATED/);
  });
});
