const { z } = require("zod");
const { parseAmountToMinor, MoneyError } = require("../utils/money");
const { isValidCalendarDate, MIN_DATE, MAX_DATE } = require("../utils/dates");

// Newlines and tabs are allowed in notes; other control characters are not.
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

/**
 * Amount as a JSON number (e.g. 1234.5) or decimal string ("1234.50").
 * Output: integer minor units in `amount_minor`. Never rounded.
 */
const amountSchema = z
  .union([z.number(), z.string()], { error: "Amount must be a number or a decimal string." })
  .transform((value, ctx) => {
    try {
      return parseAmountToMinor(value);
    } catch (err) {
      if (!(err instanceof MoneyError)) throw err;
      ctx.addIssue({ code: "custom", message: err.message });
      return z.NEVER;
    }
  });

const dateSchema = (label = "Date") =>
  z.string({ error: `${label} is required.` }).refine(isValidCalendarDate, {
    message: `${label} must be a real calendar date in YYYY-MM-DD format between ${MIN_DATE} and ${MAX_DATE}.`,
  });

const categorySchema = z
  .string({ error: "Category is required." })
  .trim()
  .min(1, "Category is required.")
  .max(100, "Category must be at most 100 characters.")
  .refine((v) => !CONTROL_CHARS.test(v), "Category must not contain control characters.");

const notesSchema = z
  .string()
  .max(500, "Notes must be at most 500 characters.")
  .refine((v) => !CONTROL_CHARS.test(v), "Notes must not contain control characters.");

const typeSchema = z.enum(["income", "expense"], {
  error: () => ({ message: "Type must be 'income' or 'expense'." }),
});

const createRecordSchema = z
  .object({
    amount: amountSchema,
    type: typeSchema,
    category: categorySchema,
    date: dateSchema(),
    notes: notesSchema.optional(),
  })
  .strict();

const updateRecordSchema = z
  .object({
    amount: amountSchema.optional(),
    type: typeSchema.optional(),
    category: categorySchema.optional(),
    date: dateSchema().optional(),
    notes: notesSchema.nullable().optional(),
    // Optimistic locking: when supplied, the update only applies to this version.
    version: z.number().int().positive().optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).some((k) => k !== "version"), {
    message: "At least one field must be provided for update.",
  });

const positiveIntString = (name, max) =>
  z
    .string()
    .regex(/^[1-9]\d{0,5}$/, `${name} must be a positive integer.`)
    .transform(Number)
    .refine((n) => n <= max, `${name} must be at most ${max}.`);

const recordQuerySchema = z
  .object({
    page: positiveIntString("page", 100000).optional(),
    limit: positiveIntString("limit", 100).optional(),
    type: typeSchema.optional(),
    category: z.string().trim().max(100).optional(),
    search: z.string().trim().max(100).optional(),
    startDate: dateSchema("startDate").optional(),
    endDate: dateSchema("endDate").optional(),
    sortBy: z.enum(["date", "amount", "created_at"]).optional(),
    sortOrder: z.enum(["asc", "desc"]).optional(),
  })
  .refine((q) => !q.startDate || !q.endDate || q.startDate <= q.endDate, {
    message: "startDate must not be after endDate.",
    path: ["startDate"],
  });

const exportQuerySchema = z
  .object({
    type: typeSchema.optional(),
    category: z.string().trim().max(100).optional(),
    startDate: dateSchema("startDate").optional(),
    endDate: dateSchema("endDate").optional(),
  })
  .strict()
  .refine((q) => !q.startDate || !q.endDate || q.startDate <= q.endDate, {
    message: "startDate must not be after endDate.",
    path: ["startDate"],
  });

const recentQuerySchema = z.object({ limit: positiveIntString("limit", 50).optional() }).strict();

const yearSchema = z
  .string()
  .regex(/^\d{4}$/, "year must be a four-digit year.")
  .transform(Number)
  .refine((y) => y >= 1900 && y <= 2100, "year must be between 1900 and 2100.");

const monthlyQuerySchema = z.object({ year: yearSchema.optional() }).strict();

const weeklyQuerySchema = z
  .object({
    year: yearSchema.optional(),
    month: z.string().regex(/^(0?[1-9]|1[0-2])$/, "month must be 1-12.").transform(Number).optional(),
  })
  .strict()
  .refine((q) => (q.year === undefined) === (q.month === undefined), {
    message: "year and month must be supplied together.",
    path: ["month"],
  });

module.exports = {
  amountSchema,
  categorySchema,
  dateSchema,
  yearSchema,
  createRecordSchema,
  updateRecordSchema,
  recordQuerySchema,
  exportQuerySchema,
  recentQuerySchema,
  monthlyQuerySchema,
  weeklyQuerySchema,
};
