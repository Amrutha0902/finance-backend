/**
 * Monthly spending budgets per expense category, with an alert threshold.
 */
module.exports = {
  id: "005_budgets",
  up(db) {
    db.exec(`
      CREATE TABLE budgets (
        id                   TEXT PRIMARY KEY,
        category             TEXT NOT NULL UNIQUE CHECK (length(trim(category)) BETWEEN 1 AND 100),
        monthly_limit_minor  INTEGER NOT NULL CHECK (typeof(monthly_limit_minor) = 'integer' AND monthly_limit_minor > 0 AND monthly_limit_minor <= 99999999999),
        currency             TEXT NOT NULL CHECK (length(currency) = 3),
        alert_threshold_pct  INTEGER NOT NULL DEFAULT 80 CHECK (alert_threshold_pct BETWEEN 1 AND 100),
        created_by           TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at           TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at           TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `);
  },
};
