import type { RequestHandler } from "express";
import type { Database } from "better-sqlite3";
import type { AuthProvider, AuthIdentity } from "../auth/types.js";
import { isApiKeyToken, projectGrants, verifyApiKey } from "../auth/apikey.js";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthIdentity;
    }
  }
}

export interface AuthMiddlewareOpts {
  provider: AuthProvider;
  db: Database;
}

// Verifies the bearer token, populates req.auth, and lazily provisions an
// `actors` row on first sight. Two paths based on the token prefix:
//
//   Bearer cv_*  → API-key path (verify hash against Firestore apiKeys;
//                  project the key's grants into SQLite so can() finds them)
//   Bearer ...   → Firebase path (verify ID token via AuthProvider; insert
//                  a human actor row)
//
// In both cases req.auth.uid identifies the actor for the rest of the daemon.
export function authMiddleware(opts: AuthMiddlewareOpts): RequestHandler {
  const { provider, db } = opts;
  const ensureHumanActor = db.prepare(
    `INSERT OR IGNORE INTO actors (actor_id, actor_type, name, agent_class, created_at)
     VALUES (?, 'human', ?, NULL, ?)`,
  );

  return async (req, res, next) => {
    const bearer = req.header("authorization");

    if (isApiKeyToken(bearer)) {
      const result = await verifyApiKey(bearer);
      if (!result) {
        res.status(401).json({ error: "unauthorized", reason: "invalid or revoked api key" });
        return;
      }
      // Project the key's declared grants into SQLite so the can() check
      // sees them. Idempotent. Also upserts the actor row's display name +
      // type from the api-key doc so the dashboard shows "Titan" instead of
      // the raw actor_id.
      projectGrants(
        db,
        result.identity.uid,
        result.grants,
        result.displayName,
        result.memberType,
      );
      req.auth = result.identity;
      next();
      return;
    }

    const identity = await provider.verifyToken(bearer);
    if (!identity) {
      res.status(401).json({ error: "unauthorized", reason: "valid bearer token required" });
      return;
    }
    ensureHumanActor.run(identity.uid, identity.email ?? identity.uid, new Date().toISOString());
    req.auth = identity;
    next();
  };
}
