const { describe, it, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");

const { setupTestDb, createTestUser, loginAs } = require("./helpers");
const { getDb } = require("../src/config/database");
const app = require("../src/app");
const accountTokens = require("../src/services/accountToken.service");

const STRONG = "Ledger-Ready-2026";
let admin, viewer, adminToken, viewerToken, analystToken;

beforeEach(async () => {
  setupTestDb();
  const db = getDb();
  admin = createTestUser(db, { email: "admin@test.com", role: "admin" });
  viewer = createTestUser(db, { email: "viewer@test.com", role: "viewer", name: "Vera Viewer" });
  createTestUser(db, { email: "analyst@test.com", role: "analyst" });
  [adminToken, viewerToken, analystToken] = await Promise.all([
    loginAs(app, "admin@test.com"), loginAs(app, "viewer@test.com"), loginAs(app, "analyst@test.com"),
  ]);
});

const as = (t) => ({ Authorization: `Bearer ${t}` });
const createInvite = (body = { email: "new@test.com", role: "viewer" }) =>
  request(app).post("/api/users/invitations").set(as(adminToken)).send(body);

describe("invitations (admin)", () => {
  it("issues a one-time token shown once and stores only its hash", async () => {
    const res = await createInvite({ email: "New.Person@Test.com", role: "analyst" });
    assert.equal(res.statusCode, 201);
    const { token, invitation } = res.body.data;
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(invitation.email, "new.person@test.com");
    assert.equal(invitation.status, "pending");
    const stored = getDb().prepare("SELECT * FROM account_tokens WHERE id = ?").get(invitation.id);
    assert.notEqual(stored.token_hash, token);
    assert.equal(stored.token_hash, accountTokens.hashToken(token));
    assert.equal(JSON.stringify(getDb().prepare("SELECT * FROM audit_log").all()).includes(token), false);

    const list = await request(app).get("/api/users/invitations").set(as(adminToken));
    assert.equal(list.body.data.length, 1);
    assert.equal(JSON.stringify(list.body).includes(token), false, "tokens are never listed");
  });

  it("refuses invitations for existing accounts", async () => {
    const res = await createInvite({ email: "VIEWER@test.com", role: "viewer" });
    assert.equal(res.statusCode, 409);
  });

  it("re-inviting the same e-mail revokes the earlier invitation", async () => {
    const first = (await createInvite()).body.data;
    await createInvite();
    const res = await request(app).post("/api/auth/register")
      .send({ invitationToken: first.token, name: "Late Comer", password: STRONG });
    assert.equal(res.statusCode, 400);
    const revoked = await request(app).get("/api/users/invitations?status=revoked").set(as(adminToken));
    assert.equal(revoked.body.data.length, 1);
  });

  it("revoked invitations cannot be used", async () => {
    const { token, invitation } = (await createInvite()).body.data;
    const del = await request(app).delete(`/api/users/invitations/${invitation.id}`).set(as(adminToken));
    assert.equal(del.statusCode, 200);
    const again = await request(app).delete(`/api/users/invitations/${invitation.id}`).set(as(adminToken));
    assert.equal(again.statusCode, 404);
    const res = await request(app).post("/api/auth/register").send({ invitationToken: token, name: "Nope Person", password: STRONG });
    assert.equal(res.statusCode, 400);
  });

  it("expired invitations cannot be used", async () => {
    const { token, invitation } = (await createInvite()).body.data;
    getDb().prepare("UPDATE account_tokens SET expires_at = 1, created_at = 0 WHERE id = ?").run(invitation.id);
    const res = await request(app).post("/api/auth/register").send({ invitationToken: token, name: "Too Late", password: STRONG });
    assert.equal(res.statusCode, 400);
  });

  it("cannot be used to choose a different e-mail or role", async () => {
    const { token } = (await createInvite({ email: "new@test.com", role: "viewer" })).body.data;
    const res = await request(app).post("/api/auth/register")
      .send({ invitationToken: token, name: "Sneaky", password: STRONG, role: "admin", email: "other@test.com" });
    assert.equal(res.statusCode, 422, "unknown fields are rejected");
  });

  it("concurrent acceptance creates exactly one account", async () => {
    const { token } = (await createInvite()).body.data;
    const body = { invitationToken: token, name: "Racer", password: STRONG };
    const results = await Promise.all([1, 2, 3].map(() => request(app).post("/api/auth/register").send(body)));
    assert.equal(results.filter((r) => r.statusCode === 201).length, 1);
    assert.equal(getDb().prepare("SELECT COUNT(*) AS n FROM users WHERE email = 'new@test.com'").get().n, 1);
  });

  it("rejects malformed tokens before touching the database", async () => {
    const res = await request(app).post("/api/auth/register").send({ invitationToken: "short", name: "Bad Token", password: STRONG });
    assert.equal(res.statusCode, 422);
  });

  it("only administrators can manage invitations", async () => {
    for (const t of [viewerToken, analystToken]) {
      assert.equal((await request(app).post("/api/users/invitations").set(as(t)).send({ email: "x@test.com", role: "admin" })).statusCode, 403);
      assert.equal((await request(app).get("/api/users/invitations").set(as(t))).statusCode, 403);
      assert.equal((await request(app).delete("/api/users/invitations/x").set(as(t))).statusCode, 403);
    }
    assert.equal((await request(app).post("/api/users/invitations").send({ email: "x@test.com", role: "admin" })).statusCode, 401);
  });

  it("validates invitation input", async () => {
    assert.equal((await createInvite({ email: "not-an-email", role: "viewer" })).statusCode, 422);
    assert.equal((await createInvite({ email: "a@test.com", role: "owner" })).statusCode, 422);
    assert.equal((await request(app).get("/api/users/invitations?status=weird").set(as(adminToken))).statusCode, 422);
  });
});

describe("administrator-assisted password reset", () => {
  const issue = (userId = viewer.id) => request(app).post(`/api/users/${userId}/password-reset`).set(as(adminToken));

  it("resets the password, revokes sessions and consumes the token", async () => {
    const res = await issue();
    assert.equal(res.statusCode, 201);
    const { token } = res.body.data;

    const done = await request(app).post("/api/auth/password-reset").send({ token, newPassword: STRONG });
    assert.equal(done.statusCode, 200);
    assert.equal((await request(app).get("/api/auth/me").set(as(viewerToken))).statusCode, 401);
    assert.equal((await request(app).post("/api/auth/login").send({ email: "viewer@test.com", password: STRONG })).statusCode, 200);
    assert.equal((await request(app).post("/api/auth/password-reset").send({ token, newPassword: "Another-Good-Pass-9" })).statusCode, 400);
  });

  it("enforces the password policy including personal data", async () => {
    const { token } = (await issue()).body.data;
    const res = await request(app).post("/api/auth/password-reset").send({ token, newPassword: "Vera Viewer 2026!" });
    assert.equal(res.statusCode, 422);
    const ok = await request(app).post("/api/auth/password-reset").send({ token, newPassword: STRONG });
    assert.equal(ok.statusCode, 200, "a policy failure does not consume the token");
  });

  it("issuing a new reset token invalidates the previous one", async () => {
    const first = (await issue()).body.data.token;
    await issue();
    const res = await request(app).post("/api/auth/password-reset").send({ token: first, newPassword: STRONG });
    assert.equal(res.statusCode, 400);
  });

  it("expired reset tokens are rejected", async () => {
    const { token } = (await issue()).body.data;
    getDb().prepare("UPDATE account_tokens SET created_at = 0, expires_at = 1 WHERE purpose = 'password_reset'").run();
    assert.equal((await request(app).post("/api/auth/password-reset").send({ token, newPassword: STRONG })).statusCode, 400);
  });

  it("an invitation token cannot be used as a reset token (and vice versa)", async () => {
    const invitationToken = (await createInvite()).body.data.token;
    assert.equal((await request(app).post("/api/auth/password-reset").send({ token: invitationToken, newPassword: STRONG })).statusCode, 400);
    const resetToken = (await issue()).body.data.token;
    assert.equal((await request(app).post("/api/auth/register").send({ invitationToken: resetToken, name: "Mixed Up", password: STRONG })).statusCode, 400);
  });

  it("only administrators can issue resets; unknown users give 404", async () => {
    assert.equal((await request(app).post(`/api/users/${viewer.id}/password-reset`).set(as(analystToken))).statusCode, 403);
    assert.equal((await issue("missing-user")).statusCode, 404);
  });

  it("purges stale account tokens", () => {
    getDb().prepare(`INSERT INTO account_tokens (id, purpose, token_hash, user_id, created_at, expires_at)
      VALUES ('stale', 'password_reset', 'h', ?, 0, 1)`).run(viewer.id);
    assert.equal(accountTokens.purgeAccountTokens(0), 1);
  });
});
