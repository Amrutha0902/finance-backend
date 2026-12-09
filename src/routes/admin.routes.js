const express    = require("express");
const router     = express.Router();
const controller = require("../controllers/admin.controller");
const { authenticate }  = require("../middlewares/auth.middleware");
const { can }           = require("../middlewares/authorize.middleware");
const { validateQuery } = require("../middlewares/validate.middleware");
const { auditQuerySchema } = require("../validators/budget.validator");

router.use(authenticate);

router.get("/audit", can("VIEW_AUDIT_LOG"), validateQuery(auditQuerySchema), controller.auditLog);
router.get("/metrics", can("VIEW_METRICS"), controller.getMetrics);

module.exports = router;
