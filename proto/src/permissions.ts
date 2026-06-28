import type { Database } from "better-sqlite3";
import { minimatch } from "minimatch";
import type { Operation } from "./types.js";
import { grantSatisfies } from "./permissions_policy.js";

export interface AuthCtx {
  db: Database;
}

export function can(
  ctx: AuthCtx,
  actorId: string,
  uri: string,
  op: Operation,
): { allowed: boolean; reason: string; grant_id?: number } {
  const actor = ctx.db
    .prepare("SELECT actor_type, agent_class FROM actors WHERE actor_id = ?")
    .get(actorId) as { actor_type: string; agent_class: string | null } | undefined;

  if (!actor) return { allowed: false, reason: "actor not found" };

  const grants = ctx.db
    .prepare(
      `SELECT id, actor_id, agent_class, artifact_pattern, operations
       FROM grants
       WHERE (actor_id = ?) OR (agent_class IS NOT NULL AND agent_class = ?)
       ORDER BY id ASC`,
    )
    .all(actorId, actor.agent_class) as Array<{
    id: number;
    actor_id: string | null;
    agent_class: string | null;
    artifact_pattern: string;
    operations: string;
  }>;

  for (const g of grants) {
    const pattern = g.artifact_pattern;
    if (!uriMatches(pattern, uri)) continue;
    const ops = g.operations.split(",").map((s) => s.trim());
    if (grantSatisfies(ops, op)) {
      return { allowed: true, reason: `matched grant ${g.id}`, grant_id: g.id };
    }
  }
  return { allowed: false, reason: "no matching grant" };
}

function uriMatches(pattern: string, uri: string): boolean {
  // minimatch expects slash-separated path-like strings. Strip ctx:// on both sides.
  const p = pattern.replace(/^ctx:\/\//, "");
  const u = uri.replace(/^ctx:\/\//, "");
  return minimatch(u, p, { dot: true });
}
