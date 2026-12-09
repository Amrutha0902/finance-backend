const { describe, it, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");

const { setupTestDb, createTestUser, createTestRecord, loginAs } = require("./helpers");
const { getDb } = require("../src/config/database");
const app = require("../src/app");

let admin, adminToken, analystToken, viewerToken;
const as = (t) => ({ Authorization: `Bearer ${t}` });
const base = { type: "income", category: "Salary", date: "2024-03-01" };

beforeEach(async () => {
  setupTestDb();
  const db = getDb();
  admin = createTestUser(db, { email: "admin@test.com", role: "admin" });
  createTestUser(db, { email: "analyst@test.com", role: "analyst" });
  createTestUser(db, { email: "viewer@test.com", role: "viewer" });
  [adminToken, analystToken, viewerToken] = await Promise.all([
    loginAs(app, "admin@test.com"), loginAs(app, "analyst@test.com"), loginAs(app, "viewer@test.com"),
  ]);
});

const create = (body, headers = {}) => request(app).post("/api/records").set(as(adminToken)).set(headers).send({ ...base, ...body });
const summary = async () => (await request(app).get("/api/dashboard/summary").set(as(adminToken))).body.data;

describe("exact monetary input", () => {
  it("stores amounts as exact minor units and returns both representations", async () => {
    const res = await create({ amount: "1234.50" });
    assert.equal(res.statusCode, 201);
    assert.equal(res.body.data.amount_minor, 123450);
    assert.equal(res.body.data.amount, 1234.5);
    assert.equal(res.body.data.currency, "USD");
    assert.equal(res.body.data.version, 1);
    const row = getDb().prepare("SELECT amount_minor, typeof(amount_minor) AS t FROM financial_records").get();
    assert.deepEqual({ ...row }, { amount_minor: 123450, t: "integer" });
  });

  for (const [label, amount] of [
    ["binary floating-point noise", 0.1 + 0.2], ["three decimals", 10.005], ["a decimal string with three decimals", "10.005"],
    ["more than the maximum", 1_000_000_000], ["zero", 0], ["a negative amount", -10], ["scientific notation", "1e3"],
    ["a boolean", true], ["null", null],
  ]) {
    it(`rejects ${label} with 422 and creates nothing`, async () => {
      const res = await create({ amount });
      assert.equal(res.statusCode, 422);
      assert.equal(getDb().prepare("SELECT COUNT(*) AS n FROM financial_records").get().n, 0);
    });
  }

  it("rejects unknown fields such as a client-chosen currency", async () => {
    assert.equal((await create({ amount: 10, currency: "EUR" })).statusCode, 422);
  });

  it("trims categories and rejects control characters", async () => {
    assert.equal((await create({ amount: 1, category: "  Rent  " })).body.data.category, "Rent");
    assert.equal((await create({ amount: 1, category: "Bad\u0007Bell" })).statusCode, 422);
    assert.equal((await create({ amount: 1, category: "   " })).statusCode, 422);
    assert.equal((await create({ amount: 1, notes: "line one\nline two" })).statusCode, 201);
  });
});

describe("calendar date validation", () => {
  for (const [date, status] of [
    ["2024-02-29", 201], ["2023-02-29", 422], ["2024-04-31", 422], ["2024-13-01", 422], ["1899-12-31", 422], ["2101-01-01", 422],
  ]) {
    it(`${date} -> ${status}`, async () => assert.equal((await create({ amount: 1, date })).statusCode, status));
  }

  it("rejects inverted and impossible query date ranges", async () => {
    for (const q of ["startDate=2024-03-01&endDate=2024-02-01", "startDate=2023-02-29", "endDate=24-01-01"]) {
      assert.equal((await request(app).get(`/api/records?${q}`).set(as(adminToken))).statusCode, 422, q);
    }
  });
});

describe("exact aggregation", () => {
  it("sums 0.10 + 0.20 to exactly 0.30 (floating point would give 0.30000000000000004)", async () => {
    await create({ amount: 0.1 });
    await create({ amount: 0.2 });
    const s = await summary();
    assert.equal(s.total_income, 0.3);
    assert.equal(s.total_income_minor, 30);
  });

  it("computes income, expense and balance exactly across many small amounts", async () => {
    const db = getDb();
    for (let i = 0; i < 1000; i++) createTestRecord(db, admin.id, { amount_minor: 1, type: "income" });
    for (let i = 0; i < 333; i++) createTestRecord(db, admin.id, { amount_minor: 3, type: "expense" });
    const s = await summary();
    assert.equal(s.total_income_minor, 1000);
    assert.equal(s.total_expenses_minor, 999);
    assert.equal(s.net_balance_minor, 1);
    assert.equal(s.net_balance, 0.01);
    assert.equal(s.total_records, 1333);
  });

  it("supports a negative net balance", async () => {
    await create({ amount: 5, type: "expense" });
    const s = await summary();
    assert.equal(s.net_balance, -5);
    assert.equal(s.net_balance_minor, -500);
  });

  it("refuses to return totals beyond the exactly representable range", async () => {
    const db = getDb();
    const insert = db.prepare("INSERT INTO financial_records (id, amount_minor, currency, type, category, date, created_by) VALUES (?, 99999999999, 'USD', 'income', 'Big', '2024-01-01', ?)");
    db.transaction(() => { for (let i = 0; i < 90200; i++) insert.run(`big-${i}`, admin.id); })();
    const res = await request(app).get("/api/dashboard/summary").set(as(adminToken));
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.data, undefined, "no inexact total is returned");
  });

  it("groups prototype-sensitive category names safely and deterministically", async () => {
    for (const category of ["__proto__", "constructor", "toString", "hasOwnProperty", "Rent"]) {
      await create({ amount: 10, category });
    }
    await create({ amount: 4, category: "__proto__", type: "expense" });
    const res = await request(app).get("/api/dashboard/categories").set(as(analystToken));
    assert.equal(res.statusCode, 200);
    const byName = Object.fromEntries(res.body.data.map((c) => [c.category, c]));
    assert.equal(res.body.data.length, 5);
    assert.equal(byName.__proto__.income_minor, 1000);
    assert.equal(byName.__proto__.expense_minor, 400);
    assert.equal(byName.__proto__.total_transactions, 2);
    assert.deepEqual(res.body.data.slice(1).map((c) => c.category), ["Rent", "constructor", "hasOwnProperty", "toString"]);
  });

  it("excludes soft-deleted records from totals and trends", async () => {
    const keep = (await create({ amount: 100, date: "2024-05-03" })).body.data;
    const gone = (await create({ amount: 900, date: "2024-05-04" })).body.data;
    await request(app).delete(`/api/records/${gone.id}`).set(as(adminToken));
    assert.equal((await summary()).total_income_minor, 10000);
    const monthly = await request(app).get("/api/dashboard/trends/monthly?year=2024").set(as(adminToken));
    assert.equal(monthly.body.data[4].income_minor, 10000);
    const weekly = await request(app).get("/api/dashboard/trends/weekly?year=2024&month=5").set(as(adminToken));
    assert.deepEqual(weekly.body.data.map((w) => [w.week, w.income_minor]), [["Week 1", 10000]]);
    assert.ok(keep.id);
  });

  it("places month-end days in week 5", async () => {
    await create({ amount: 1, date: "2024-01-31" });
    const weekly = await request(app).get("/api/dashboard/trends/weekly?year=2024&month=1").set(as(adminToken));
    assert.equal(weekly.body.data[0].week, "Week 5");
  });
});

