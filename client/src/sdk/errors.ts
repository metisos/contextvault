// Typed error hierarchy. Every method on CVClient throws one of these
// (or returns a typed result for endpoints that don't fail predictably).
// Third-party agents and the dashboard can branch on `instanceof` for
// recovery logic, or read `error.code` / `error.status` for retry decisions.

import type { ErrorEnvelope } from "./types.js";

export class CVError extends Error {
  readonly code: string;
  readonly status: number;
  readonly reason: string;
  readonly retryable: boolean;
  readonly context?: Record<string, unknown>;
  readonly response?: ErrorEnvelope;

  constructor(opts: {
    code: string;
    status: number;
    reason: string;
    retryable?: boolean;
    context?: Record<string, unknown>;
    response?: ErrorEnvelope;
  }) {
    const msg = opts.reason || opts.code;
    super(msg);
    this.name = this.constructor.name;
    this.code = opts.code;
    this.status = opts.status;
    this.reason = opts.reason;
    this.retryable = opts.retryable ?? false;
    this.context = opts.context;
    this.response = opts.response;
  }
}

/** 401: bearer token missing, invalid, or revoked. Not retryable. */
export class CVAuthError extends CVError {}

/** 403: actor lacks the required grant. Not retryable. */
export class CVForbiddenError extends CVError {}

/** 404: artifact / version / actor / folder does not exist. Not retryable. */
export class CVNotFoundError extends CVError {}

/** 409: write conflicts with current state (URI exists, soft-deleted, etc.).
 *  Sometimes recoverable — `client.artifacts.save()` already handles the
 *  "URI exists" case via fallback to update. */
export class CVConflictError extends CVError {}

/** 412: optimistic concurrency check failed (If-Match mismatch).
 *  Recoverable by refetching the current head_version and retrying. */
export class CVPreconditionFailedError extends CVError {
  readonly currentHeadVersion?: number;
  constructor(opts: ConstructorParameters<typeof CVError>[0] & { currentHeadVersion?: number }) {
    super(opts);
    this.currentHeadVersion = opts.currentHeadVersion;
  }
}

/** 400: malformed request — missing required fields, bad URI shape, etc.
 *  Almost always a caller bug; not retryable. */
export class CVValidationError extends CVError {}

/** 5xx: daemon-side failure. Most are retryable; consult `retryable` flag. */
export class CVServerError extends CVError {}

/** Transport-level failure — fetch threw, DNS broke, connection reset.
 *  Retryable. */
export class CVNetworkError extends CVError {
  constructor(reason: string, cause?: unknown) {
    super({ code: "network_error", status: 0, reason, retryable: true });
    if (cause) (this as unknown as { cause: unknown }).cause = cause;
  }
}

/** Daemon returned 200 OK but the body didn't match the declared schema.
 *  Surfaces wire-contract drift the same way 400/500s surface payload errors. */
export class CVSchemaError extends CVError {
  readonly issues?: unknown;
  constructor(opts: { reason: string; issues?: unknown }) {
    super({ code: "schema_mismatch", status: 0, reason: opts.reason, retryable: false });
    this.issues = opts.issues;
  }
}

/** Pick the right subclass from a daemon error envelope + HTTP status. */
export function errorFromStatus(
  status: number,
  envelope: ErrorEnvelope | null,
): CVError {
  const code = envelope?.code || envelope?.error || `http_${status}`;
  const reason = envelope?.message || envelope?.reason || envelope?.error || `HTTP ${status}`;
  const retryable = envelope?.retryable ?? (status >= 500 && status < 600);
  const context = envelope?.context;
  const response = envelope ?? undefined;

  if (status === 401) return new CVAuthError({ code, status, reason, response });
  if (status === 403) return new CVForbiddenError({ code, status, reason, response });
  if (status === 404) return new CVNotFoundError({ code, status, reason, response });
  if (status === 409) return new CVConflictError({ code, status, reason, response });
  if (status === 412) {
    const ctxHead = context && typeof context.head_version === "number" ? (context.head_version as number) : undefined;
    return new CVPreconditionFailedError({
      code,
      status,
      reason,
      response,
      currentHeadVersion: ctxHead,
    });
  }
  if (status === 400 || status === 422) return new CVValidationError({ code, status, reason, response });
  if (status >= 500) return new CVServerError({ code, status, reason, retryable, response });
  return new CVError({ code, status, reason, retryable, context, response });
}
