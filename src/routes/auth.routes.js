const express    = require("express");
const router     = express.Router();
const controller = require("../controllers/auth.controller");
const { authenticate }  = require("../middlewares/auth.middleware");
const { validate, validateQuery } = require("../middlewares/validate.middleware");
const { authLimiter }   = require("../middlewares/rateLimiter.middleware");
const {
  loginSchema, registerSchema, changePasswordSchema, logoutQuerySchema,
} = require("../validators/user.validator");

router.post("/register", authLimiter, validate(registerSchema), controller.register);
router.post("/login", authLimiter, validate(loginSchema), controller.login);
router.get("/me", authenticate, controller.getProfile);
router.post("/logout", authenticate, validateQuery(logoutQuerySchema), controller.logout);
router.post("/change-password", authLimiter, authenticate, validate(changePasswordSchema), controller.changePassword);

module.exports = router;
