import type { RequestHandler } from "express";
import type { Database } from "better-sqlite3";
import type { Org, OrgProvider } from "../org/types.js";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      org?: Org;
    }
  }
}

export interface OrgMiddlewareOpts {
  provider: OrgProvider;
  /**
   * SQLite connection. When provided, the middleware ensures workspace owners
   * have an implicit `read,write` grant on `ctx://{org_id}/**` so they can
   * actually use their own workspace without an admin first calling /permissions.
   * Idempotent: uses INSERT OR IGNORE.
   */
  db?: Database;
  /**
   * Fallback org id when the request omits ?org_id= and the caller has no
   * own org. Typically RCOM_DEMO_ORG_ID. If undefined and the caller has no
   * own org, the middleware 400s — the dashboard always picks an org explicitly.
   */
  defaultOrgId?: string;
  /**
   * Curator uid that may write to demo orgs. Set via RCOM_DEMO_CURATOR_UID
   * for the seed/maintenance flow. Other actors get 403 on writes to demo orgs.
   */
  demoCuratorUid?: string;
}

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function orgMiddleware(opts: OrgMiddlewareOpts): RequestHandler {
  const { provider, db, defaultOrgId, demoCuratorUid } = opts;

  // Idempotent grant upsert. Used in three places:
  //   - workspace owner gets read+write on ctx://{org_id}/**
  //   - demo curator gets the same on demo orgs (so seeding scripts work)
  //   - any auth user visiting a demo org gets a 'read'-only grant so the
  //     artifact-level `can()` check returns true for everything in the demo
  // Without #3, demo readers would see "0 artifacts" — middleware lets the
  // request through, but every artifact gets filtered by the permission check.
  const ensureGrant = (uid: string, orgId: string, ops: "read,write" | "read") => {
    if (!db) return;
    const pattern = `ctx://${orgId}/**`;
    try {
      // The grants table has no UNIQUE constraint, so we explicit-check first
      // to avoid duplicate rows accumulating on every request.
      const existing = db
        .prepare(
          `SELECT id FROM grants
           WHERE actor_id = ? AND artifact_pattern = ? AND operations = ?`,
        )
        .get(uid, pattern, ops);
      if (existing) return;
      db.prepare(
        `INSERT INTO grants (actor_id, agent_class, artifact_pattern, operations, created_at)
         VALUES (?, NULL, ?, ?, ?)`,
      ).run(uid, pattern, ops, new Date().toISOString());
    } catch (e) {
      // Don't fail the request if the upsert hits an integrity issue;
      // surface for debugging but let the explicit `can` check decide.
      console.warn(`[org-middleware] ensureGrant failed:`, e);
    }
  };

  return async (req, res, next) => {
    const uid = req.auth?.uid;
    if (!uid) {
      // Defensive: auth middleware should have run first.
      res.status(401).json({ error: "unauthorized", reason: "auth middleware did not run" });
      return;
    }

    let orgId = (req.query.org_id as string | undefined) ?? req.header("x-org-id") ?? undefined;

    if (!orgId) {
      // Caller didn't pin an org: pick their own first, fall back to defaultOrgId.
      const orgs = await provider.getOrgsForUser(uid);
      const own = orgs.find((o) => o.userId === uid);
      orgId = own?.id ?? defaultOrgId;
      if (!orgId) {
        res.status(400).json({
          error: "org_required",
          reason: "no org_id supplied and the user has no orgs and no default is configured",
        });
        return;
      }
    }

    const org = await provider.getOrg(orgId);
    if (!org) {
      res.status(404).json({ error: "org_not_found", reason: orgId });
      return;
    }

    const member = await provider.isMember(uid, orgId);
    if (!member) {
      res.status(403).json({ error: "forbidden", reason: "not a member of this org" });
      return;
    }

    if (org.isDemo && WRITE_METHODS.has(req.method) && uid !== demoCuratorUid) {
      res.status(403).json({
        error: "demo_readonly",
        reason: "demo orgs are read-only — create your own org to make changes",
      });
      return;
    }

    // Every HUMAN workspace member gets implicit read+write on ctx://{org}/**;
    // every demo browser gets implicit read. API-key authenticated requests
    // get their grants from the apiKey doc (projected by the auth middleware)
    // and we deliberately skip the auto-grant so headless agents stay scoped
    // to exactly what they were issued.
    const isApiKey = req.auth?.kind === "api_key";
    if (isApiKey) {
      // API keys: ensure the request's orgId matches the orgId the key was
      // bound to. Cross-org token reuse would be a privilege escalation.
      if (req.auth?.orgId && req.auth.orgId !== orgId) {
        res.status(403).json({
          error: "forbidden",
          reason: "api key is not authorized for this workspace",
        });
        return;
      }
    } else if (!org.isDemo) {
      const role = await provider.getMemberRole(uid, orgId);
      if (role) {
        ensureGrant(uid, orgId, "read,write");
      }
    } else if (uid === demoCuratorUid) {
      ensureGrant(uid, orgId, "read,write");
    } else {
      ensureGrant(uid, orgId, "read");
    }

    req.org = org;
    next();
  };
}

/**
 * Validate that a `ctx://{orgId}/...` URI in a request body matches the
 * authenticated org. Routes call this for every URI they accept. Centralized
 * so we never trust the body's URI prefix without a check.
 */
export function uriBelongsToOrg(uri: string, orgId: string): boolean {
  if (!uri.startsWith("ctx://")) return false;
  const rest = uri.slice("ctx://".length);
  const slash = rest.indexOf("/");
  if (slash <= 0) return false;
  return rest.slice(0, slash) === orgId;
}
