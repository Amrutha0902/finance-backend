const { describe, it, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const jwt = require("jsonwebtoken");

const { setupTestDb, createTestUser, loginAs } = require("./helpers");
const { getDb } = require("../src/config/database");
const app = require("../src/app");
const { purgeSessions } = require("../src/services/session.service");

const NEW_PASSWORD = "Ledger-Ready-2026";
let admin, viewer, adminToken;

beforeEach(async () => {
  setupTestDb();
  const db = getDb();
  admin  = createTestUser(db, { email: "admin@test.com", role: "admin" });
  viewer = createTestUser(db, { email: "viewer@test.com", role: "viewer" });
  adminToken = await loginAs(app, "admin@test.com");
});

const me = (token) => request(app).get("/api/auth/me").set("Authorization", `Bearer ${token}`);

describe("session issuance", () => {
  it("creates one server-side session per login without storing the token", async () => {
    const token = await loginAs(app, "viewer@test.com");
    const { jti, sub } = jwt.decode(token);
    const rows = getDb().prepare("SELECT * FROM sessions WHERE user_id = ?").all(viewer.id);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, jti);
    assert.equal(sub, viewer.id);
    const serialized = JSON.stringify(getDb().prepare("SELECT * FROM sessions").all());
    assert.equal(serialized.includes(token), false, "raw token must never be stored");
  });

  it("gives every login a unique session ID", async () => {
    const a = jwt.decode(await loginAs(app, "viewer@test.com")).jti;
    const b = jwt.decode(await loginAs(app, "viewer@test.com")).jti;
    assert.notEqual(a, b);
  });

  it("returns the session expiry with the token", async () => {
    const res = await request(app).post("/api/auth/login").send({ email: "viewer@test.com", password: "password123" });
    assert.ok(Date.parse(res.body.data.expiresAt) > Date.now());
    assert.equal(res.body.data.user.password, undefined);
  });
});

describe("authorization header parsing", () => {
  for (const [label, value] of [
    ["lowercase scheme", (t) => `bearer ${t}`],
    ["double space", (t) => `Bearer  ${t}`],
    ["trailing data", (t) => `Bearer ${t} extra`],
    ["missing token", () => "Bearer "],
    ["non-JWT token", () => "Bearer not-a-jwt"],
    ["Basic scheme", () => "Basic dXNlcjpwYXNz"],
  ]) {
    it(`rejects ${label}`, async () => {
      const res = await request(app).get("/api/auth/me").set("Authorization", value(adminToken));
      assert.equal(res.statusCode, 401);
    });
  }

  it("rejects oversized authorization headers", async () => {
    const res = await request(app).get("/api/auth/me").set("Authorization", "Bearer " + "a".repeat(5000) + ".b.c");
    assert.equal(res.statusCode, 401);
  });
});

