const { randomUUID } = require("node:crypto");
const { getDb } = require("../config/database");
const { getConfig } = require("../config/env");
const { minorToMajorNumber, toSafeMinor } = require("../utils/money");
const { recordAudit } = require("./audit.service");
const { notFound, conflict } = require("../utils/errors");

function present(row) {
  return {
    id: row.id,
    category: row.category,
    monthly_limit: minorToMajorNumber(row.monthly_limit_minor),
    monthly_limit_minor: row.monthly_limit_minor,
    currency: row.currency,
    alert_threshold_pct: row.alert_threshold_pct,
    created_by: row.created_by,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function listBudgets() {
  return getDb().prepare("SELECT * FROM budgets ORDER BY category ASC").all().map(present);
}

function getBudget(id) {
  const row = getDb().prepare("SELECT * FROM budgets WHERE id = ?").get(id);
  if (!row) throw notFound("Budget not found.");
  return present(row);
}

function createBudget({ category, amount, alertThresholdPct = 80 }, userId) {
  const db = getDb();
  const id = randomUUID();
  db.transaction(() => {
    if (db.prepare("SELECT 1 FROM budgets WHERE category = ?").get(category)) {
      throw conflict("A budget for this category already exists.");
    }
    db.prepare(`
      INSERT INTO budgets (id, category, monthly_limit_minor, currency, alert_threshold_pct, created_by)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(id, category, amount, getConfig().currency, alertThresholdPct, userId);
    recordAudit({ action: "budget.create", entityType: "budget", entityId: id, details: { category, monthly_limit_minor: amount, alertThresholdPct } });
  }).immediate();
  return getBudget(id);
}

function updateBudget(id, { amount, alertThresholdPct }) {
  const db = getDb();
  db.transaction(() => {
    const current = db.prepare("SELECT * FROM budgets WHERE id = ?").get(id);
    if (!current) throw notFound("Budget not found.");
    db.prepare(`
      UPDATE budgets SET monthly_limit_minor = ?, alert_threshold_pct = ?, updated_at = datetime('now') WHERE id = ?
    `).run(amount ?? current.monthly_limit_minor, alertThresholdPct ?? current.alert_threshold_pct, id);
    recordAudit({
      action: "budget.update", entityType: "budget", entityId: id,
      details: { before: { monthly_limit_minor: current.monthly_limit_minor, alert_threshold_pct: current.alert_threshold_pct }, after: { monthly_limit_minor: amount ?? current.monthly_limit_minor, alert_threshold_pct: alertThresholdPct ?? current.alert_threshold_pct } },
    });
  }).immediate();
  return getBudget(id);
}

function deleteBudget(id) {
  const db = getDb();
  db.transaction(() => {
    const row = db.prepare("SELECT category FROM budgets WHERE id = ?").get(id);
    if (!row) throw notFound("Budget not found.");
    db.prepare("DELETE FROM budgets WHERE id = ?").run(id);
    recordAudit({ action: "budget.delete", entityType: "budget", entityId: id, details: { category: row.category } });
  }).immediate();
}

/**
 * Spending against each budget for one calendar month (default: current UTC
 * month). Percentages are computed with integer arithmetic (basis points) and
 * truncated, so an exactly-met budget reads 100.00% and never rounds up early.
 * status: "ok" below the alert threshold, "warning" at or above it, "exceeded"
 * once spending is greater than the limit.
 */
function budgetStatus({ year, month } = {}) {
  const now = new Date();
  const y = year || now.getUTCFullYear();
  const m = String(month || now.getUTCMonth() + 1).padStart(2, "0");
  const rows = getDb()
    .prepare(`
      SELECT b.*, COALESCE((
        SELECT SUM(r.amount_minor) FROM financial_records r
        WHERE r.deleted_at IS NULL AND r.type = 'expense' AND r.category = b.category AND r.date BETWEEN ? AND ?
      ), 0) AS spent_minor
      FROM budgets b ORDER BY b.category ASC
    `)
    .safeIntegers(true)
    .all(`${y}-${m}-01`, `${y}-${m}-31`);

  return {
    period: `${y}-${m}`,
    currency: getConfig().currency,
    budgets: rows.map((r) => {
      const limit = BigInt(r.monthly_limit_minor);
      const spent = BigInt(r.spent_minor);
      const basisPoints = (spent * 10000n) / limit;
      const threshold = BigInt(r.alert_threshold_pct) * 100n;
      const status = spent > limit ? "exceeded" : basisPoints >= threshold ? "warning" : "ok";
      const remaining = limit - spent;
      return {
        budget_id: r.id,
        category: r.category,
        monthly_limit_minor: toSafeMinor(limit),
        spent_minor: toSafeMinor(spent),
        remaining_minor: toSafeMinor(remaining),
        spent: minorToMajorNumber(spent),
        remaining: minorToMajorNumber(remaining),
        used_pct: `${basisPoints / 100n}.${String(basisPoints % 100n).padStart(2, "0")}`,
        alert_threshold_pct: toSafeMinor(r.alert_threshold_pct),
        status,
      };
    }),
  };
}

module.exports = { listBudgets, getBudget, createBudget, updateBudget, deleteBudget, budgetStatus };
