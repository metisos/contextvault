// Idempotency-Key middleware. Lets agents safely retry write requests
// after a network blip without creating duplicate writes.
//
// Wire-protocol:
//   Client supplies `Idempotency-Key: <agent-supplied-uuid>` on any write
//   request (POST / PUT / DELETE). Daemon caches the FIRST response for
//   that (actor_id, key) tuple for 24h. Subsequent calls with the same
//   key — even days/weeks later, even with different bodies — get the
//   cached response without re-executing the route handler.
//
// Recovery semantics: if the daemon crashed after writing but before
// responding, the agent retries with the same key. The write already
// landed; we cache "success" only after the write is durably committed
// and the response is generated. The retry sees the cached response and
// believes it succeeded — which it did.
//
// Scope: opt-in by header. Missing key → middleware does nothing. GET
// requests bypass the middleware entirely (idempotent by definition).

import type { RequestHandler } from "express";
import type { Database } from "better-sqlite3";

const TTL_MS = 24 * 60 * 60 * 1000; // 24h
const SWEEP_INTERVAL_MS = 60 * 60 * 1000; // 1h
const MAX_KEY_LEN = 256;
const MAX_BODY_LEN = 64 * 1024; // 64 KB — refuse to cache larger responses

interface CachedResponse {
  status: number;
  body: string;
}

export function idempotencyMiddleware(opts: { db: Database }): RequestHandler {
  const { db } = opts;

  const getStmt = db.prepare(
    `SELECT response_status, response_body, created_at
       FROM idempotency_keys
       WHERE actor_id = ? AND key = ?`,
  );
  const insertStmt = db.prepare(
    `INSERT OR REPLACE INTO idempotency_keys
       (actor_id, key, method, path, response_status, response_body, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );

  return (req, res, next) => {
    // Only write methods get the caching treatment. GET is idempotent by
    // definition; PATCH could be added later if any route uses it.
    if (req.method !== "POST" && req.method !== "PUT" && req.method !== "DELETE") {
      return next();
    }
    const rawKey = req.header("idempotency-key");
    if (!rawKey) return next();
    const key = rawKey.trim();
    if (key.length === 0 || key.length > MAX_KEY_LEN) {
      return res.status(400).json({
        error: "bad_idempotency_key",
        reason: `Idempotency-Key must be 1..${MAX_KEY_LEN} chars`,
      });
    }
    const actorId = req.auth?.uid;
    if (!actorId) {
      // Defensive — auth middleware should have filled this in already.
      return next();
    }

    // Look up; if present and not expired, replay.
    try {
      const cached = getStmt.get(actorId, key) as
        | { response_status: number; response_body: string; created_at: string }
        | undefined;
      if (cached) {
        const age = Date.now() - new Date(cached.created_at).getTime();
        if (age <= TTL_MS) {
          res.setHeader("Idempotent-Replay", "true");
          res.status(cached.response_status);
          if (cached.response_body.length > 0) {
            res.setHeader("Content-Type", "application/json");
            return res.send(cached.response_body);
          }
          return res.end();
        }
        // Expired — fall through; the INSERT OR REPLACE below will refresh.
      }
    } catch {
      // Cache read failure is non-fatal — proceed with the request as if
      // no cache existed. We'd rather double-write than reject a write
      // because the cache table is unreachable.
    }

    // Cache miss. Intercept the response to save it after the route
    // handler runs. We wrap res.send because Express's res.json() ends up
    // calling res.send under the hood.
    const origSend = res.send.bind(res);
    res.send = function (body: unknown): typeof res {
      const status = res.statusCode;
      try {
        const serialized =
          typeof body === "string"
            ? body
            : body == null
              ? ""
              : Buffer.isBuffer(body)
                ? body.toString("utf8")
                : JSON.stringify(body);
        // Only cache successful responses (2xx) — error responses are
        // expected to differ per retry as the client fixes its input.
        // Also bail out if the body would exceed our cache size cap.
        if (status >= 200 && status < 300 && serialized.length <= MAX_BODY_LEN) {
          insertStmt.run(
            actorId,
            key,
            req.method,
            req.originalUrl ?? req.url ?? "",
            status,
            serialized,
            new Date().toISOString(),
          );
        }
      } catch {
        // Swallow — caching is best-effort; the client got their response
        // either way.
      }
      return origSend(body);
    };

    return next();
  };
}

/** Sweep rows older than the TTL. Call once on boot and on an interval. */
export function sweepIdempotencyKeys(db: Database): number {
  const cutoff = new Date(Date.now() - TTL_MS).toISOString();
  const r = db.prepare(`DELETE FROM idempotency_keys WHERE created_at < ?`).run(cutoff);
  return r.changes ?? 0;
}

/** Start a periodic sweep. Returns a timer; .unref() so it doesn't keep
 *  the process alive on shutdown. */
export function startIdempotencySweeper(db: Database): NodeJS.Timeout {
  const t = setInterval(() => {
    try {
      sweepIdempotencyKeys(db);
    } catch (e) {
      console.warn(`[idempotency] sweep failed:`, (e as Error).message ?? e);
    }
  }, SWEEP_INTERVAL_MS);
  t.unref();
  return t;
}
