const { describe, it, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");

const { setupTestDb, createTestUser, createTestRecord, loginAs } = require("./helpers");
const { getDb } = require("../src/config/database");
const app = require("../src/app");
const metrics = require("../src/utils/metrics");
const { csvField } = require("../src/utils/csv");

let admin, adminToken, analystToken, viewerToken;
const as = (t) => ({ Authorization: `Bearer ${t}` });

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

/** Minimal RFC 4180 parser for verifying exports. */
function parseCsv(text) {
  const rows = [];
  let row = [], field = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\r" && text[i + 1] === "\n") { row.push(field); rows.push(row); row = []; field = ""; i++; }
    else field += c;
  }
  return rows;
}

const exportCsv = (token, q = "") => request(app).get(`/api/records/export${q}`).set(as(token)).buffer(true).parse((res, cb) => {
  let data = "";
  res.on("data", (d) => (data += d));
  res.on("end", () => cb(null, data));
});

describe("CSV export", () => {
  it("streams exact amounts with download headers and no caching", async () => {
    createTestRecord(getDb(), admin.id, { amount_minor: 123456789, date: "2024-01-02", category: "Invoice" });
    createTestRecord(getDb(), admin.id, { amount_minor: 7, date: "2024-01-01", type: "expense", category: "Fees" });
    const res = await exportCsv(analystToken);
    assert.equal(res.statusCode, 200);
    assert.match(res.headers["content-type"], /^text\/csv/);
    assert.match(res.headers["content-disposition"], /attachment; filename="finledger-records-\d{4}-\d{2}-\d{2}\.csv"/);
    assert.equal(res.headers["cache-control"], "no-store");
    const rows = parseCsv(res.body);
    assert.deepEqual(rows[0].slice(0, 7), ["id", "date", "type", "category", "amount", "amount_minor", "currency"]);
    assert.deepEqual(rows.slice(1).map((r) => [r[1], r[4], r[5]]), [["2024-01-01", "0.07", "7"], ["2024-01-02", "1234567.89", "123456789"]]);
  });

  it("neutralises spreadsheet formulas and quotes special characters", async () => {
    for (const [category, notes] of [
      ["=HYPERLINK(\"http://evil.test\",\"x\")", "+SUM(1,2)"], ["-2+3", "@cmd"], ["Normal, with comma", "has \"quotes\"\nand a newline"],
    ]) createTestRecord(getDb(), admin.id, { category, notes });
    const rows = parseCsv((await exportCsv(adminToken, "?")).body).slice(1);
    const byCat = Object.fromEntries(rows.map((r) => [r[3], r[7]]));
    assert.equal(byCat["'=HYPERLINK(\"http://evil.test\",\"x\")"], "'+SUM(1,2)");
    assert.equal(byCat["'-2+3"], "'@cmd");
    assert.equal(byCat["Normal, with comma"], "has \"quotes\"\nand a newline");
  });

  it("applies filters, excludes deleted records and audits the export", async () => {
    const db = getDb();
    createTestRecord(db, admin.id, { type: "income", date: "2024-03-10" });
    createTestRecord(db, admin.id, { type: "expense", date: "2024-03-11" });
    createTestRecord(db, admin.id, { type: "expense", date: "2024-05-01" });
    const deleted = createTestRecord(db, admin.id, { type: "expense", date: "2024-03-12" });
    db.prepare("UPDATE financial_records SET deleted_at = datetime('now') WHERE id = ?").run(deleted.id);
    const rows = parseCsv((await exportCsv(adminToken, "?type=expense&startDate=2024-03-01&endDate=2024-03-31")).body);
    assert.equal(rows.length, 2);
    const audit = db.prepare("SELECT * FROM audit_log WHERE action = 'records.export'").get();
    assert.equal(audit.actor_id, admin.id);
    assert.equal(JSON.parse(audit.details).rows, 1);
  });

  it("is denied to viewers and validates filters", async () => {
    assert.equal((await request(app).get("/api/records/export").set(as(viewerToken))).statusCode, 403);
    assert.equal((await request(app).get("/api/records/export?startDate=2024-02-30").set(as(adminToken))).statusCode, 422);
    assert.equal((await request(app).get("/api/records/export?page=2").set(as(adminToken))).statusCode, 422);
  });

  it("csvField handles null and plain values", () => {
    assert.equal(csvField(null), '""');
    assert.equal(csvField("-5"), '"-5"', "non-text fields are not altered");
    assert.equal(csvField("\tTab", { text: true }), "\"'\tTab\"");
  });
});

