'use strict';

class ApiError extends Error {
  constructor(status, code, message, extra) {
    super(message);
    this.status = status;
    this.code = code || 'ERROR';
    this.extra = extra;
  }
}

function badRequest(message, extra) {
  return new ApiError(400, 'BAD_REQUEST', message, extra);
}

function forbidden(message, code) {
  return new ApiError(403, code || 'FORBIDDEN', message);
}

function notFound(message) {
  return new ApiError(404, 'NOT_FOUND', message);
}

function conflict(message, extra) {
  return new ApiError(409, 'CONFLICT', message, extra);
}

module.exports = { ApiError, badRequest, forbidden, notFound, conflict };
