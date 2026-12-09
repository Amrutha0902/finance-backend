const { z } = require("zod");
const { amountSchema, categorySchema, yearSchema, dateSchema } = require("./record.validator");

const thresholdSchema = z.number().int("alertThresholdPct must be a whole number.").min(1).max(100);

const createBudgetSchema = z.object({
  category: categorySchema,
  amount: amountSchema,
  alertThresholdPct: thresholdSchema.optional(),
}).strict();

const updateBudgetSchema = z.object({
  amount: amountSchema.optional(),
  alertThresholdPct: thresholdSchema.optional(),
}).strict().refine((d) => Object.keys(d).length > 0, { message: "At least one field must be provided for update." });

const budgetStatusQuerySchema = z.object({
  year: yearSchema.optional(),
  month: z.string().regex(/^(0?[1-9]|1[0-2])$/, "month must be 1-12.").transform(Number).optional(),
}).strict().refine((q) => (q.year === undefined) === (q.month === undefined), {
  message: "year and month must be supplied together.", path: ["month"],
});

const auditQuerySchema = z.object({
  page: z.string().regex(/^[1-9]\d{0,5}$/, "page must be a positive integer.").optional(),
  limit: z.string().regex(/^[1-9]\d{0,2}$/, "limit must be 1-100.").refine((v) => Number(v) <= 100, "limit must be 1-100.").optional(),
  action: z.string().max(64).optional(),
  entityType: z.string().max(64).optional(),
  entityId: z.string().max(128).optional(),
  actorId: z.string().max(128).optional(),
  requestId: z.string().max(128).optional(),
  from: dateSchema("from").optional(),
  to: dateSchema("to").optional(),
}).strict().refine((q) => !q.from || !q.to || q.from <= q.to, { message: "from must not be after to.", path: ["from"] });

module.exports = { createBudgetSchema, updateBudgetSchema, budgetStatusQuerySchema, auditQuerySchema };