describe("budgets", () => {
  const createBudget = (body, token = adminToken) => request(app).post("/api/budgets").set(as(token)).send(body);
  const status = (q = "?year=2024&month=3") => request(app).get(`/api/budgets/status${q}`).set(as(analystToken));
  const spend = (amount_minor, extra = {}) => createTestRecord(getDb(), admin.id, { type: "expense", category: "Travel", date: "2024-03-15", amount_minor, ...extra });

  it("creates, reads, updates and deletes budgets with exact limits", async () => {
    const created = await createBudget({ category: "Travel", amount: "500.10", alertThresholdPct: 75 });
    assert.equal(created.statusCode, 201);
    assert.equal(created.body.data.monthly_limit_minor, 50010);
    const id = created.body.data.id;
    assert.equal((await request(app).get(`/api/budgets/${id}`).set(as(analystToken))).body.data.category, "Travel");
    assert.equal((await request(app).get("/api/budgets").set(as(analystToken))).body.data.length, 1);
    const upd = await request(app).put(`/api/budgets/${id}`).set(as(adminToken)).send({ amount: 600 });
    assert.equal(upd.body.data.monthly_limit_minor, 60000);
    assert.equal(upd.body.data.alert_threshold_pct, 75);
    assert.equal((await request(app).delete(`/api/budgets/${id}`).set(as(adminToken))).statusCode, 200);
    assert.equal((await request(app).get(`/api/budgets/${id}`).set(as(adminToken))).statusCode, 404);
    const actions = getDb().prepare("SELECT action FROM audit_log WHERE entity_type = 'budget' ORDER BY id").all().map((r) => r.action);
    assert.deepEqual(actions, ["budget.create", "budget.update", "budget.delete"]);
  });

  it("validates input and prevents duplicate categories", async () => {
    await createBudget({ category: "Travel", amount: 100 });
    assert.equal((await createBudget({ category: "Travel", amount: 50 })).statusCode, 409);
    assert.equal((await createBudget({ category: "Food", amount: 1.005 })).statusCode, 422);
    assert.equal((await createBudget({ category: "Food", amount: 10, alertThresholdPct: 0 })).statusCode, 422);
    assert.equal((await createBudget({ category: "Food", amount: 10, alertThresholdPct: 50.5 })).statusCode, 422);
    assert.equal((await createBudget({ category: "Food", amount: 10 }, analystToken)).statusCode, 403);
    assert.equal((await request(app).put("/api/budgets/missing").set(as(adminToken)).send({ amount: 1 })).statusCode, 404);
    assert.equal((await request(app).delete("/api/budgets/missing").set(as(adminToken))).statusCode, 404);
  });

  it("reports ok, warning (at the threshold exactly) and exceeded with exact integer maths", async () => {
    await createBudget({ category: "Travel", amount: 300, alertThresholdPct: 80 });
    spend(23999); // 79.99%
    let b = (await status()).body.data.budgets[0];
    assert.deepEqual([b.status, b.used_pct, b.remaining_minor], ["ok", "79.99", 6001]);

    spend(1); // exactly 80.00%
    b = (await status()).body.data.budgets[0];
    assert.deepEqual([b.status, b.used_pct], ["warning", "80.00"]);

    spend(6000); // exactly 100% is not yet exceeded
    b = (await status()).body.data.budgets[0];
    assert.deepEqual([b.status, b.used_pct, b.remaining_minor], ["warning", "100.00", 0]);

    spend(1);
    b = (await status()).body.data.budgets[0];
    assert.deepEqual([b.status, b.remaining_minor, b.remaining], ["exceeded", -1, -0.01]);
  });

  it("truncates rather than rounds the percentage", async () => {
    await createBudget({ category: "Travel", amount: 3 });
    spend(200); // 66.666...%
    assert.equal((await status()).body.data.budgets[0].used_pct, "66.66");
  });

  it("counts only active expenses of that category in that month", async () => {
    await createBudget({ category: "Travel", amount: 1000 });
    spend(100);
    spend(200, { date: "2024-04-01" });
    spend(400, { type: "income" });
    spend(800, { category: "Food" });
    const del = spend(1600);
    getDb().prepare("UPDATE financial_records SET deleted_at = datetime('now') WHERE id = ?").run(del.id);
    const body = (await status()).body.data;
    assert.equal(body.period, "2024-03");
    assert.equal(body.budgets[0].spent_minor, 100);
  });

  it("validates the status period", async () => {
    assert.equal((await status("?month=3")).statusCode, 422);
    assert.equal((await status("?year=2024&month=0")).statusCode, 422);
    assert.equal((await status("")).statusCode, 200);
  });
});

