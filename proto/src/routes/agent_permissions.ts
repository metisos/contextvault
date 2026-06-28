// Agent permissions editor — read + update a single agent/operator's
// capabilities (create / revise-own / revise-any / delete / move + read scope).
//
// Mounted behind auth + org middleware, so req.org (with the owner uid) and
// req.storage are both available. Owner-only on PATCH.
//
// Durable store:
//   - cloud / self-host-with-Firebase: the Firestore apiKey doc's grants[]
//     (updateApiKeyGrantsByActor) — survives the 60s projection cache.
//   - local mode (AUTH_PROVIDER=local): the SQLite api_keys table (Phase 2).
// In BOTH cases we also replaceActorGrants() so the change is live immediately.

import { Router } from "express";
import { badRequest, forbidden, notFound } from "../lib/errors.js";
import {
  opsToCapabilities,
  capabilitiesToOps,
  type AgentCapabilities,
} from "../permissions_policy.js";
import { updateLocalApiKeyGrantsByActor } from "../auth/local_apikeys.js";
import { loadCloudPlugin } from "../cloud_plugin.js";

export function agentPermissionsRouter(): Router {
  const r = Router();

  // GET /agent-permissions/:actorId → current capabilities.
  r.get("/:actorId", async (req, res) => {
    const orgId = req.org!.id;
    const actorId = req.params.actorId;
    const actor = await req.storage.getActor(orgId, actorId);
    if (!actor) return notFound(res, "actor");
    const grants = await req.storage.listGrants(orgId, { actor_id: actorId });
    const ops = grants.flatMap((g) => g.operations);
    const pattern = grants[0]?.artifact_pattern ?? `ctx://${orgId}/**`;
    res.json({
      actor_id: actorId,
      name: actor.name,
      actor_type: actor.actor_type,
      pattern,
      capabilities: opsToCapabilities(ops),
    });
  });

  // PATCH /agent-permissions/:actorId  { capabilities, pattern? } → owner-only.
  r.patch("/:actorId", async (req, res) => {
    const orgId = req.org!.id;
    const uid = req.auth!.uid;
    const actorId = req.params.actorId;

    if (req.org!.userId !== uid) {
      return forbidden(res, "only the workspace owner can edit agent permissions");
    }
    const actor = await req.storage.getActor(orgId, actorId);
    if (!actor) return notFound(res, "actor");
    if (actor.actor_type === "human") {
      return badRequest(res, "permissions editing is for agents/operators, not human members");
    }

    const body = req.body ?? {};
    const caps = body.capabilities as Partial<AgentCapabilities> | undefined;
    if (!caps || typeof caps !== "object") {
      return badRequest(res, "capabilities object required");
    }
    const full: AgentCapabilities = {
      read: !!caps.read,
      create: !!caps.create,
      update_own: !!caps.update_own,
      update_any: !!caps.update_any,
      delete: !!caps.delete,
      move: !!caps.move,
    };
    const pattern =
      typeof body.pattern === "string" && body.pattern ? body.pattern : `ctx://${orgId}/**`;
    if (!pattern.startsWith(`ctx://${orgId}/`)) {
      return badRequest(res, `pattern must start with ctx://${orgId}/`);
    }
    const ops = capabilitiesToOps(full);

    // 1) Live projection — effective immediately for the next request.
    await req.storage.replaceActorGrants(orgId, actorId, ops.length ? [{ pattern, ops }] : []);

    // 2) Durable store — so the change survives the next grant projection.
    const grantDocs = ops.map((op) => ({ op, pattern }));
    try {
      if (process.env.AUTH_PROVIDER === "local") {
        updateLocalApiKeyGrantsByActor(orgId, actorId, grantDocs);
      } else {
        const cloud = await loadCloudPlugin();
        await cloud.updateApiKeyGrantsByActor?.(orgId, actorId, grantDocs);
      }
    } catch (e) {
      console.warn(`[agent-permissions] durable grant update failed:`, (e as Error).message);
    }

    res.json({ actor_id: actorId, pattern, capabilities: opsToCapabilities(ops) });
  });

  return r;
}
