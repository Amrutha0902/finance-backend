/**
 * Application error with an HTTP status code.
 * Messages of 4xx errors are safe to show to clients; 5xx messages never are.
 */
class AppError extends Error {
  constructor(message, statusCode = 500, { code, details } = {}) {
    super(message);
    this.name = "AppError";
    this.statusCode = statusCode;
    this.expose = statusCode < 500;
    if (code) this.code = code;
    if (details) this.details = details;
  }
}

const badRequest   = (msg, opts) => new AppError(msg, 400, opts);
const unauthorized = (msg = "Authentication required.", opts) => new AppError(msg, 401, opts);
const forbidden    = (msg = "You do not have permission to perform this action.", opts) => new AppError(msg, 403, opts);
const notFound     = (msg = "Resource not found.", opts) => new AppError(msg, 404, opts);
const conflict     = (msg, opts) => new AppError(msg, 409, opts);
const unprocessable = (msg, opts) => new AppError(msg, 422, opts);

module.exports = { AppError, badRequest, unauthorized, forbidden, notFound, conflict, unprocessable };