describe("audit log API", () => {
  it("lists events newest first with filters and parsed details", async () => {
    await request(app).post("/api/users/invitations").set(as(adminToken)).send({ email: "new@test.com", role: "viewer" });
    await request(app).post("/api/auth/login").send({ email: "viewer@test.com", password: "wrong-password" });
    const all = await request(app).get("/api/admin/audit").set(as(adminToken));
    assert.equal(all.statusCode, 200);
    assert.ok(all.body.pagination.total >= 2);
    const ids = all.body.data.map((e) => e.id);
    assert.deepEqual(ids, [...ids].sort((a, b) => b - a));

    const inv = await request(app).get("/api/admin/audit?action=invitation.create").set(as(adminToken));
    assert.equal(inv.body.data.length, 1);
    assert.equal(inv.body.data[0].details.email, "new@test.com");
    assert.equal(inv.body.data[0].actor_id, admin.id);

    const today = new Date().toISOString().slice(0, 10);
    assert.ok((await request(app).get(`/api/admin/audit?from=${today}&to=${today}`).set(as(adminToken))).body.data.length >= 2);
    assert.equal((await request(app).get("/api/admin/audit?from=2000-01-01&to=2000-01-02").set(as(adminToken))).body.data.length, 0);
  });

  it("is restricted to administrators and validates queries", async () => {
    assert.equal((await request(app).get("/api/admin/audit").set(as(analystToken))).statusCode, 403);
    assert.equal((await request(app).get("/api/admin/audit?limit=500").set(as(adminToken))).statusCode, 422);
    assert.equal((await request(app).get("/api/admin/audit?from=2024-02-01&to=2024-01-01").set(as(adminToken))).statusCode, 422);
    assert.equal((await request(app).get("/api/admin/audit?sql=1").set(as(adminToken))).statusCode, 422);
  });
});

describe("operational metrics", () => {
  it("counts requests by route template without raw IDs", async () => {
    metrics.reset();
    const rec = createTestRecord(getDb(), admin.id);
    await request(app).get(`/api/records/${rec.id}`).set(as(viewerToken));
    await request(app).get("/api/records/does-not-exist").set(as(viewerToken));
    await request(app).get("/nowhere");
    const res = await request(app).get("/api/admin/metrics").set(as(adminToken));
    assert.equal(res.statusCode, 200);
    const routes = res.body.data.requests.routes;
    assert.deepEqual(routes["GET /api/records/:id"].byStatusClass, { "2xx": 1, "4xx": 1 });
    assert.ok(routes["GET (unmatched)"]);
    assert.equal(JSON.stringify(routes).includes(rec.id), false);
    assert.ok(res.body.data.database.activeSessions >= 1);
    assert.equal(res.body.data.database.activeRecords, 1);
    assert.equal(typeof routes["GET /api/records/:id"].latencyMs.p95, "number");
  });

  it("is restricted to administrators", async () => {
    assert.equal((await request(app).get("/api/admin/metrics").set(as(analystToken))).statusCode, 403);
  });
});

describe("financial responses are not cacheable", () => {
  it("sets Cache-Control: no-store on API responses", async () => {
    const res = await request(app).get("/api/dashboard/summary").set(as(viewerToken));
    assert.equal(res.headers["cache-control"], "no-store");
    assert.equal(res.headers.pragma, "no-cache");
  });
});
