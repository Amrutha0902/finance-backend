const express    = require("express");
const router     = express.Router();
const controller = require("../controllers/dashboard.controller");
const { authenticate }  = require("../middlewares/auth.middleware");
const { can }           = require("../middlewares/authorize.middleware");
const { validateQuery } = require("../middlewares/validate.middleware");
const { z } = require("zod");
const { recentQuerySchema, monthlyQuerySchema, weeklyQuerySchema } = require("../validators/record.validator");

const noQuery = validateQuery(z.object({}).strict());

router.use(authenticate);

router.get("/summary", can("VIEW_DASHBOARD"), noQuery, controller.getSummary);
router.get("/recent", can("VIEW_DASHBOARD"), validateQuery(recentQuerySchema), controller.getRecentActivity);
router.get("/categories", can("VIEW_INSIGHTS"), noQuery, controller.getCategoryBreakdown);
router.get("/trends/monthly", can("VIEW_INSIGHTS"), validateQuery(monthlyQuerySchema), controller.getMonthlyTrends);
router.get("/trends/weekly", can("VIEW_INSIGHTS"), validateQuery(weeklyQuerySchema), controller.getWeeklyTrends);

module.exports = router;
