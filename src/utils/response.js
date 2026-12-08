/**
 * Sends a structured success response.
 */
function success(res, data = {}, message = "Success", statusCode = 200) {
  return res.status(statusCode).json({
    success: true,
    message,
    data,
  });
}

/**
 * Sends a structured error response. The request correlation ID is included so
 * clients can quote it when reporting a problem; no internal detail is exposed.
 */
function error(res, message = "An error occurred", statusCode = 500, errors = null) {
  const body = { success: false, message };
  if (errors) body.errors = errors;
  if (res.req && res.req.id) body.requestId = res.req.id;
  return res.status(statusCode).json(body);
}

/**
 * Sends a paginated success response.
 */
function paginated(res, data, pagination, message = "Success") {
  return res.status(200).json({
    success: true,
    message,
    data,
    pagination,
  });
}

module.exports = { success, error, paginated };
