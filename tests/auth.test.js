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
// Intentional behaviour change (SEC-04): public self-registration is disabled.
// Registration now requires a one-time invitation issued by an administrator,
// and the account receives the e-mail and role fixed in that invitation.
const accountTokens = require("../src/services/accountToken.service");

function invite(email = "jane@test.com", role = "viewer") {
  const admin = createTestUser(getDb(), { email: `inviter_${Date.now()}_${Math.random()}@test.com`, role: "admin" });
  return accountTokens.createInvitation({ email, role }, admin.id).token;
}

describe("POST /api/auth/register", () => {
  it("rejects self-registration without an invitation", async () => {
    const res = await request(app)
      .post("/api/auth/register")
      .send({ name: "Jane Test", email: "jane@test.com", password: "Ledger-Ready-2026" });

    assert.strictEqual(res.statusCode, 422);
    assert.strictEqual(getDb().prepare("SELECT COUNT(*) AS n FROM users WHERE email = 'jane@test.com'").get().n, 0);
  });

  it("creates the invited account with the invited role and returns a token", async () => {
    const token = invite("jane@test.com", "analyst");
    const res = await request(app)
      .post("/api/auth/register")
      .send({ invitationToken: token, name: "Jane Test", password: "Ledger-Ready-2026" });

    assert.strictEqual(res.statusCode, 201);
    assert.strictEqual(res.body.success, true);
    assert.notStrictEqual(res.body.data.token, undefined);
    assert.strictEqual(res.body.data.user.email, "jane@test.com");
    assert.strictEqual(res.body.data.user.role, "analyst");
    assert.strictEqual(res.body.data.user.status, "active");
    assert.strictEqual(res.body.data.user.password, undefined);
  });

  it("returns 400 when the invitation has already been used", async () => {
    const token = invite();
    const body = { invitationToken: token, name: "Jane Test", password: "Ledger-Ready-2026" };
    await request(app).post("/api/auth/register").send(body);
    const res = await request(app).post("/api/auth/register").send(body);

    assert.strictEqual(res.statusCode, 400);
    assert.strictEqual(res.body.success, false);
  });

  it("returns 422 for missing name", async () => {
    const res = await request(app)
      .post("/api/auth/register")
      .send({ invitationToken: invite(), password: "Ledger-Ready-2026" });

    assert.strictEqual(res.statusCode, 422);
    assert.notStrictEqual(res.body.errors, undefined);
  });

  it("returns 422 for a password that violates the policy", async () => {
    const res = await request(app)
      .post("/api/auth/register")
      .send({ invitationToken: invite(), name: "Test", password: "123" });

    assert.strictEqual(res.statusCode, 422);
  });

  it("registered user can immediately log in", async () => {
    await request(app)
      .post("/api/auth/register")
      .send({ invitationToken: invite("auto@test.com"), name: "Auto", password: "Ledger-Ready-2026" });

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