describe("logout and revocation", () => {
  it("logout revokes the current session only", async () => {
    const t1 = await loginAs(app, "viewer@test.com");
    const t2 = await loginAs(app, "viewer@test.com");
    const res = await request(app).post("/api/auth/logout").set("Authorization", `Bearer ${t1}`);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.data.revokedSessions, 1);
    assert.equal((await me(t1)).statusCode, 401);
    assert.equal((await me(t2)).statusCode, 200);
  });

  it("logout?all=true revokes every session of the caller", async () => {
    const t1 = await loginAs(app, "viewer@test.com");
    const t2 = await loginAs(app, "viewer@test.com");
    await request(app).post("/api/auth/logout?all=true").set("Authorization", `Bearer ${t1}`);
    assert.equal((await me(t1)).statusCode, 401);
    assert.equal((await me(t2)).statusCode, 401);
    assert.equal((await me(adminToken)).statusCode, 200, "other users are unaffected");
  });

  it("rejects unknown logout query parameters", async () => {
    const t = await loginAs(app, "viewer@test.com");
    const res = await request(app).post("/api/auth/logout?all=yes").set("Authorization", `Bearer ${t}`);
    assert.equal(res.statusCode, 422);
  });

  it("rejects a validly signed token whose session does not exist", async () => {
    const { signToken } = require("../src/utils/jwt");
    const forged = signToken({ id: viewer.id, role: "admin" }, { sessionId: "never-issued" });
    const res = await me(forged);
    assert.equal(res.statusCode, 401);
    assert.match(res.body.message, /Session/);
  });

  it("rejects a session presented with another user's subject", async () => {
    const { signToken } = require("../src/utils/jwt");
    const { jti } = jwt.decode(adminToken);
    const swapped = signToken({ id: viewer.id, role: "viewer" }, { sessionId: jti });
    assert.equal((await me(swapped)).statusCode, 401);
  });

  it("rejects a session that has expired server-side", async () => {
    const token = await loginAs(app, "viewer@test.com");
    getDb().prepare("UPDATE sessions SET expires_at = 1, created_at = 0 WHERE user_id = ?").run(viewer.id);
    assert.equal((await me(token)).statusCode, 401);
  });

  it("admin can revoke all sessions of a user", async () => {
    const t = await loginAs(app, "viewer@test.com");
    const res = await request(app).delete(`/api/users/${viewer.id}/sessions`).set("Authorization", `Bearer ${adminToken}`);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.data.revokedSessions, 1);
    assert.equal((await me(t)).statusCode, 401);
  });

  it("purges long-expired and long-revoked sessions", () => {
    const db = getDb();
    db.prepare("INSERT INTO sessions (id, user_id, created_at, expires_at) VALUES ('old', ?, 1, 2)").run(viewer.id);
    db.prepare("INSERT INTO sessions (id, user_id, created_at, expires_at, revoked_at) VALUES ('rev', ?, 1, 9999999999, 3)").run(viewer.id);
    assert.equal(purgeSessions(0), 2);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE id IN ('old','rev')").get().n, 0);
  });
});

describe("account lifecycle revokes sessions", () => {
  it("deactivation revokes sessions and reactivation does not restore them", async () => {
    const t = await loginAs(app, "viewer@test.com");
    const auth = { Authorization: `Bearer ${adminToken}` };
    await request(app).put(`/api/users/${viewer.id}`).set(auth).send({ status: "inactive" });
    assert.equal((await me(t)).statusCode, 401);
    await request(app).put(`/api/users/${viewer.id}`).set(auth).send({ status: "active" });
    assert.equal((await me(t)).statusCode, 401, "revoked session must stay revoked");
    assert.equal((await me(await loginAs(app, "viewer@test.com"))).statusCode, 200);
  });

  it("role changes revoke sessions; permissions always come from the database", async () => {
    const analyst = createTestUser(getDb(), { email: "an@test.com", role: "analyst" });
    const t = await loginAs(app, "an@test.com");
    // Simulate a direct DB change that bypasses the API: the token still says analyst.
    getDb().prepare("UPDATE users SET role = 'viewer' WHERE id = ?").run(analyst.id);
    const res = await request(app).get("/api/dashboard/categories").set("Authorization", `Bearer ${t}`);
    assert.equal(res.statusCode, 403, "role is read from the database, not the token");

    const t2 = await loginAs(app, "an@test.com");
    await request(app).put(`/api/users/${analyst.id}`).set("Authorization", `Bearer ${adminToken}`).send({ role: "analyst" });
    assert.equal((await me(t2)).statusCode, 401);
  });
});

