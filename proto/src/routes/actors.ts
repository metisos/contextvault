import { Router } from "express";
import type { Database } from "better-sqlite3";
import { badRequest, conflict, notFound } from "../lib/errors.js";
import type { Actor } from "../types.js";

const ACTOR_TYPES = new Set(["human", "agent", "operator"]);

// Actors are workspace-scoped in the multi-tenant model. These endpoints
// require X-Org-Id (or ?org_id=) — the dashboard always provides one.
function workspaceFrom(req: { query: { org_id?: unknown }; header(name: string): string | undefined }): string | null {
  const fromQ = req.query.org_id ? String(req.query.org_id) : undefined;
  return fromQ ?? req.header("x-org-id") ?? null;
}

export function actorsRouter(_opts: { db: Database }): Router {
  const r = Router();

  r.post("/", async (req, res) => {
    const orgId = workspaceFrom(req);
    if (!orgId) return badRequest(res, "X-Org-Id header (or ?org_id=) required");
    const { actor_id, actor_type, name, agent_class, watch_pattern } = req.body ?? {};
    if (!actor_id || !actor_type || !name) {
      return badRequest(res, "actor_id, actor_type, name required");
    }
    if (!ACTOR_TYPES.has(actor_type)) {
      return badRequest(res, "actor_type must be human, agent, or operator");
    }
    if (actor_type === "agent" && !agent_class) {
      return badRequest(res, "agent_class required for agent actors");
    }
    if (actor_type === "operator" && !watch_pattern) {
      return badRequest(res, "watch_pattern required for operator actors");
    }
    const existing = await req.storage.getActor(orgId, actor_id);
    if (existing) return conflict(res, "actor already exists");
    const actor: Actor = {
      actor_id,
      actor_type,
      name,
      agent_class: agent_class ?? null,
    };
    await req.storage.upsertActor(orgId, actor);
    res.status(201).json(actor);
  });

  r.get("/", async (req, res) => {
    const orgId = workspaceFrom(req);
    if (!orgId) return badRequest(res, "X-Org-Id header (or ?org_id=) required");
    const actors = await req.storage.listActors(orgId);
    res.json({ actors });
  });

  r.post("/:actor_id/heartbeat", async (req, res) => {
    const orgId = workspaceFrom(req);
    if (!orgId) return badRequest(res, "X-Org-Id header (or ?org_id=) required");
    const id = req.params.actor_id;
    const actor = await req.storage.getActor(orgId, id);
    if (!actor) return notFound(res);
    if (actor.actor_type !== "operator") {
      return badRequest(res, "heartbeat is only for operators");
    }
    await req.storage.heartbeatActor(orgId, id);
    res.json({ actor_id: id, last_seen_at: new Date().toISOString() });
  });

  r.get("/:actor_id", async (req, res) => {
    const orgId = workspaceFrom(req);
    if (!orgId) return badRequest(res, "X-Org-Id header (or ?org_id=) required");
    const actor = await req.storage.getActor(orgId, req.params.actor_id);
    if (!actor) return notFound(res);
    res.json(actor);
  });

  return r;
}
