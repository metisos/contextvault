// Error envelope helper. Every daemon route returns errors in this shape:
//
//   {
//     "error":     "<machine_code>",   // legacy field — preserved for back-compat
//     "code":      "<machine_code>",   // canonical machine-readable code
//     "message":   "<human reason>",   // single-line explanation
//     "reason":    "<human reason>",   // legacy field — same as message
//     "status":    409,
//     "retryable": false,
//     "context":   { ... optional structured details ... }
//   }
//
// Both `error` and `reason` are kept for older clients; new code reads
// `code` and `message`. `retryable` is computed once at the call site so
// clients don't have to encode the 4xx/5xx → retry mapping themselves.

import type { Response } from "express";

type RetryHint = boolean | "auto";

export interface ErrorEnvelopeOptions {
  code: string;
  message: string;
  status: number;
  retryable?: RetryHint;
  context?: Record<string, unknown>;
}

/** Resolve a RetryHint to a boolean. `auto` defaults to true for 5xx,
 *  408 Request Timeout, and 429 Too Many Requests; false otherwise. */
function resolveRetryable(status: number, hint: RetryHint | undefined): boolean {
  if (hint === true) return true;
  if (hint === false) return false;
  // auto / undefined
  if (status >= 500 && status < 600) return true;
  if (status === 408 || status === 429) return true;
  return false;
}

/** Write a unified error envelope to the response. Returns the Response
 *  so route handlers can `return errorResponse(res, ...)` to short-circuit. */
export function errorResponse(
  res: Response,
  opts: ErrorEnvelopeOptions,
): Response {
  const retryable = resolveRetryable(opts.status, opts.retryable);
  return res.status(opts.status).json({
    error: opts.code,
    reason: opts.message,
    code: opts.code,
    message: opts.message,
    status: opts.status,
    retryable,
    ...(opts.context !== undefined ? { context: opts.context } : {}),
  });
}

// ─── Convenience shortcuts for the most common cases ──────────────────────

export const badRequest = (res: Response, message: string, context?: Record<string, unknown>) =>
  errorResponse(res, { code: "bad_request", message, status: 400, context });

export const unauthorized = (res: Response, message = "valid bearer token required") =>
  errorResponse(res, { code: "unauthorized", message, status: 401 });

export const forbidden = (res: Response, message: string, context?: Record<string, unknown>) =>
  errorResponse(res, { code: "forbidden", message, status: 403, context });

export const notFound = (res: Response, message = "not found", context?: Record<string, unknown>) =>
  errorResponse(res, { code: "not_found", message, status: 404, context });

export const conflict = (res: Response, message: string, context?: Record<string, unknown>) =>
  errorResponse(res, { code: "conflict", message, status: 409, context });

export const preconditionFailed = (res: Response, message: string, context?: Record<string, unknown>) =>
  errorResponse(res, { code: "precondition_failed", message, status: 412, context });

export const serverError = (res: Response, message: string, context?: Record<string, unknown>) =>
  errorResponse(res, { code: "internal_error", message, status: 500, context });

export const notImplemented = (res: Response, message = "not implemented") =>
  errorResponse(res, { code: "not_implemented", message, status: 501 });
