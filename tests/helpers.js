const Database = require("better-sqlite3");
const bcrypt   = require("bcryptjs");
const { randomUUID: uuidv4 } = require("node:crypto");

// Temporary files (scratch databases, backups) live in the project's ignored
// .tmp/ folder rather than the system temp directory, so tests never fill the
// system drive and anything left by an interrupted run is easy to find.
{
  const tmpRoot = require("node:path").join(__dirname, "..", ".tmp");
  require("node:fs").mkdirSync(tmpRoot, { recursive: true });
  process.env.TMP = process.env.TEMP = process.env.TMPDIR = tmpRoot;
}

// Point all DB calls to an in-memory database during tests
process.env.DB_PATH      = ":memory:";
process.env.JWT_SECRET   = require("node:crypto").randomBytes(32).toString("hex");
process.env.NODE_ENV     = "test";
process.env.BCRYPT_COST  = "10"; // policy floor in non-production; keeps the suite fast
// Rate limiting is NOT bypassed in tests. Functional suites run with generous
// limits; tests/rateLimit.test.js builds apps with small limits and verifies
// real enforcement.
process.env.RATE_LIMIT_API_MAX          = "100000";
process.env.RATE_LIMIT_AUTH_MAX         = "100000";
process.env.RATE_LIMIT_ACCOUNT_FAILURES = "100000";

// Must be required AFTER env vars are set
const { initializeSchema, resetDb } = require("../src/config/database");

function setupTestDb() {
  resetDb();
  initializeSchema();
}


function createTestUser(db, overrides = {}) {
  const id = uuidv4();
  const defaults = {
    id,
    name:     "Test User",
    email:    `user_${id}@test.com`,
    password: bcrypt.hashSync("password123", 10),
    role:     "viewer",
    status:   "active",
  };
  const user = { ...defaults, ...overrides };

  db.prepare(`
    INSERT INTO users (id, name, email, password, role, status)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(user.id, user.name, user.email, user.password, user.role, user.status);

  return user;
}

function createTestRecord(db, userId, overrides = {}) {
  const id = uuidv4();
  const defaults = {
    id,
    amount:     1000,
    type:       "income",
    category:   "Salary",
    date:       "2024-01-15",
    notes:      "Test record",
    created_by: userId,
  };
  const record = { ...defaults, ...overrides };

  // `amount` is given in major units for readability and stored as exact minor units.
  const amountMinor = record.amount_minor ?? Math.round(record.amount * 100);
  db.prepare(`
    INSERT INTO financial_records (id, amount_minor, currency, type, category, date, notes, created_by)
    VALUES (?, ?, 'USD', ?, ?, ?, ?, ?)
  `).run(record.id, amountMinor, record.type, record.category, record.date, record.notes, record.created_by);

  return record;
}

module.exports = { setupTestDb, createTestUser, createTestRecord };

/** Logs in through the real API and returns the access token. */
async function loginAs(app, email, password = "password123") {
  const request = require("supertest");
  const res = await request(app).post("/api/auth/login").send({ email, password });
  if (res.statusCode !== 200) {
    throw new Error(`login failed for ${email}: ${res.statusCode} ${JSON.stringify(res.body)}`);
  }
  return res.body.data.token;
}

module.exports.loginAs = loginAs;
