const express    = require("express");
const router     = express.Router();
const controller = require("../controllers/budget.controller");
const { authenticate }  = require("../middlewares/auth.middleware");
const { can }           = require("../middlewares/authorize.middleware");
const { validate, validateQuery } = require("../middlewares/validate.middleware");
const { createBudgetSchema, updateBudgetSchema, budgetStatusQuerySchema } = require("../validators/budget.validator");

router.use(authenticate);

router.get("/status", can("VIEW_BUDGETS"), validateQuery(budgetStatusQuerySchema), controller.status);
router.get("/", can("VIEW_BUDGETS"), controller.list);
router.get("/:id", can("VIEW_BUDGETS"), controller.get);
router.post("/", can("MANAGE_BUDGETS"), validate(createBudgetSchema), controller.create);
router.put("/:id", can("MANAGE_BUDGETS"), validate(updateBudgetSchema), controller.update);
router.delete("/:id", can("MANAGE_BUDGETS"), controller.remove);

module.exports = router;
