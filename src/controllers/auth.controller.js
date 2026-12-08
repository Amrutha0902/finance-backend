const authService = require("../services/auth.service");
const { success } = require("../utils/response");

async function register(req, res, next) {
  try {
    const { name, email, password } = req.body;
    const result = await authService.register(name, email, password);
    return success(res, result, "Account created successfully.", 201);
  } catch (err) {
    next(err);
  }
}

async function login(req, res, next) {
  try {
    const { email, password } = req.body;
    const result = await authService.login(email, password);
    return success(res, result, "Login successful.");
  } catch (err) {
    next(err);
  }
}

function getProfile(req, res, next) {
  try {
    return success(res, authService.getProfile(req.user.id), "Profile retrieved.");
  } catch (err) {
    next(err);
  }
}

function logout(req, res, next) {
  try {
    const result = authService.logout(req.user, req.sessionId, { allSessions: req.query.all === "true" });
    return success(res, result, "Logged out.");
  } catch (err) {
    next(err);
  }
}

async function changePassword(req, res, next) {
  try {
    const { currentPassword, newPassword } = req.body;
    const result = await authService.changePassword(req.user.id, currentPassword, newPassword);
    return success(res, result, "Password changed. All other sessions have been signed out.");
  } catch (err) {
    next(err);
  }
}

module.exports = { register, login, getProfile, logout, changePassword };
