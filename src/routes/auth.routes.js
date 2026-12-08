const express    = require("express");
const router     = express.Router();
const controller = require("../controllers/auth.controller");
const { authenticate }  = require("../middlewares/auth.middleware");
const { validate }      = require("../middlewares/validate.middleware");
const { authLimiter }   = require("../middlewares/rateLimiter.middleware");
const { loginSchema, registerSchema } = require("../validators/user.validator");




router.post("/register", authLimiter, validate(registerSchema), controller.register);


router.post("/login", authLimiter, validate(loginSchema), controller.login);


router.get("/me", authenticate, controller.getProfile);

module.exports = router;
