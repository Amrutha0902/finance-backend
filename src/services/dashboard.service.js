const { getDb } = require("../config/database");
const { getConfig } = require("../config/env");
const { toSafeMinor, minorToMajorNumber } = require("../utils/money");
const { presentRecord } = require("./record.service");

/**
 * All aggregates are computed by SQLite over INTEGER minor units (exact;
 * SQLite raises an error rather than wrapping on 64-bit overflow) and read
 * back as BigInt, then converted only if exactly representable in JSON.
 */
function money(minor) {
  const safe = toSafeMinor(minor);
  return { major: minorToMajorNumber(safe), minor: safe };
}

function getSummary() {
  const row = getDb()
    .prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN type = 'income'  THEN amount_minor ELSE 0 END), 0) AS income,
        COALESCE(SUM(CASE WHEN type = 'expense' THEN amount_minor ELSE 0 END), 0) AS expenses,
        COUNT(*) AS total_records
      FROM financial_records
      WHERE deleted_at IS NULL
    `)
    .safeIntegers(true)
    .get();

  const income = money(row.income);
  const expenses = money(row.expenses);
  const net = money(BigInt(row.income) - BigInt(row.expenses));
  return {
    currency: getConfig().currency,
    total_income: income.major,
    total_expenses: expenses.major,
    net_balance: net.major,
    total_income_minor: income.minor,
    total_expenses_minor: expenses.minor,
    net_balance_minor: net.minor,
    total_records: toSafeMinor(row.total_records),
  };
}

/**
 * Income and expense per category. Uses a Map, so category names such as
 * "__proto__" or "constructor" are ordinary keys. Sorted by total volume
 * (descending), then category name, so the order is deterministic.
 */
function getCategoryBreakdown() {
  const rows = getDb()
    .prepare(`
      SELECT category, type, SUM(amount_minor) AS total, COUNT(*) AS count
      FROM financial_records
      WHERE deleted_at IS NULL
      GROUP BY category, type
    `)
    .safeIntegers(true)
    .all();

  const map = new Map();
  for (const row of rows) {
    if (!map.has(row.category)) map.set(row.category, { income: 0n, expense: 0n, count: 0n });
    const entry = map.get(row.category);
    entry[row.type] += BigInt(row.total);
    entry.count += BigInt(row.count);
  }

  return [...map.entries()]
    .map(([category, e]) => ({ category, ...e, volume: e.income + e.expense }))
    .sort((a, b) => (a.volume === b.volume ? (a.category < b.category ? -1 : a.category > b.category ? 1 : 0) : a.volume > b.volume ? -1 : 1))
    .map((e) => {
      const income = money(e.income);
      const expense = money(e.expense);
      return {
        category: e.category,
        income: income.major,
        expense: expense.major,
        income_minor: income.minor,
        expense_minor: expense.minor,
        total_transactions: toSafeMinor(e.count),
      };
    });
}

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function trendRow(income, expenses) {
  const i = money(income);
  const e = money(expenses);
  const n = money(BigInt(income) - BigInt(expenses));
  return {
    income: i.major, expenses: e.major, net: n.major,
    income_minor: i.minor, expenses_minor: e.minor, net_minor: n.minor,
  };
}

/** Monthly totals for a year (default: current UTC year); all 12 months are returned. */
function getMonthlyTrends(year) {
  const targetYear = year || new Date().getUTCFullYear();
  const rows = getDb()
    .prepare(`
      SELECT substr(date, 6, 2) AS month,
             COALESCE(SUM(CASE WHEN type = 'income'  THEN amount_minor ELSE 0 END), 0) AS income,
             COALESCE(SUM(CASE WHEN type = 'expense' THEN amount_minor ELSE 0 END), 0) AS expenses
      FROM financial_records
      WHERE deleted_at IS NULL AND date BETWEEN ? AND ?
      GROUP BY month
    `)
    .safeIntegers(true)
    .all(`${targetYear}-01-01`, `${targetYear}-12-31`);

  const byMonth = new Map(rows.map((r) => [r.month, r]));
  return MONTHS.map((name, i) => {
    const mm = String(i + 1).padStart(2, "0");
    const row = byMonth.get(mm);
    return { month: name, month_num: mm, year: targetYear, ...trendRow(row ? row.income : 0n, row ? row.expenses : 0n) };
  });
}

/**
 * Weekly totals within one month (default: current UTC month).
 * Week 1 = days 1-7, week 2 = days 8-14, ..., week 5 = days 29-31.
 */
function getWeeklyTrends({ year, month } = {}) {
  const now = new Date();
  const y = year || now.getUTCFullYear();
  const m = String(month || now.getUTCMonth() + 1).padStart(2, "0");
  const rows = getDb()
    .prepare(`
      SELECT (CAST(substr(date, 9, 2) AS INTEGER) - 1) / 7 + 1 AS week,
             COALESCE(SUM(CASE WHEN type = 'income'  THEN amount_minor ELSE 0 END), 0) AS income,
             COALESCE(SUM(CASE WHEN type = 'expense' THEN amount_minor ELSE 0 END), 0) AS expenses
      FROM financial_records
      WHERE deleted_at IS NULL AND date BETWEEN ? AND ?
      GROUP BY week
      ORDER BY week ASC
    `)
    .safeIntegers(true)
    .all(`${y}-${m}-01`, `${y}-${m}-31`);

  return rows.map((r) => ({ week: `Week ${r.week}`, ...trendRow(r.income, r.expenses) }));
}

/** The N most recently created active records (1-50), newest first, deterministic. */
function getRecentActivity(limit = 10) {
  return getDb()
    .prepare(`
      SELECT r.*, u.name AS created_by_name
      FROM financial_records r
      LEFT JOIN users u ON r.created_by = u.id
      WHERE r.deleted_at IS NULL
      ORDER BY r.created_at DESC, r.id DESC
      LIMIT ?
    `)
    .all(limit)
    .map(presentRecord);
}

module.exports = { getSummary, getCategoryBreakdown, getMonthlyTrends, getWeeklyTrends, getRecentActivity };
