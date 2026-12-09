/** Ordered list of schema migrations. Append only; never edit an applied migration. */
module.exports = [
  require("./001_baseline"),
  require("./002_auth_security"),
  require("./003_money_minor_units"),
  require("./004_idempotency_keys"),
  require("./005_budgets"),
];
