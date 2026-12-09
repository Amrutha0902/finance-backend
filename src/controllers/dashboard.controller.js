const dashboardService = require("../services/dashboard.service");
const { success } = require("../utils/response");

// Query parameters are validated and converted by the route's schema.
const handler = (fn, message) => (req, res, next) => {
  try {
    return success(res, fn(req.query), message);
  } catch (err) {
    next(err);
  }
};

module.exports = {
  getSummary: handler(() => dashboardService.getSummary(), "Dashboard summary retrieved."),
  getCategoryBreakdown: handler(() => dashboardService.getCategoryBreakdown(), "Category breakdown retrieved."),
  getMonthlyTrends: handler((q) => dashboardService.getMonthlyTrends(q.year), "Monthly trends retrieved."),
  getWeeklyTrends: handler((q) => dashboardService.getWeeklyTrends(q), "Weekly trends retrieved."),
  getRecentActivity: handler((q) => dashboardService.getRecentActivity(q.limit ?? 10), "Recent activity retrieved."),
};
