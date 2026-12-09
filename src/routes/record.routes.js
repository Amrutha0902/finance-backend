const express    = require("express");
const router     = express.Router();
const controller = require("../controllers/record.controller");
const { authenticate }  = require("../middlewares/auth.middleware");
const { can }           = require("../middlewares/authorize.middleware");
const { validate, validateQuery } = require("../middlewares/validate.middleware");
const {
  createRecordSchema,
  updateRecordSchema,
  recordQuerySchema,
  exportQuerySchema,
} = require("../validators/record.validator");

router.use(authenticate);

router.get("/", can("READ_RECORDS"), validateQuery(recordQuerySchema), controller.listRecords);
// Declared before "/:id" so "export" is never read as a record ID.
router.get("/export", can("EXPORT_RECORDS"), validateQuery(exportQuerySchema), controller.exportRecords);
router.get("/:id", can("READ_RECORDS"), controller.getRecordById);
router.get("/:id/history", can("VIEW_RECORD_HISTORY"), controller.getRecordHistory);
router.post("/", can("CREATE_RECORD"), validate(createRecordSchema), controller.createRecord);
router.put("/:id", can("UPDATE_RECORD"), validate(updateRecordSchema), controller.updateRecord);
router.delete("/:id", can("DELETE_RECORD"), controller.deleteRecord);

module.exports = router;
