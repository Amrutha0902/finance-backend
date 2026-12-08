const { describe, it, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");

const { setupTestDb, createTestUser } = require("./helpers");
const { getDb } = require("../src/config/database");
const { createApp } = require("../src/createApp");
const { loadConfig } = require("../src/config/env");

// Real limiter instances with small limits — nothing is bypassed.
function appWith(overrides) {
  return createApp({ config: loadConfig({ ...process.env, ...overrides }) });
}

beforeEach(() => {
  setupTestDb();
  createTestUser(getDb(), { email: "victim@test.com", role: "viewer" });
});

const login = (app, body, headers = {}) => request(app).post("/api/auth/login").set(headers).send(body);

describe("rate limiting", () => {
  it("accumulates hits across requests and answers 429 with Retry-After", async () => {
    const app = appWith({ RATE_LIMIT_API_MAX: "3" });
    for (let i = 0; i < 3; i++) {
      assert.equal((await request(app).get("/api/records")).statusCode, 401);
    }
    const blocked = await request(app).get("/api/records");
    assert.equal(blocked.statusCode, 429);
    assert.equal(blocked.body.success, false);
    assert.ok(blocked.body.requestId);
    const retryAfter = Number(blocked.headers["retry-after"]);
    assert.ok(retryAfter > 0 && retryAfter <= 900, `Retry-After was ${blocked.headers["retry-after"]}`);
    assert.match(blocked.headers["ratelimit-policy"], /3;w=900/);
  });

  it("does not limit health or readiness probes", async () => {
    const app = appWith({ RATE_LIMIT_API_MAX: "1" });
    for (let i = 0; i < 5; i++) assert.equal((await request(app).get("/health")).statusCode, 200);
  });

  it("limits authentication attempts per IP across auth endpoints", async () => {
    const app = appWith({ RATE_LIMIT_AUTH_MAX: "3" });
    await login(app, { email: "a@test.com", password: "x-wrong-1" });
    await request(app).post("/api/auth/register").send({});
    await request(app).post("/api/auth/password-reset").send({});
    const res = await login(app, { email: "b@test.com", password: "x-wrong-1" });
    assert.equal(res.statusCode, 429);
  });

  it("limits failed attempts per account even when they come from different users", async () => {
    const app = appWith({ RATE_LIMIT_ACCOUNT_FAILURES: "3", TRUST_PROXY: "loopback" });
    for (let i = 0; i < 3; i++) {
      const r = await login(app, { email: "victim@test.com", password: "wrong-guess" }, { "X-Forwarded-For": `198.51.100.${i}` });
      assert.equal(r.statusCode, 401);
    }
    // Differently-cased e-mail maps to the same account bucket.
    const blocked = await login(app, { email: "VICTIM@test.com", password: "password123" }, { "X-Forwarded-For": "198.51.100.99" });
    assert.equal(blocked.statusCode, 429);
    assert.ok(Number(blocked.headers["retry-after"]) > 0);
    const other = await login(app, { email: "someone-else@test.com", password: "x-wrong-1" }, { "X-Forwarded-For": "198.51.100.98" });
    assert.equal(other.statusCode, 401, "other accounts are unaffected");
  });

  it("does not count successful logins against the account", async () => {
    const app = appWith({ RATE_LIMIT_ACCOUNT_FAILURES: "2" });
    for (let i = 0; i < 4; i++) {
      assert.equal((await login(app, { email: "victim@test.com", password: "password123" })).statusCode, 200);
    }
  });

  it("ignores forged X-Forwarded-For when no proxy is trusted", async () => {
    const app = appWith({ RATE_LIMIT_AUTH_MAX: "2", TRUST_PROXY: "false" });
    const statuses = [];
    for (let i = 0; i < 4; i++) {
      const r = await login(app, { email: `x${i}@test.com`, password: "x-wrong-1" }, { "X-Forwarded-For": `203.0.113.${i}` });
      statuses.push(r.statusCode);
    }
    assert.deepEqual(statuses, [401, 401, 429, 429]);
  });

  it("uses the forwarded client address only from a trusted proxy", async () => {
    const app = appWith({ RATE_LIMIT_AUTH_MAX: "1", TRUST_PROXY: "loopback" });
    const a = await login(app, { email: "a@test.com", password: "x-wrong-1" }, { "X-Forwarded-For": "203.0.113.10" });
    const b = await login(app, { email: "b@test.com", password: "x-wrong-1" }, { "X-Forwarded-For": "203.0.113.11" });
    const a2 = await login(app, { email: "c@test.com", password: "x-wrong-1" }, { "X-Forwarded-For": "203.0.113.10" });
    assert.deepEqual([a.statusCode, b.statusCode, a2.statusCode], [401, 401, 429]);
  });

  it("keeps separate counters for separate application instances", async () => {
    const app1 = appWith({ RATE_LIMIT_API_MAX: "1" });
    const app2 = appWith({ RATE_LIMIT_API_MAX: "1" });
    await request(app1).get("/api/records");
    assert.equal((await request(app1).get("/api/records")).statusCode, 429);
    assert.equal((await request(app2).get("/api/records")).statusCode, 401);
  });
});
