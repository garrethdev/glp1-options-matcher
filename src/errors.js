"use strict";

class AppError extends Error {
  constructor(message, { code = "app_error", status = 500, details } = {}) {
    super(message);
    this.name = this.constructor.name;
    this.code = code;
    this.status = status;
    if (details !== undefined) this.details = details;
  }
}

/* Bad input from a caller. `details` lists every problem at once: [{ field, message }]. */
class ValidationError extends AppError {
  constructor(details) {
    super(`Invalid input: ${details.map(d => `${d.field} ${d.message}`).join("; ")}`, { code: "validation_error", status: 400, details });
  }
}

/* The data catalog itself is wrong. Thrown at load so bad rows never reach a user. */
class CatalogError extends AppError {
  constructor(details) {
    super(`Catalog invalid: ${details.slice(0, 5).join("; ")}${details.length > 5 ? ` (+${details.length - 5} more)` : ""}`, { code: "catalog_error", status: 500, details });
  }
}

/* An outside service failed. Callers catch this and fall back. */
class UpstreamError extends AppError {
  constructor(message, details) {
    super(message, { code: "upstream_error", status: 502, details });
  }
}

class NotFoundError extends AppError {
  constructor(message = "Not found") { super(message, { code: "not_found", status: 404 }); }
}

module.exports = { AppError, ValidationError, CatalogError, UpstreamError, NotFoundError };
