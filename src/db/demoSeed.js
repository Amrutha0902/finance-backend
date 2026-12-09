/**
 * Development/demo sample data. Never runs in production.
 *
 * - Demo accounts use the reserved .test domain and a password supplied by the
 *   operator (DEMO_PASSWORD); the password is never printed or hard-coded.
 * - Idempotent: accounts are matched by e-mail and records use fixed IDs with
 *   INSERT OR IGNORE, so running the seed repeatedly creates nothing twice.
 */
const { randomUUID } = require("node:crypto");
const { getDb } = require("../config/database");
const { getConfig } = require("../config/env");
const { hashPassword, passwordPolicyIssues } = require("../utils/password");

const DEMO_USERS = [
  { name: "Demo Admin",   email: "demo-admin@finledger.test",   role: "admin" },
  { name: "Demo Analyst", email: "demo-analyst@finledger.test", role: "analyst" },
  { name: "Demo Viewer",  email: "demo-viewer@finledger.test",  role: "viewer" },
];

// [amount in whole currency units, type, category, date, notes]
const DEMO_RECORDS = [
  [5000, "income", "Salary", "2024-01-05", "January salary"],
  [1200, "expense", "Rent", "2024-01-07", "Monthly rent"],
  [300, "expense", "Groceries", "2024-01-10", "Weekly grocery run"],
  [150, "expense", "Utilities", "2024-01-15", "Electricity bill"],
  [500, "income", "Freelance", "2024-01-20", "Web design project"],
  [5000, "income", "Salary", "2024-02-05", "February salary"],
  [1200, "expense", "Rent", "2024-02-07", "Monthly rent"],
  [80, "expense", "Internet", "2024-02-10", "Broadband bill"],
  [250, "expense", "Groceries", "2024-02-14", "Grocery shopping"],
  [1000, "income", "Freelance", "2024-02-22", "Logo design project"],
  [5000, "income", "Salary", "2024-03-05", "March salary"],
  [1200, "expense", "Rent", "2024-03-07", "Monthly rent"],
  [400, "expense", "Shopping", "2024-03-12", "Clothing purchase"],
  [90, "expense", "Utilities", "2024-03-18", "Water bill"],
  [750, "income", "Freelance", "2024-03-25", "Mobile app mockup"],
  [5000, "income", "Salary", "2024-04-05", "April salary"],
  [1200, "expense", "Rent", "2024-04-07", "Monthly rent"],
  [200, "expense", "Dining", "2024-04-13", "Restaurant meals"],
  [60, "expense", "Internet", "2024-04-15", "Broadband bill"],
  [2000, "income", "Freelance", "2024-04-28", "E-commerce project"],
];

const demoRecordId = (index) => `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`;

class SeedError extends Error {}

async function seedDemoData({ password }) {
  if (getConfig().isProduction) {
    throw new SeedError("Refusing to seed demo data when NODE_ENV=production.");
  }
  for (const u of DEMO_USERS) {
    const issues = passwordPolicyIssues(password, u);
    if (issues.length) throw new SeedError(`DEMO_PASSWORD rejected: ${issues.join(" ")}`);
  }

  const hashed = await hashPassword(password);
  const db = getDb();

  return db.transaction(() => {
    let usersCreated = 0;
    const ids = {};
    for (const u of DEMO_USERS) {
      const existing = db.prepare("SELECT id FROM users WHERE email = ?").get(u.email);
      if (existing) {
        ids[u.role] = existing.id;
        continue;
      }
      const id = randomUUID();
      db.prepare(`
        INSERT INTO users (id, name, email, password, role, status, password_changed_at)
        VALUES (?, ?, ?, ?, ?, 'active', datetime('now'))
      `).run(id, u.name, u.email, hashed, u.role);
      ids[u.role] = id;
      usersCreated++;
    }

    let recordsCreated = 0;
    const insert = db.prepare(`
      INSERT OR IGNORE INTO financial_records (id, amount_minor, currency, type, category, date, notes, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    DEMO_RECORDS.forEach(([amount, type, category, date, notes], i) => {
      recordsCreated += insert.run(demoRecordId(i), amount * 100, getConfig().currency, type, category, date, notes, ids.admin).changes;
    });

    return { usersCreated, recordsCreated };
  }).immediate();
}

module.exports = { seedDemoData, SeedError, DEMO_USERS, DEMO_RECORDS };
