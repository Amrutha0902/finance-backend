const express   = require("express");
const router    = express.Router();

/** Mount table, also used by the OpenAPI contract test to enumerate every route. */
const mounts = {
  "/auth":      require("./auth.routes"),
  "/users":     require("./user.routes"),
  "/records":   require("./record.routes"),
  "/dashboard": require("./dashboard.routes"),
  "/budgets":   require("./budget.routes"),
  "/admin":     require("./admin.routes"),
};

for (const [path, subRouter] of Object.entries(mounts)) {
  router.use(path, subRouter);
}

router.mounts = mounts;
module.exports = router;
