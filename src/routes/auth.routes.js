const express    = require("express");
const router     = express.Router();
const controller = require("../controllers/auth.controller");
const { authenticate }  = require("../middlewares/auth.middleware");
const { validate, validateQuery } = require("../middlewares/validate.middleware");
const { authLimiter, accountLimiter } = require("../middlewares/rateLimiter.middleware");
const {
  loginSchema, registerSchema, changePasswordSchema, logoutQuerySchema, passwordResetSchema,
} = require("../validators/user.validator");

// Registration is invitation-only: public self-sign-up is disabled because every
// account can read the organisation's shared financial records.
router.post("/register", authLimiter, validate(registerSchema), controller.register);
router.post("/password-reset", authLimiter, validate(passwordResetSchema), controller.resetPassword);
router.post("/login", authLimiter, accountLimiter, validate(loginSchema), controller.login);
router.get("/me", authenticate, controller.getProfile);
router.post("/logout", authenticate, validateQuery(logoutQuerySchema), controller.logout);
router.post("/change-password", authLimiter, authenticate, validate(changePasswordSchema), controller.changePassword);

module.exports = router;
