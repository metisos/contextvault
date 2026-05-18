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
  /** Legacy/optional; auth path now uses req.storage exclusively. */
  db?: Database;
}

// Verifies the bearer token and populates req.auth. Token prefix forks:
//
//   Bearer cv_*  → API-key path (verify hash against Firestore apiKeys;
//                  project the key's grants into req.storage so can() finds them)
//   Bearer ...   → Firebase path (verify ID token via AuthProvider)
//
// In both cases req.auth.uid identifies the actor for the rest of the daemon.
// Human-actor bootstrap is deferred to the org middleware (which knows the
// workspace) — actors are workspace-scoped in the multi-tenant model.
export function authMiddleware(opts: AuthMiddlewareOpts): RequestHandler {
  const { provider } = opts;

  return async (req, res, next) => {
    const bearer = req.header("authorization");

    if (isApiKeyToken(bearer)) {
      const result = await verifyApiKey(bearer);
      if (!result) {
        res.status(401).json({ error: "unauthorized", reason: "invalid or revoked api key" });
        return;
      }
      // Project the key's grants into the storage layer so can() sees them.
      // Idempotent. orgId is known at this point — api keys are bound to a
      // workspace at creation time.
      if (result.identity.orgId) {
        try {
          await projectGrants(
            req.storage,
            result.identity.orgId,
            result.identity.uid,
            result.grants,
            result.displayName,
            result.memberType,
          );
        } catch (e) {
          console.warn(`[auth] projectGrants failed:`, (e as Error).message);
        }
      }
      req.auth = result.identity;
      next();
      return;
    }

    const identity = await provider.verifyToken(bearer);
    if (!identity) {
      res.status(401).json({ error: "unauthorized", reason: "valid bearer token required" });
      return;
    }
    req.auth = identity;
    next();
  };
}
