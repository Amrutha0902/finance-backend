const express    = require("express");
const router     = express.Router();
const controller = require("../controllers/user.controller");
const { authenticate }    = require("../middlewares/auth.middleware");
const { can }             = require("../middlewares/authorize.middleware");
const { validate, validateQuery } = require("../middlewares/validate.middleware");
const { createUserSchema, updateUserSchema, userQuerySchema } = require("../validators/user.validator");

router.use(authenticate);

router.get("/", can("READ_USERS"), validateQuery(userQuerySchema), controller.listUsers);
router.get("/:id", can("READ_USERS"), controller.getUserById);
router.post("/", can("CREATE_USER"), validate(createUserSchema), controller.createUser);
router.put("/:id", can("UPDATE_USER"), validate(updateUserSchema), controller.updateUser);
router.delete("/:id", can("DELETE_USER"), controller.deleteUser);
router.delete("/:id/sessions", can("UPDATE_USER"), controller.revokeSessions);

module.exports = router;
