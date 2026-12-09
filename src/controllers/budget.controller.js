const budgets = require("../services/budget.service");
const { success } = require("../utils/response");

const wrap = (fn) => (req, res, next) => {
  try {
    return fn(req, res);
  } catch (err) {
    next(err);
  }
};

module.exports = {
  list: wrap((req, res) => success(res, budgets.listBudgets(), "Budgets retrieved.")),
  get: wrap((req, res) => success(res, budgets.getBudget(req.params.id), "Budget retrieved.")),
  create: wrap((req, res) => success(res, budgets.createBudget(req.body, req.user.id), "Budget created.", 201)),
  update: wrap((req, res) => success(res, budgets.updateBudget(req.params.id, req.body), "Budget updated.")),
  remove: wrap((req, res) => {
    budgets.deleteBudget(req.params.id);
    return success(res, null, "Budget deleted.");
  }),
  status: wrap((req, res) => success(res, budgets.budgetStatus(req.query), "Budget status retrieved.")),
};