describe("query parameter validation", () => {
  for (const q of ["limit=0", "limit=101", "limit=-5", "limit=abc", "page=0", "page=-1", "page=1.5", "sortBy=password", "sortOrder=sideways"]) {
    it(`GET /api/records?${q} -> 422`, async () => {
      assert.equal((await request(app).get(`/api/records?${q}`).set(as(viewerToken))).statusCode, 422);
    });
  }
  for (const [path, q] of [
    ["recent", "limit=0"], ["recent", "limit=51"], ["recent", "limit=x"], ["trends/monthly", "year=99"],
    ["trends/monthly", "year=2101"], ["trends/weekly", "month=5"], ["trends/weekly", "year=2024&month=13"], ["summary", "foo=bar"],
  ]) {
    it(`GET /api/dashboard/${path}?${q} -> 422`, async () => {
      assert.equal((await request(app).get(`/api/dashboard/${path}?${q}`).set(as(adminToken))).statusCode, 422);
    });
  }

  it("treats LIKE wildcards in search literally", async () => {
    await create({ amount: 1, category: "Rent" });
    const res = await request(app).get("/api/records?search=%25").set(as(viewerToken));
    assert.equal(res.body.data.length, 0);
  });

  it("paginates deterministically when sort keys tie", async () => {
    const db = getDb();
    for (let i = 0; i < 25; i++) createTestRecord(db, admin.id, { date: "2024-06-01" });
    const ids = [];
    for (const page of [1, 2, 3]) {
      const res = await request(app).get(`/api/records?page=${page}&limit=10&sortBy=date`).set(as(viewerToken));
      ids.push(...res.body.data.map((r) => r.id));
    }
    assert.equal(ids.length, 25);
    assert.equal(new Set(ids).size, 25, "no record repeated or skipped across pages");
  });

  it("caps recent activity at the requested limit in a stable order", async () => {
    const db = getDb();
    for (let i = 0; i < 12; i++) createTestRecord(db, admin.id);
    const a = await request(app).get("/api/dashboard/recent?limit=5").set(as(viewerToken));
    const b = await request(app).get("/api/dashboard/recent?limit=5").set(as(viewerToken));
    assert.equal(a.body.data.length, 5);
    assert.deepEqual(a.body.data.map((r) => r.id), b.body.data.map((r) => r.id));
  });
});