describe("password change", () => {
  it("changes the password, revokes all sessions and issues a new one", async () => {
    const old1 = await loginAs(app, "viewer@test.com");
    const old2 = await loginAs(app, "viewer@test.com");
    const res = await request(app)
      .post("/api/auth/change-password")
      .set("Authorization", `Bearer ${old1}`)
      .send({ currentPassword: "password123", newPassword: NEW_PASSWORD });
    assert.equal(res.statusCode, 200);
    assert.equal((await me(old1)).statusCode, 401);
    assert.equal((await me(old2)).statusCode, 401);
    assert.equal((await me(res.body.data.token)).statusCode, 200);

    const relog = await request(app).post("/api/auth/login").send({ email: "viewer@test.com", password: NEW_PASSWORD });
    assert.equal(relog.statusCode, 200);
    const oldLogin = await request(app).post("/api/auth/login").send({ email: "viewer@test.com", password: "password123" });
    assert.equal(oldLogin.statusCode, 401);
  });

  it("requires the correct current password", async () => {
    const t = await loginAs(app, "viewer@test.com");
    const res = await request(app).post("/api/auth/change-password").set("Authorization", `Bearer ${t}`)
      .send({ currentPassword: "wrong-password", newPassword: NEW_PASSWORD });
    assert.equal(res.statusCode, 400);
    assert.equal((await me(t)).statusCode, 200, "failed attempt must not revoke sessions");
  });

  it("enforces the password policy on the new password", async () => {
    const t = await loginAs(app, "viewer@test.com");
    const res = await request(app).post("/api/auth/change-password").set("Authorization", `Bearer ${t}`)
      .send({ currentPassword: "password123", newPassword: "short" });
    assert.equal(res.statusCode, 422);
    assert.ok(res.body.errors.some((e) => e.field === "password"));
  });

  it("rejects reusing the current password", async () => {
    getDb().prepare("UPDATE users SET password = ? WHERE id = ?").run(require("bcryptjs").hashSync(NEW_PASSWORD, 10), viewer.id);
    const t = await loginAs(app, "viewer@test.com", NEW_PASSWORD);
    const res = await request(app).post("/api/auth/change-password").set("Authorization", `Bearer ${t}`)
      .send({ currentPassword: NEW_PASSWORD, newPassword: NEW_PASSWORD });
    assert.equal(res.statusCode, 422);
  });

  it("rejects unexpected fields", async () => {
    const t = await loginAs(app, "viewer@test.com");
    const res = await request(app).post("/api/auth/change-password").set("Authorization", `Bearer ${t}`)
      .send({ currentPassword: "password123", newPassword: NEW_PASSWORD, role: "admin" });
    assert.equal(res.statusCode, 422);
  });
});

describe("login hardening", () => {
  it("normalises e-mail case and whitespace", async () => {
    const res = await request(app).post("/api/auth/login").send({ email: "  VIEWER@Test.com ", password: "password123" });
    assert.equal(res.statusCode, 200);
  });

  it("returns the same response for unknown e-mail and wrong password", async () => {
    const unknown = await request(app).post("/api/auth/login").send({ email: "ghost@test.com", password: "password123" });
    const wrong = await request(app).post("/api/auth/login").send({ email: "viewer@test.com", password: "nope-nope" });
    assert.equal(unknown.statusCode, 401);
    assert.equal(wrong.statusCode, 401);
    assert.equal(unknown.body.message, wrong.body.message);
  });

  it("does not reveal that an account is inactive without the correct password", async () => {
    getDb().prepare("UPDATE users SET status = 'inactive' WHERE id = ?").run(viewer.id);
    const wrong = await request(app).post("/api/auth/login").send({ email: "viewer@test.com", password: "nope-nope" });
    assert.equal(wrong.statusCode, 401);
    assert.doesNotMatch(wrong.body.message, /inactive/i);
  });

  it("upgrades hashes created with an older work factor", async () => {
    const bcrypt = require("bcryptjs");
    getDb().prepare("UPDATE users SET password = ? WHERE id = ?").run(bcrypt.hashSync("password123", 4), viewer.id);
    await loginAs(app, "viewer@test.com");
    const { password } = getDb().prepare("SELECT password FROM users WHERE id = ?").get(viewer.id);
    assert.equal(bcrypt.getRounds(password), 10);
    await loginAs(app, "viewer@test.com");
  });

  it("records failed and successful logins in the audit log without secrets", async () => {
    await request(app).post("/api/auth/login").send({ email: "viewer@test.com", password: "nope-nope" });
    await loginAs(app, "viewer@test.com");
    const rows = getDb().prepare("SELECT action, details FROM audit_log WHERE entity_id = ? OR action = 'auth.login'").all(viewer.id);
    assert.ok(rows.some((r) => r.action === "auth.login_failed"));
    assert.equal(JSON.stringify(rows).includes("nope-nope"), false);
  });
});
