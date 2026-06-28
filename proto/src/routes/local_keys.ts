// Local-vault agent key management — the SQLite-backed counterpart to the
// cloud Next.js route /api/orgs/{id}/api-keys. Only functional when the daemon
// runs in local mode (AUTH_PROVIDER=local); in cloud/self-host-with-Firebase
// mode api keys live in Firestore and are managed by the web app instead.
//
// Mounted behind auth + org middleware, owner-only for mutations. The CLI's
// `cv agent register` / `cv agent list` hit this when the active profile is a
// local vault.

import { Router } from "express";
import { badRequest, forbidden, notImplemented } from "../lib/errors.js";
import {
  createLocalApiKey,
  listLocalApiKeys,
  revokeLocalApiKey,
  type LocalApiKeyGrant,
} from "../auth/local_apikeys.js";
import { projectGrants } from "../auth/apikey.js";
import type { Operation } from "../types.js";

function localModeEnabled(): boolean {
  return (process.env.AUTH_PROVIDER ?? "").toLowerCase() === "local";
}

function isOwner(req: Parameters<Parameters<Router["get"]>[1]>[0]): boolean {
  return req.org!.userId === req.auth!.uid;
}

export function localKeysRouter(): Router {
  const r = Router();

  // GET /local-keys → list keys in the workspace.
  r.get("/", async (req, res) => {
    if (!localModeEnabled()) return notImplemented(res, "local key store only available in local mode");
    const orgId = req.org!.id;
    const keys = listLocalApiKeys(orgId).map((k) => ({
      id: k.id,
      actor_id: k.actor_id,
      name: k.name ?? k.actor_id,
      member_type: k.member_type,
      prefix: k.prefix ?? "",
      grants: k.grants,
      revoked: k.revoked,
      created_at: k.created_at,
      last_used_at: k.last_used_at ?? undefined,
    }));
    res.json({ apiKeys: keys });
  });

  // POST /local-keys { name, actor_id, member_type, grants } → mint a key.
  r.post("/", async (req, res) => {
    if (!localModeEnabled()) return notImplemented(res, "local key store only available in local mode");
    const orgId = req.org!.id;
    if (!isOwner(req)) return forbidden(res, "only the workspace owner can create API keys");

    const body = req.body ?? {};
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const actorId = typeof body.actor_id === "string" ? body.actor_id.trim() : "";
    if (!name || !actorId) return badRequest(res, "name and actor_id required");
    const memberType: "agent" | "operator" = body.member_type === "operator" ? "operator" : "agent";

    const rawGrants = Array.isArray(body.grants) ? body.grants : [];
    const grants: LocalApiKeyGrant[] = rawGrants
      .filter((g: unknown): g is { op: string; pattern: string } =>
        !!g && typeof (g as { op?: unknown }).op === "string" && typeof (g as { pattern?: unknown }).pattern === "string")
      .map((g: { op: string; pattern: string }) => ({ op: g.op as Operation, pattern: g.pattern }));
    if (grants.length === 0) {
      grants.push(
        { op: "read", pattern: `ctx://${orgId}/**` },
        { op: "write", pattern: `ctx://${orgId}/**` },
      );
    }

    const { raw, keyId } = createLocalApiKey({
      workspaceId: orgId, actorId, name, memberType, grants,
    });

    // Project immediately so the actor row + (downgraded) grants exist before
    // the agent's first request — mirrors the cloud projection-on-auth path.
    try {
      await projectGrants(req.storage, orgId, actorId, grants, name, memberType);
    } catch (e) {
      console.warn(`[local-keys] projectGrants failed:`, (e as Error).message);
    }

    res.status(201).json({
      apiKey: {
        id: keyId, actor_id: actorId, name, member_type: memberType,
        prefix: raw.slice(0, 12), grants, revoked: false,
        created_at: new Date().toISOString(),
      },
      raw_token: raw,
    });
  });

  // DELETE /local-keys/:id → revoke.
  r.delete("/:id", async (req, res) => {
    if (!localModeEnabled()) return notImplemented(res, "local key store only available in local mode");
    if (!isOwner(req)) return forbidden(res, "only the workspace owner can revoke API keys");
    revokeLocalApiKey(req.org!.id, req.params.id);
    res.json({ ok: true, id: req.params.id });
  });

  return r;
}