describe("record history, locking and soft delete", () => {
  it("keeps an append-only history with before/after snapshots and actors", async () => {
    const rec = (await create({ amount: 100 })).body.data;
    await request(app).put(`/api/records/${rec.id}`).set(as(adminToken)).send({ amount: "150.25", version: 1 });
    await request(app).delete(`/api/records/${rec.id}`).set(as(adminToken));

    const res = await request(app).get(`/api/records/${rec.id}/history`).set(as(analystToken));
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.data.map((h) => [h.version, h.action]), [[1, "create"], [2, "update"], [3, "delete"]]);
    const update = res.body.data[1];
    assert.equal(update.before.amount_minor, 10000);
    assert.equal(update.after.amount_minor, 15025);
    assert.equal(update.changed_by, admin.id);
    assert.ok(update.request_id);
    assert.ok(res.body.data[2].after.deleted_at);

    assert.throws(() => getDb().prepare("UPDATE financial_record_history SET action = 'x'").run(), /append-only/);
    assert.throws(() => getDb().prepare("DELETE FROM financial_record_history").run(), /append-only/);
  });

  it("returns 404 for the history of an unknown record", async () => {
    assert.equal((await request(app).get("/api/records/nope/history").set(as(adminToken))).statusCode, 404);
  });

  it("rejects stale updates with 409 (optimistic locking)", async () => {
    const rec = (await create({ amount: 100 })).body.data;
    const first = await request(app).put(`/api/records/${rec.id}`).set(as(adminToken)).send({ amount: 110, version: 1 });
    assert.equal(first.body.data.version, 2);
    const stale = await request(app).put(`/api/records/${rec.id}`).set(as(adminToken)).send({ amount: 120, version: 1 });
    assert.equal(stale.statusCode, 409);
    assert.equal((await request(app).get(`/api/records/${rec.id}`).set(as(adminToken))).body.data.amount_minor, 11000);
  });

  it("does not create a version for a no-op update and can clear notes", async () => {
    const rec = (await create({ amount: 100, notes: "temp" })).body.data;
    const same = await request(app).put(`/api/records/${rec.id}`).set(as(adminToken)).send({ amount: 100 });
    assert.equal(same.body.data.version, 1);
    const cleared = await request(app).put(`/api/records/${rec.id}`).set(as(adminToken)).send({ notes: null });
    assert.equal(cleared.body.data.notes, null);
    assert.equal(cleared.body.data.version, 2);
    assert.equal((await request(app).put(`/api/records/${rec.id}`).set(as(adminToken)).send({ version: 2 })).statusCode, 422);
  });

  it("soft-deleted records cannot be read, updated or deleted again, but rows and history remain", async () => {
    const rec = (await create({ amount: 100 })).body.data;
    await request(app).delete(`/api/records/${rec.id}`).set(as(adminToken));
    assert.equal((await request(app).get(`/api/records/${rec.id}`).set(as(adminToken))).statusCode, 404);
    assert.equal((await request(app).put(`/api/records/${rec.id}`).set(as(adminToken)).send({ amount: 1 })).statusCode, 404);
    assert.equal((await request(app).delete(`/api/records/${rec.id}`).set(as(adminToken))).statusCode, 404);
    const row = getDb().prepare("SELECT deleted_by, amount_minor FROM financial_records WHERE id = ?").get(rec.id);
    assert.equal(row.deleted_by, admin.id);
    assert.equal(row.amount_minor, 10000);
  });

  it("rolls back the record if its history entry cannot be written", async () => {
    getDb().exec("CREATE TEMP TRIGGER fail_history BEFORE INSERT ON financial_record_history BEGIN SELECT RAISE(ABORT, 'simulated failure'); END;");
    const res = await create({ amount: 100 });
    assert.equal(res.statusCode, 500);
    assert.equal(getDb().prepare("SELECT COUNT(*) AS n FROM financial_records").get().n, 0);
  });

  it("database constraints reject invalid amounts and dates even when the API is bypassed", () => {
    const db = getDb();
    const ins = (amount, date) => db.prepare("INSERT INTO financial_records (id, amount_minor, currency, type, category, date, created_by) VALUES (?, ?, 'USD', 'income', 'X', ?, ?)")
      .run(`raw-${Math.random()}`, amount, date, admin.id);
    assert.throws(() => ins(10.5, "2024-01-01"), /CHECK/);
    assert.throws(() => ins(0, "2024-01-01"), /CHECK/);
    assert.throws(() => ins(100000000000, "2024-01-01"), /CHECK/);
    assert.throws(() => ins(100, "2023-02-29"), /CHECK/);
    assert.throws(() => ins(100, "2024-1-01"), /CHECK/);
  });
});

