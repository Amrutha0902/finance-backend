const { describe, it, beforeEach, after } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const bcrypt  = require("bcryptjs");

const { setupTestDb, createTestUser, createTestRecord } = require("./helpers");
const { getDb } = require("../src/config/database");
const app = require("../src/app");

let adminToken, viewerToken, analystToken;
let adminUser, viewerUser;

beforeEach(async () => {
  setupTestDb();
  const db = getDb();

  adminUser  = createTestUser(db, { email: "admin@test.com",   password: bcrypt.hashSync("pass", 10), role: "admin"   });
  viewerUser = createTestUser(db, { email: "viewer@test.com",  password: bcrypt.hashSync("pass", 10), role: "viewer"  });
  createTestUser(db,             { email: "analyst@test.com", password: bcrypt.hashSync("pass", 10), role: "analyst" });

  const [a, v, an] = await Promise.all([
    request(app).post("/api/auth/login").send({ email: "admin@test.com",   password: "pass" }),
    request(app).post("/api/auth/login").send({ email: "viewer@test.com",  password: "pass" }),
    request(app).post("/api/auth/login").send({ email: "analyst@test.com", password: "pass" }),
  ]);

  adminToken   = a.body.data.token;
  viewerToken  = v.body.data.token;
  analystToken = an.body.data.token;
});

describe("GET /api/records", () => {
  it("admin can list records", async () => {
    const db = getDb();
    createTestRecord(db, adminUser.id);

    const res = await request(app)
      .get("/api/records")
      .set("Authorization", `Bearer ${adminToken}`);

    assert.strictEqual(res.statusCode, 200);
    assert.ok(res.body.data instanceof Array);
    assert.notStrictEqual(res.body.pagination, undefined);
  });

  it("viewer can list records", async () => {
    const res = await request(app)
      .get("/api/records")
      .set("Authorization", `Bearer ${viewerToken}`);

    assert.strictEqual(res.statusCode, 200);
  });

  it("returns 401 without token", async () => {
    const res = await request(app).get("/api/records");
    assert.strictEqual(res.statusCode, 401);
  });

  it("supports filtering by type", async () => {
    const db = getDb();
    createTestRecord(db, adminUser.id, { type: "income",  category: "Salary"  });
    createTestRecord(db, adminUser.id, { type: "expense", category: "Rent"    });

    const res = await request(app)
      .get("/api/records?type=income")
      .set("Authorization", `Bearer ${adminToken}`);

    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.data.every((r) => r.type === "income"), true);
  });

  it("supports search by category", async () => {
    const db = getDb();
    createTestRecord(db, adminUser.id, { category: "UniqueCategory" });

    const res = await request(app)
      .get("/api/records?search=UniqueCategory")
      .set("Authorization", `Bearer ${adminToken}`);

    assert.strictEqual(res.statusCode, 200);
    assert.ok(res.body.data.length > 0);
  });
});

describe("POST /api/records", () => {
  const validRecord = {
    amount:   5000,
    type:     "income",
    category: "Freelance",
    date:     "2024-03-01",
    notes:    "Project payment",
  };

  it("admin can create a record", async () => {
    const res = await request(app)
      .post("/api/records")
      .set("Authorization", `Bearer ${adminToken}`)
      .send(validRecord);

    assert.strictEqual(res.statusCode, 201);
    assert.strictEqual(res.body.data.amount, 5000);
  });

  it("viewer cannot create a record (403)", async () => {
    const res = await request(app)
      .post("/api/records")
      .set("Authorization", `Bearer ${viewerToken}`)
      .send(validRecord);

    assert.strictEqual(res.statusCode, 403);
  });

  it("analyst cannot create a record (403)", async () => {
    const res = await request(app)
      .post("/api/records")
      .set("Authorization", `Bearer ${analystToken}`)
      .send(validRecord);

    assert.strictEqual(res.statusCode, 403);
  });

  it("returns 422 for negative amount", async () => {
    const res = await request(app)
      .post("/api/records")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ ...validRecord, amount: -100 });

    assert.strictEqual(res.statusCode, 422);
  });

  it("returns 422 for invalid date format", async () => {
    const res = await request(app)
      .post("/api/records")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ ...validRecord, date: "01-03-2024" });

    assert.strictEqual(res.statusCode, 422);
  });
});

describe("PUT /api/records/:id", () => {
  it("admin can update a record", async () => {
    const db     = getDb();
    const record = createTestRecord(db, adminUser.id);

    const res = await request(app)
      .put(`/api/records/${record.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ amount: 9999, notes: "Updated note" });

    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.data.amount, 9999);
  });

  it("returns 404 for non-existent record", async () => {
    const res = await request(app)
      .put("/api/records/nonexistent-id")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ amount: 100 });

    assert.strictEqual(res.statusCode, 404);
  });
});

describe("DELETE /api/records/:id", () => {
  it("admin can soft-delete a record", async () => {
    const db     = getDb();
    const record = createTestRecord(db, adminUser.id);

    const delRes = await request(app)
      .delete(`/api/records/${record.id}`)
      .set("Authorization", `Bearer ${adminToken}`);

    assert.strictEqual(delRes.statusCode, 200);

    // Record should no longer appear in list
    const getRes = await request(app)
      .get(`/api/records/${record.id}`)
      .set("Authorization", `Bearer ${adminToken}`);

    assert.strictEqual(getRes.statusCode, 404);
  });

  it("viewer cannot delete a record (403)", async () => {
    const db     = getDb();
    const record = createTestRecord(db, adminUser.id);

    const res = await request(app)
      .delete(`/api/records/${record.id}`)
      .set("Authorization", `Bearer ${viewerToken}`);

    assert.strictEqual(res.statusCode, 403);
  });
});

after(() => {
  require("../src/config/database").resetDb();
});
