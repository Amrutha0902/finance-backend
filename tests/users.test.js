const { describe, it, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");

const { setupTestDb, createTestUser, createTestRecord, loginAs } = require("./helpers");
const { getDb } = require("../src/config/database");
const app = require("../src/app");
const userService = require("../src/services/user.service");

const STRONG = "Ledger-Ready-2026";
let admin, viewer, analyst, adminToken, viewerToken, analystToken;

beforeEach(async () => {
  setupTestDb();
  const db = getDb();
  admin   = createTestUser(db, { email: "admin@test.com", role: "admin", name: "Admin One" });
  viewer  = createTestUser(db, { email: "viewer@test.com", role: "viewer" });
  analyst = createTestUser(db, { email: "analyst@test.com", role: "analyst" });
  [adminToken, viewerToken, analystToken] = await Promise.all([
    loginAs(app, "admin@test.com"), loginAs(app, "viewer@test.com"), loginAs(app, "analyst@test.com"),
  ]);
});

const as = (token) => ({ Authorization: `Bearer ${token}` });

describe("user administration access control", () => {
  const endpoints = [
    ["get", "/api/users"],
    ["get", () => `/api/users/${admin.id}`],
    ["post", "/api/users"],
    ["put", () => `/api/users/${admin.id}`],
    ["delete", () => `/api/users/${admin.id}`],
    ["delete", () => `/api/users/${admin.id}/sessions`],
  ];
  for (const [method, path] of endpoints) {
    for (const role of ["viewer", "analyst"]) {
      it(`${role} cannot ${method.toUpperCase()} ${typeof path === "string" ? path : "/api/users/:id..."}`, async () => {
        const token = role === "viewer" ? viewerToken : analystToken;
        const url = typeof path === "string" ? path : path();
        const res = await request(app)[method](url).set(as(token)).send({ name: "Changed Name" });
        assert.equal(res.statusCode, 403);
      });
    }
  }

  it("admin can list users without password hashes", async () => {
    const res = await request(app).get("/api/users").set(as(adminToken));
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.data.length, 3);
    assert.ok(res.body.data.every((u) => u.password === undefined));
  });

  it("escapes LIKE wildcards in search", async () => {
    const res = await request(app).get("/api/users?search=%25").set(as(adminToken));
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.data.length, 0);
  });

  it("rejects malformed pagination parameters", async () => {
    for (const q of ["page=-1", "limit=abc", "page=1e3", "role=root"]) {
      const res = await request(app).get(`/api/users?${q}`).set(as(adminToken));
      assert.equal(res.statusCode, 422, q);
    }
  });
});

describe("admin user creation", () => {
  it("creates a user with a compliant password and normalised e-mail", async () => {
    const res = await request(app).post("/api/users").set(as(adminToken))
      .send({ name: "New Analyst", email: "  New.Analyst@Test.COM ", password: STRONG, role: "analyst" });
    assert.equal(res.statusCode, 201);
    assert.equal(res.body.data.email, "new.analyst@test.com");
    assert.equal(res.body.data.password, undefined);
  });

  it("rejects weak passwords with field-level errors", async () => {
    const res = await request(app).post("/api/users").set(as(adminToken))
      .send({ name: "Weak", email: "weak@test.com", password: "admin123", role: "viewer" });
    assert.equal(res.statusCode, 422);
    assert.ok(res.body.errors.length >= 1);
  });

  it("detects duplicates regardless of e-mail case", async () => {
    const res = await request(app).post("/api/users").set(as(adminToken))
      .send({ name: "Dup", email: "VIEWER@test.com", password: STRONG, role: "viewer" });
    assert.equal(res.statusCode, 409);
  });

  it("records the creation in the audit log with the acting admin", async () => {
    await request(app).post("/api/users").set(as(adminToken))
      .send({ name: "Audited", email: "audited@test.com", password: STRONG, role: "viewer" });
    const row = getDb().prepare("SELECT * FROM audit_log WHERE action = 'user.create'").get();
    assert.equal(row.actor_id, admin.id);
    assert.ok(row.request_id);
    assert.equal(row.details.includes(STRONG), false);
  });
});