describe("idempotent record creation", () => {
  const key = { "Idempotency-Key": "create-salary-2024-03" };

  it("replays the original response for a retried request", async () => {
    const first = await create({ amount: 100 }, key);
    const retry = await create({ amount: 100 }, key);
    assert.equal(first.statusCode, 201);
    assert.equal(retry.statusCode, 201);
    assert.equal(retry.headers["idempotent-replayed"], "true");
    assert.equal(retry.body.data.id, first.body.data.id);
    assert.equal(getDb().prepare("SELECT COUNT(*) AS n FROM financial_records").get().n, 1);
  });

  it("treats equivalent bodies as the same request", async () => {
    await create({ amount: 100 }, key);
    const retry = await create({ amount: "100.00" }, key);
    assert.equal(retry.headers["idempotent-replayed"], "true");
  });

  it("rejects reuse of a key with a different body", async () => {
    await create({ amount: 100 }, key);
    const res = await create({ amount: 200 }, key);
    assert.equal(res.statusCode, 422);
    assert.equal(getDb().prepare("SELECT COUNT(*) AS n FROM financial_records").get().n, 1);
  });

  it("scopes keys per user", async () => {
    createTestUser(getDb(), { email: "admin2@test.com", role: "admin" });
    const other = await loginAs(app, "admin2@test.com");
    await create({ amount: 100 }, key);
    const res = await request(app).post("/api/records").set(as(other)).set(key).send({ ...base, amount: 100 });
    assert.equal(res.headers["idempotent-replayed"], undefined);
    assert.equal(getDb().prepare("SELECT COUNT(*) AS n FROM financial_records").get().n, 2);
  });

  it("creates exactly one record for concurrent retries", async () => {
    const results = await Promise.all([1, 2, 3, 4].map(() => create({ amount: 100 }, key)));
    assert.ok(results.every((r) => r.statusCode === 201));
    assert.equal(new Set(results.map((r) => r.body.data.id)).size, 1);
    assert.equal(getDb().prepare("SELECT COUNT(*) AS n FROM financial_records").get().n, 1);
  });

  it("rejects malformed keys and expires old keys", async () => {
    assert.equal((await create({ amount: 1 }, { "Idempotency-Key": "short" })).statusCode, 422);
    await create({ amount: 100 }, key);
    getDb().prepare("UPDATE idempotency_keys SET expires_at = 1").run();
    const res = await create({ amount: 100 }, key);
    assert.equal(res.headers["idempotent-replayed"], undefined, "expired keys do not replay");
    const { purgeIdempotencyKeys } = require("../src/services/idempotency.service");
    getDb().prepare("UPDATE idempotency_keys SET expires_at = 1").run();
    assert.equal(purgeIdempotencyKeys(), 1);
  });
});
