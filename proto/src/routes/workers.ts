// Workers = unified humans + agents + operators view, workspace-scoped.
// Backed by req.storage.listActors. Online status only meaningful for
// operators (have last_seen_at via heartbeat).

import { Router } from "express";
import type { Database } from "better-sqlite3";
import type { Actor } from "../types.js";

const HEARTBEAT_TTL_MS = 90_000;
const SYSTEM_ACTOR_IDS: ReadonlySet<string> = new Set(["metisos"]);

// The provider's Actor type doesn't expose last_seen_at — only the richer
// MongoDB ActorDoc / SQLite actors row do. For now we widen the row shape
// inside this route via the storage layer's internal docs (Mongo path) or
// the SQLite path's wider shape. Both are exposed via listActors with the
// extra fields being optional on the public Actor type.
type WorkerRow = Actor & {
  description?: string | null;
  watch_pattern?: string | null;
  last_seen_at?: string | null;
  created_at?: string;
};

function isOnline(lastSeenIso: string | null | undefined): boolean {
  if (!lastSeenIso) return false;
  return Date.now() - new Date(lastSeenIso).getTime() < HEARTBEAT_TTL_MS;
}

function decorate(rows: WorkerRow[]) {
  return rows.map((a) => ({
    ...a,
    online: a.actor_type === "operator" ? isOnline(a.last_seen_at) : null,
    is_system: SYSTEM_ACTOR_IDS.has(a.actor_id),
  }));
}

export function isSystemActor(actorId: string): boolean {
  return SYSTEM_ACTOR_IDS.has(actorId);
}

function readOrgId(req: { header: (name: string) => string | undefined; query: Record<string, unknown> }): string | undefined {
  const header = req.header("x-org-id");
  if (header) return header;
  const q = req.query.org_id;
  if (typeof q === "string" && q.length > 0) return q;
  return undefined;
}

export function workersRouter(_opts: { db: Database }): Router {
  const r = Router();

  r.get("/operators", async (req, res) => {
    const orgId = readOrgId(req);
    if (!orgId) {
      // No org pinned — return empty list (back-compat: callers should now pass X-Org-Id)
      return res.json({ operators: [] });
    }
    const rows = await req.storage.listActors(orgId, { actor_type: "operator" });
    res.json({ operators: decorate(rows as WorkerRow[]) });
  });

  r.get("/agents", async (req, res) => {
    const orgId = readOrgId(req);
    if (!orgId) return res.json({ agents: [] });
    const rows = await req.storage.listActors(orgId, { actor_type: "agent" });
    // Per-agent invocation stats are a follow-up — surface zeros so the
    // dashboard doesn't crash on missing fields.
    const decorated = rows.map((a) => ({
      ...a,
      is_system: SYSTEM_ACTOR_IDS.has(a.actor_id),
      invocations_24h: 0,
      ok_24h: 0,
      avg_latency_ms: null,
    }));
    res.json({ agents: decorated });
  });

  r.get("/workers", async (req, res) => {
    const orgId = readOrgId(req);
    if (!orgId) return res.json({ workers: [] });
    const rows = await req.storage.listActors(orgId);
    res.json({ workers: decorate(rows as WorkerRow[]) });
  });

  return r;
}
