import { Router } from "express";
import type { Database } from "better-sqlite3";

// "Workers" = the unified humans + agents + operators view the dashboard
// renders with TYPE chips. Actors are global to the daemon (no org column);
// the dashboard filters/annotates per-org client-side.
//
// Online semantics: only operators have `last_seen_at`; an operator counts
// as online if it has heartbeat'd within HEARTBEAT_TTL_MS. Humans/agents
// have no online concept here.

const HEARTBEAT_TTL_MS = 90_000;
const ACTOR_COLUMNS = "actor_id, actor_type, name, agent_class, description, watch_pattern, last_seen_at, created_at";

// Built-in actors managed by the daemon (chat assistant, scanners, etc.).
// Their grants are auto-provisioned per workspace by the system, so the
// admin UI surfaces them with a "system" badge and disables revoke to
// prevent accidental lockouts.
const SYSTEM_ACTOR_IDS: ReadonlySet<string> = new Set(["metisos"]);

interface ActorRow {
  actor_id: string;
  actor_type: string;
  name: string;
  agent_class: string | null;
  description: string | null;
  watch_pattern: string | null;
  last_seen_at: string | null;
  created_at: string;
}

function isOnline(lastSeenIso: string | null): boolean {
  if (!lastSeenIso) return false;
  return Date.now() - new Date(lastSeenIso).getTime() < HEARTBEAT_TTL_MS;
}

function decorate(rows: ActorRow[]) {
  return rows.map((a) => ({
    ...a,
    online: a.actor_type === "operator" ? isOnline(a.last_seen_at) : null,
    is_system: SYSTEM_ACTOR_IDS.has(a.actor_id),
  }));
}

export function isSystemActor(actorId: string): boolean {
  return SYSTEM_ACTOR_IDS.has(actorId);
}

// Build the WHERE clause that scopes actors to a given org. An actor is "in"
// an org if it has any grant or provenance entry on ctx://{orgId}/%. System
// actors (metisos) are auto-granted per workspace by the chat route, so they
// fall through this filter naturally — no special-casing needed.
//
// When no org_id is supplied we return ALL actors (back-compat for callers
// that aren't org-scoped, e.g. internal tooling).
function orgScopedActorIds(db: Database, orgId: string): Set<string> {
  const pat = `ctx://${orgId}/%`;
  const rows = db
    .prepare(
      `SELECT DISTINCT actor_id FROM (
         SELECT actor_id FROM grants
           WHERE actor_id IS NOT NULL AND artifact_pattern LIKE ?
         UNION
         SELECT actor_id FROM provenance
           WHERE artifact_uri LIKE ?
       )`,
    )
    .all(pat, pat) as Array<{ actor_id: string }>;
  return new Set(rows.map((r) => r.actor_id));
}

function maybeFilterByOrg<T extends ActorRow>(
  db: Database,
  rows: T[],
  orgId: string | undefined,
): T[] {
  if (!orgId) return rows;
  const allowed = orgScopedActorIds(db, orgId);
  return rows.filter((a) => allowed.has(a.actor_id));
}

function readOrgId(req: { header: (name: string) => string | undefined; query: Record<string, unknown> }): string | undefined {
  const header = req.header("x-org-id");
  if (header) return header;
  const q = req.query.org_id;
  if (typeof q === "string" && q.length > 0) return q;
  return undefined;
}

export function workersRouter(opts: { db: Database }): Router {
  const { db } = opts;
  const r = Router();

  r.get("/operators", (req, res) => {
    const orgId = readOrgId(req);
    const rows = db.prepare(`SELECT ${ACTOR_COLUMNS} FROM actors WHERE actor_type = 'operator'`).all() as ActorRow[];
    const scoped = maybeFilterByOrg(db, rows, orgId);
    res.json({ operators: decorate(scoped) });
  });

  r.get("/agents", (req, res) => {
    const orgId = readOrgId(req);
    const rows = db.prepare(`SELECT ${ACTOR_COLUMNS} FROM actors WHERE actor_type = 'agent'`).all() as ActorRow[];
    const scoped = maybeFilterByOrg(db, rows, orgId);
    // Per actor: count of invocations in the last 24h, ok rate.
    const recent = db.prepare(
      `SELECT actor_id,
              COUNT(*)                         AS invocations_24h,
              SUM(CASE WHEN ok = 1 THEN 1 ELSE 0 END) AS ok_24h,
              AVG(latency_ms)                  AS avg_latency_ms
       FROM agent_invocations
       WHERE actor_id = ? AND started_at > ?`,
    );
    const cutoff = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    const decorated = scoped.map((a) => {
      const t = recent.get(a.actor_id, cutoff) as
        | { invocations_24h: number; ok_24h: number; avg_latency_ms: number | null }
        | undefined;
      return {
        ...a,
        is_system: SYSTEM_ACTOR_IDS.has(a.actor_id),
        invocations_24h: t?.invocations_24h ?? 0,
        ok_24h: t?.ok_24h ?? 0,
        avg_latency_ms: t?.avg_latency_ms ?? null,
      };
    });
    res.json({ agents: decorated });
  });

  r.get("/workers", (req, res) => {
    const orgId = readOrgId(req);
    const rows = db.prepare(`SELECT ${ACTOR_COLUMNS} FROM actors`).all() as ActorRow[];
    const scoped = maybeFilterByOrg(db, rows, orgId);
    res.json({ workers: decorate(scoped) });
  });

  return r;
}
