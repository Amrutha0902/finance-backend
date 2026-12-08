const { describe, it, beforeEach, after } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const bcrypt  = require("bcryptjs");

const { setupTestDb, createTestUser } = require("./helpers");
const { getDb } = require("../src/config/database");
const app = require("../src/app");

beforeEach(() => {
  setupTestDb();
});

// ── POST /api/auth/register ──────────────────────────────────────────────────
describe("POST /api/auth/register", () => {
  it("creates a new viewer account and returns a token", async () => {
    const res = await request(app)
      .post("/api/auth/register")
      .send({ name: "Jane Test", email: "jane@test.com", password: "Ledger-Ready-2026" });

    assert.strictEqual(res.statusCode, 201);
    assert.strictEqual(res.body.success, true);
    assert.notStrictEqual(res.body.data.token, undefined);
    assert.strictEqual(res.body.data.user.role, "viewer");
    assert.strictEqual(res.body.data.user.status, "active");
    assert.strictEqual(res.body.data.user.password, undefined);
  });

  it("returns 409 if email is already registered", async () => {
    const db = getDb();
    createTestUser(db, { email: "dup@test.com", password: bcrypt.hashSync("p", 10) });

    const res = await request(app)
      .post("/api/auth/register")
      .send({ name: "Dup", email: "dup@test.com", password: "Ledger-Ready-2026" });

    assert.strictEqual(res.statusCode, 409);
    assert.strictEqual(res.body.success, false);
  });

  it("returns 422 for missing name", async () => {
    const res = await request(app)
      .post("/api/auth/register")
      .send({ email: "x@test.com", password: "Ledger-Ready-2026" });

    assert.strictEqual(res.statusCode, 422);
    assert.notStrictEqual(res.body.errors, undefined);
  });

  it("returns 422 for password shorter than 6 characters", async () => {
    const res = await request(app)
      .post("/api/auth/register")
      .send({ name: "Test", email: "x@test.com", password: "123" });

    assert.strictEqual(res.statusCode, 422);
  });

  it("registered user can immediately log in", async () => {
    await request(app)
      .post("/api/auth/register")
      .send({ name: "Auto", email: "auto@test.com", password: "Ledger-Ready-2026" });

    const res = await request(app)
      .post("/api/auth/login")
      .send({ email: "auto@test.com", password: "Ledger-Ready-2026" });

    assert.strictEqual(res.statusCode, 200);
    assert.notStrictEqual(res.body.data.token, undefined);
  });
});

// ── POST /api/auth/login ─────────────────────────────────────────────────────
describe("POST /api/auth/login", () => {
  it("returns 200 and a token for valid credentials", async () => {
    const db = getDb();
    createTestUser(db, { email: "login@test.com", password: bcrypt.hashSync("pass123", 10) });

    const res = await request(app)
      .post("/api/auth/login")
      .send({ email: "login@test.com", password: "pass123" });

    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.success, true);
    assert.notStrictEqual(res.body.data.token, undefined);
    assert.strictEqual(res.body.data.user.password, undefined);
  });

  it("returns 401 for wrong password", async () => {
    const db = getDb();
    createTestUser(db, { email: "bad@test.com", password: bcrypt.hashSync("correct", 10) });

    const res = await request(app)
      .post("/api/auth/login")
      .send({ email: "bad@test.com", password: "wrong" });

    assert.strictEqual(res.statusCode, 401);
  });

  it("returns 401 for non-existent email", async () => {
    const res = await request(app)
      .post("/api/auth/login")
      .send({ email: "nobody@test.com", password: "pass" });

    assert.strictEqual(res.statusCode, 401);
  });

  it("returns 422 for missing email field", async () => {
    const res = await request(app)
      .post("/api/auth/login")
      .send({ password: "pass123" });

    assert.strictEqual(res.statusCode, 422);
    assert.notStrictEqual(res.body.errors, undefined);
  });

  it("returns 403 for inactive user", async () => {
    const db = getDb();
    createTestUser(db, {
      email:    "inactive@test.com",
      password: bcrypt.hashSync("pass123", 10),
      status:   "inactive",
    });

    const res = await request(app)
      .post("/api/auth/login")
      .send({ email: "inactive@test.com", password: "pass123" });

    assert.strictEqual(res.statusCode, 403);
  });
});

// ── GET /api/auth/me ─────────────────────────────────────────────────────────
describe("GET /api/auth/me", () => {
  it("returns profile for authenticated user", async () => {
    const db = getDb();
    createTestUser(db, { email: "me@test.com", password: bcrypt.hashSync("pass123", 10) });

    const loginRes = await request(app)
      .post("/api/auth/login")
      .send({ email: "me@test.com", password: "pass123" });

    const token = loginRes.body.data.token;

    const res = await request(app)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${token}`);

    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.data.email, "me@test.com");
  });

  it("returns 401 without token", async () => {
    const res = await request(app).get("/api/auth/me");
    assert.strictEqual(res.statusCode, 401);
  });

  it("returns 401 with a malformed token", async () => {
    const res = await request(app)
      .get("/api/auth/me")
      .set("Authorization", "Bearer not.a.real.token");

    assert.strictEqual(res.statusCode, 401);
  });
});

after(() => {
  require("../src/config/database").resetDb();
});
