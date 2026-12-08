const express    = require("express");
const router     = express.Router();
const controller = require("../controllers/dashboard.controller");
const { authenticate } = require("../middlewares/auth.middleware");
const { can }          = require("../middlewares/authorize.middleware");



router.use(authenticate);


router.get("/summary", can("VIEW_DASHBOARD"), controller.getSummary);


router.get("/recent", can("VIEW_DASHBOARD"), controller.getRecentActivity);


router.get("/categories", can("VIEW_INSIGHTS"), controller.getCategoryBreakdown);


router.get("/trends/monthly", can("VIEW_INSIGHTS"), controller.getMonthlyTrends);


router.get("/trends/weekly", can("VIEW_INSIGHTS"), controller.getWeeklyTrends);

module.exports = router;
