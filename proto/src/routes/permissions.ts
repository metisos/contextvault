import { Router } from "express";
import type { Database } from "better-sqlite3";
import type { Operation } from "../types.js";
import { badRequest, conflict, errorResponse, notFound } from "../lib/errors.js";

function workspaceFrom(req: { query: { org_id?: unknown }; header(name: string): string | undefined }): string | null {
  const fromQ = req.query.org_id ? String(req.query.org_id) : undefined;
  return fromQ ?? req.header("x-org-id") ?? null;
}

export function permissionsRouter(_opts: { db: Database }): Router {
  const r = Router();

  // Create a grant. Either actor_id or agent_class must be supplied; org_id
  // required (we're multi-tenant now — grants are per-workspace).
  r.post("/", async (req, res) => {
    const { actor_id, agent_class, artifact_pattern, operations, org_id } = req.body ?? {};
    if (!artifact_pattern || !operations) {
      return badRequest(res, "artifact_pattern and operations required");
    }
    if (!actor_id && !agent_class) {
      return badRequest(res, "actor_id or agent_class required");
    }
    if (!org_id) {
      return badRequest(res, "org_id required (grants are workspace-scoped)");
    }
    if (!String(artifact_pattern).startsWith(`ctx://${org_id}/`)) {
      return errorResponse(res, {
        code: "uri_org_mismatch",
        message: `artifact_pattern must start with ctx://${org_id}/`,
        status: 400,
        context: { org_id, artifact_pattern },
      });
    }
    const ops = Array.isArray(operations) ? operations : [operations];
    const grant = await req.storage.createGrant(org_id, {
      actor_id: actor_id ?? null,
      agent_class: agent_class ?? null,
      artifact_pattern,
      operations: ops as Operation[],
    });
    res.status(201).json({ grant_id: grant.id });
  });

  // List grants. Requires org_id.
  r.get("/", async (req, res) => {
    const orgId = workspaceFrom(req) ?? (req.query.org_id ? String(req.query.org_id) : null);
    if (!orgId) return badRequest(res, "org_id required");
    const actor_id = req.query.actor_id ? String(req.query.actor_id) : undefined;
    const agent_class = req.query.agent_class ? String(req.query.agent_class) : undefined;
    const grants = await req.storage.listGrants(orgId, { actor_id, agent_class });
    res.json({ grants });
  });

  // Revoke a grant. Owner-lockout guard refuses to drop a uid-keyed ctx://{ws}/** grant.
  r.delete("/:id", async (req, res) => {
    const orgId = workspaceFrom(req);
    if (!orgId) return badRequest(res, "X-Org-Id required");
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) return badRequest(res, "id must be a number");
    const grants = await req.storage.listGrants(orgId);
    const grant = grants.find((g) => g.id === id);
    if (!grant) return notFound(res);

    const ownerLockoutMatch = grant.artifact_pattern.match(/^ctx:\/\/([^/]+)\/\*\*$/);
    if (ownerLockoutMatch && grant.actor_id) {
      return conflict(
        res,
        "refusing to revoke a workspace-wide grant via this endpoint — narrow the grant first or rotate the actor.",
        { grant_id: grant.id, code: "owner_grant_protected" },
      );
    }

    await req.storage.deleteGrant(orgId, id);
    res.json({ ok: true, removed_id: id });
  });

  // Effective artifacts an actor can {read|write}. Walks artifacts via the
  // provider, runs can() on each. Cheap on workspaces of any reasonable size.
  r.get("/effective", async (req, res) => {
    const actorId = String(req.query.actor_id ?? "");
    const orgId = String(req.query.org_id ?? "");
    const opQ = req.query.op ? String(req.query.op) : "read";
    const op = (opQ === "write" ? "write" : "read") as Operation;
    if (!actorId || !orgId) return badRequest(res, "actor_id and org_id required");
    const limit = Math.min(Math.max(1, Number(req.query.limit ?? 200)), 1000);

    const artifacts = await req.storage.listArtifacts(orgId, { limit: 1000, includeDeleted: false });
    const matched: Array<{ uri: string; name: string }> = [];
    for (const a of artifacts) {
      const r = await req.storage.can(orgId, actorId, a.uri, op);
      if (r.allowed) matched.push({ uri: a.uri, name: a.name });
    }
    res.json({
      actor_id: actorId,
      org_id: orgId,
      op,
      total_artifacts: artifacts.length,
      matched: matched.length,
      sample: matched.slice(0, limit),
    });
  });

  r.get("/explain", async (req, res) => {
    const orgId = workspaceFrom(req) ?? (req.query.org_id ? String(req.query.org_id) : null);
    if (!orgId) return badRequest(res, "org_id required");
    const actor_id = String(req.query.actor_id ?? "");
    const uri = String(req.query.uri ?? "");
    const op = String(req.query.op ?? "");
    if (!actor_id || !uri || !op) return badRequest(res, "actor_id, uri, op required");
    const decision = await req.storage.can(orgId, actor_id, uri, op as Operation);
    res.json({
      allowed: decision.allowed,
      reason: decision.reason,
      grant_id: decision.grant_id ?? null,
    });
  });

  return r;
}
