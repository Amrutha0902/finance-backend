const { describe, it, before } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");

const { setupTestDb, createTestUser, createTestRecord, loginAs } = require("./helpers");
const { getDb } = require("../src/config/database");
const app = require("../src/app");
const routes = require("../src/routes");

const ALL = ["admin", "analyst", "viewer"];
const ADMIN = ["admin"];
const INSIGHTS = ["admin", "analyst"];
const PUBLIC = "public";

/**
 * The complete permission matrix. Every implemented /api route must appear
 * here (enforced below), so a new endpoint cannot ship without a decision.
 */
const MATRIX = {
  "POST /api/auth/register": PUBLIC,
  "POST /api/auth/login": PUBLIC,
  "POST /api/auth/password-reset": PUBLIC,
  "GET /api/auth/me": ALL,
  "POST /api/auth/logout": ALL,
  "POST /api/auth/change-password": ALL,

  "POST /api/users/invitations": ADMIN,
  "GET /api/users/invitations": ADMIN,
  "DELETE /api/users/invitations/:invitationId": ADMIN,
  "GET /api/users": ADMIN,
  "GET /api/users/:id": ADMIN,
  "POST /api/users": ADMIN,
  "PUT /api/users/:id": ADMIN,
  "DELETE /api/users/:id": ADMIN,
  "DELETE /api/users/:id/sessions": ADMIN,
  "POST /api/users/:id/password-reset": ADMIN,

  "GET /api/records": ALL,
  "GET /api/records/:id": ALL,
  "GET /api/records/:id/history": INSIGHTS,
  "GET /api/records/export": INSIGHTS,
  "POST /api/records": ADMIN,
  "PUT /api/records/:id": ADMIN,
  "DELETE /api/records/:id": ADMIN,

  "GET /api/dashboard/summary": ALL,
  "GET /api/dashboard/recent": ALL,
  "GET /api/dashboard/categories": INSIGHTS,
  "GET /api/dashboard/trends/monthly": INSIGHTS,
  "GET /api/dashboard/trends/weekly": INSIGHTS,

  "GET /api/budgets/status": INSIGHTS,
  "GET /api/budgets": INSIGHTS,
  "GET /api/budgets/:id": INSIGHTS,
  "POST /api/budgets": ADMIN,
  "PUT /api/budgets/:id": ADMIN,
  "DELETE /api/budgets/:id": ADMIN,

  "GET /api/admin/audit": ADMIN,
  "GET /api/admin/metrics": ADMIN,
};

function implementedRoutes() {
  const out = [];
  for (const [mount, router] of Object.entries(routes.mounts)) {
    for (const layer of router.stack) {
      if (!layer.route) continue;
      for (const m of Object.keys(layer.route.methods)) out.push(`${m.toUpperCase()} /api${mount}${layer.route.path}`.replace(/\/$/, ""));
    }
  }
  return out;
}

let ids;
before(() => {
  setupTestDb();
  const db = getDb();
  for (const role of ALL) createTestUser(db, { email: `${role}@test.com`, role });
  const target = createTestUser(db, { email: "target@test.com", role: "viewer" });
  const record = createTestRecord(db, target.id);
  ids = { id: target.id, invitationId: "no-such-invitation", recordId: record.id };
});

function concretePath(key) {
  const [, path] = key.split(" ");
  return path
    .replace(":invitationId", ids.invitationId)
    .replace("/records/:id", `/records/${ids.recordId}`)
    .replace(":id", ids.id);
}

describe("RBAC permission matrix", () => {
  it("covers every implemented route", () => {
    const missing = implementedRoutes().filter((r) => !(r in MATRIX));
    const stale = Object.keys(MATRIX).filter((r) => !implementedRoutes().includes(r));
    assert.deepEqual({ missing, stale }, { missing: [], stale: [] });
  });

  for (const [key, allowed] of Object.entries(MATRIX)) {
    const [method] = key.split(" ");
    const verb = method.toLowerCase();

    if (allowed === PUBLIC) {
      it(`${key} is reachable without authentication`, async () => {
        const res = await request(app)[verb](concretePath(key)).send({});
        assert.ok(![401, 403].includes(res.statusCode), `got ${res.statusCode}`);
      });
      continue;
    }

    it(`${key} requires authentication`, async () => {
      const res = await request(app)[verb](concretePath(key)).send({});
      assert.equal(res.statusCode, 401);
    });

    for (const role of ALL) {
      const expectAllowed = allowed.includes(role);
      it(`${key} ${expectAllowed ? "allows" : "denies"} ${role}`, async () => {
        // Fresh session per check: logout/password routes would otherwise affect later checks.
        const token = await loginAs(app, `${role}@test.com`);
        const res = await request(app)[verb](concretePath(key)).set("Authorization", `Bearer ${token}`).send({});
        if (expectAllowed) {
          assert.ok(![401, 403].includes(res.statusCode), `${role} got ${res.statusCode}`);
        } else {
          assert.equal(res.statusCode, 403);
        }
      });
    }
  }
});
