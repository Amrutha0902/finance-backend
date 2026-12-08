const { z } = require("zod");
const { LOGIN_MAX_LENGTH } = require("../utils/password");

const ROLE_VALUES = ["admin", "analyst", "viewer"];
const NO_CONTROL_CHARS = /^[^\u0000-\u001f\u007f]*$/;

/** E-mail addresses are trimmed and lower-cased before validation and storage. */
const emailSchema = z
  .string({ error: "Email is required." })
  .trim()
  .toLowerCase()
  .max(254, "Email is too long.")
  .pipe(z.email("Invalid email address."));

const nameSchema = z
  .string({ error: "Name is required." })
  .trim()
  .min(2, "Name must be at least 2 characters.")
  .max(100)
  .regex(NO_CONTROL_CHARS, "Name must not contain control characters.");

// Full password policy (length, bcrypt byte limit, common passwords, personal
// data) is enforced in the service layer, where e-mail and name are known.
const newPasswordSchema = z.string({ error: "Password is required." }).min(1, "Password is required.").max(256);

const roleSchema = z.enum(ROLE_VALUES, {
  error: () => ({ message: "Role must be admin, analyst, or viewer." }),
});

// One-time tokens are 32 random bytes encoded as base64url (43 characters).
const oneTimeTokenSchema = z.string({ error: "Token is required." }).regex(/^[A-Za-z0-9_-]{43}$/, "Token is malformed.");

/**
 * Registration requires an invitation issued by an administrator.
 * The e-mail address and role come from the invitation, not from the request.
 */
const registerSchema = z.object({
  invitationToken: oneTimeTokenSchema,
  name:            nameSchema,
  password:        newPasswordSchema,
}).strict();

const passwordResetSchema = z.object({
  token:       oneTimeTokenSchema,
  newPassword: newPasswordSchema,
}).strict();

const createInvitationSchema = z.object({
  email: emailSchema,
  role:  roleSchema,
}).strict();

const invitationQuerySchema = z.object({
  status: z.enum(["pending", "accepted", "revoked", "expired"]).optional(),
}).strict();

const loginSchema = z.object({
  email:    emailSchema,
  password: z.string({ error: "Password is required." }).min(1, "Password is required.").max(LOGIN_MAX_LENGTH),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, "Current password is required.").max(LOGIN_MAX_LENGTH),
  newPassword:     newPasswordSchema,
}).strict();

const logoutQuerySchema = z.object({
  all: z.enum(["true", "false"]).optional(),
}).strict();

/**
 * Admin-only user creation — role is explicitly required.
 */
const createUserSchema = z.object({
  name:     nameSchema,
  email:    emailSchema,
  password: newPasswordSchema,
  role:     roleSchema,
});

const updateUserSchema = z
  .object({
    name:   nameSchema.optional(),
    role:   z.enum(ROLE_VALUES).optional(),
    status: z.enum(["active", "inactive"]).optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one field must be provided for update.",
  });

const userQuerySchema = z.object({
  page:   z.string().regex(/^\d{1,6}$/, "page must be a positive integer.").optional(),
  limit:  z.string().regex(/^\d{1,3}$/, "limit must be an integer between 1 and 100.").optional(),
  search: z.string().max(100).optional(),
  role:   z.enum(ROLE_VALUES).optional(),
  status: z.enum(["active", "inactive"]).optional(),
});

module.exports = {
  emailSchema,
  registerSchema,
  passwordResetSchema,
  createInvitationSchema,
  invitationQuerySchema,
  loginSchema,
  changePasswordSchema,
  logoutQuerySchema,
  createUserSchema,
  updateUserSchema,
  userQuerySchema,
};