describe("last administrator protection", () => {
  it("refuses to demote the last active administrator", async () => {
    const res = await request(app).put(`/api/users/${admin.id}`).set(as(adminToken)).send({ role: "viewer" });
    assert.equal(res.statusCode, 409);
    assert.equal(getDb().prepare("SELECT role FROM users WHERE id = ?").get(admin.id).role, "admin");
  });

  it("refuses to deactivate the last active administrator", async () => {
    const res = await request(app).put(`/api/users/${admin.id}`).set(as(adminToken)).send({ status: "inactive" });
    assert.equal(res.statusCode, 409);
  });

  it("allows demotion when another active administrator exists", async () => {
    createTestUser(getDb(), { email: "admin2@test.com", role: "admin" });
    const res = await request(app).put(`/api/users/${admin.id}`).set(as(adminToken)).send({ role: "analyst" });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.data.role, "analyst");
  });

  it("does not count inactive administrators as a safety net", async () => {
    createTestUser(getDb(), { email: "dormant@test.com", role: "admin", status: "inactive" });
    const res = await request(app).put(`/api/users/${admin.id}`).set(as(adminToken)).send({ role: "viewer" });
    assert.equal(res.statusCode, 409);
  });

  it("refuses to delete the last active administrator (service-level guard)", () => {
    assert.throws(() => userService.deleteUser(admin.id, "some-other-actor"), /last active administrator/);
  });

  it("concurrent mutual demotion leaves exactly one active administrator", async () => {
    const admin2 = createTestUser(getDb(), { email: "admin2@test.com", role: "admin" });
    const token2 = await loginAs(app, "admin2@test.com");
    const [r1, r2] = await Promise.all([
      request(app).put(`/api/users/${admin2.id}`).set(as(adminToken)).send({ role: "viewer" }),
      request(app).put(`/api/users/${admin.id}`).set(as(token2)).send({ role: "viewer" }),
    ]);
    const statuses = [r1.statusCode, r2.statusCode].sort();
    assert.ok(statuses.includes(200), `one change should win: ${statuses}`);
    const remaining = getDb().prepare("SELECT COUNT(*) AS n FROM users WHERE role='admin' AND status='active'").get().n;
    assert.equal(remaining, 1);
  });
});

describe("user updates and deletion", () => {
  it("rejects unknown update fields such as password or email", async () => {
    for (const body of [{ password: STRONG }, { email: "x@test.com" }, {}]) {
      const res = await request(app).put(`/api/users/${viewer.id}`).set(as(adminToken)).send(body);
      assert.equal(res.statusCode, 422, JSON.stringify(body));
    }
  });

  it("returns 404 for unknown users", async () => {
    const res = await request(app).put("/api/users/does-not-exist").set(as(adminToken)).send({ name: "Nobody Here" });
    assert.equal(res.statusCode, 404);
    const del = await request(app).delete("/api/users/does-not-exist").set(as(adminToken));
    assert.equal(del.statusCode, 404);
  });

  it("prevents self-deletion", async () => {
    const res = await request(app).delete(`/api/users/${admin.id}`).set(as(adminToken));
    assert.equal(res.statusCode, 400);
  });

  it("refuses to delete users referenced by financial records (attribution preserved)", async () => {
    createTestRecord(getDb(), viewer.id);
    const res = await request(app).delete(`/api/users/${viewer.id}`).set(as(adminToken));
    assert.equal(res.statusCode, 409);
    assert.match(res.body.message, /Deactivate/);
    assert.ok(getDb().prepare("SELECT 1 FROM users WHERE id = ?").get(viewer.id));
  });

  it("deletes users without financial history and removes their sessions", async () => {
    const res = await request(app).delete(`/api/users/${viewer.id}`).set(as(adminToken));
    assert.equal(res.statusCode, 200);
    assert.equal(getDb().prepare("SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?").get(viewer.id).n, 0);
    const meRes = await request(app).get("/api/auth/me").set(as(viewerToken));
    assert.equal(meRes.statusCode, 401);
  });

  it("audits role changes with before and after values", async () => {
    await request(app).put(`/api/users/${viewer.id}`).set(as(adminToken)).send({ role: "analyst" });
    const row = getDb().prepare("SELECT details FROM audit_log WHERE action = 'user.update' AND entity_id = ?").get(viewer.id);
    assert.deepEqual(JSON.parse(row.details).changes.role, { from: "viewer", to: "analyst" });
  });

  it("the audit log is append-only", () => {
    const db = getDb();
    db.prepare("INSERT INTO audit_log (action, entity_type) VALUES ('t', 't')").run();
    assert.throws(() => db.prepare("UPDATE audit_log SET action = 'x'").run(), /append-only/);
    assert.throws(() => db.prepare("DELETE FROM audit_log").run(), /append-only/);
  });
});
