// API-key helpers shared by BOTH the local SQLite store and the cloud Firestore
// store. This module is Firebase-free so it ships in the open-source daemon.
//
//   - isApiKeyToken: cv_ prefix check (transport-agnostic).
//   - projectGrants: project an api key's declared grants into the storage layer
//     so the existing can() check finds them. Backend-agnostic (works against
//     SqliteStorageProvider or MongoStorageProvider).
//
// The Firestore-backed verification (verifyApiKey / updateApiKeyGrantsByActor)
// lives in the contextvault-cloud plugin — see proto/src/cloud_plugin.ts.

import type { Database } from "better-sqlite3";
import type { StorageProvider } from "../storage/types.js";
import type { Operation } from "../types.js";
import type { ApiKeyGrant } from "./types.js";
import { expandAgentGrantOp } from "../permissions_policy.js";

const PREFIX = "cv_";

export function isApiKeyToken(bearer: string | undefined | null): boolean {
  if (!bearer) return false;
  const token = bearer.startsWith("Bearer ") ? bearer.slice(7).trim() : bearer.trim();
  return token.startsWith(PREFIX);
}

// Project an API key's declared grants into the storage layer so the can()
// permission check finds them. Idempotent. Backend-agnostic.
//
// `displayName` + `memberType` are upserted into the actors row so the
// dashboard's /workers endpoint shows the operator's real name + type.
export async function projectGrants(
  storage: StorageProvider,
  workspaceId: string,
  actorId: string,
  grants: ApiKeyGrant[],
  displayName?: string | null,
  memberType: "agent" | "operator" = "agent",
): Promise<void> {
  const resolvedName = displayName && displayName.length > 0 ? displayName : actorId;

  await storage.upsertActor(workspaceId, {
    actor_id: actorId,
    actor_type: memberType,
    name: resolvedName,
    agent_class: null,
  });

  // Group ops by pattern; each op is expanded through expandAgentGrantOp so a
  // legacy "write" becomes create + update_own (the default agent policy).
  const byPattern = new Map<string, Set<Operation>>();
  for (const g of grants) {
    const set = byPattern.get(g.pattern) ?? new Set<Operation>();
    for (const op of expandAgentGrantOp(g.op)) set.add(op);
    byPattern.set(g.pattern, set);
  }

  // REPLACE (not merely add) so capabilities removed via the permissions editor
  // disappear from the live projection.
  const grantSet = [...byPattern.entries()].map(([pattern, ops]) => ({
    pattern,
    ops: [...ops].sort() as Operation[],
  }));
  await storage.replaceActorGrants(workspaceId, actorId, grantSet);
}

/** Deprecated SQLite-specific variant kept only for any not-yet-refactored callers. */
export function projectGrantsLegacySqlite(
  sqlite: Database,
  actorId: string,
  grants: ApiKeyGrant[],
  displayName?: string | null,
  memberType: "agent" | "operator" = "agent",
): void {
  const byPattern = new Map<string, Set<Operation>>();
  for (const g of grants) {
    const set = byPattern.get(g.pattern) ?? new Set<Operation>();
    for (const op of expandAgentGrantOp(g.op)) set.add(op);
    byPattern.set(g.pattern, set);
  }
  const nowIso = new Date().toISOString();
  const resolvedName = displayName && displayName.length > 0 ? displayName : actorId;
  sqlite
    .prepare(
      `INSERT INTO actors (actor_id, actor_type, name, agent_class, created_at)
       VALUES (?, ?, ?, NULL, ?)
       ON CONFLICT(actor_id) DO UPDATE SET name = excluded.name, actor_type = excluded.actor_type`,
    )
    .run(actorId, memberType, resolvedName, nowIso);
  const check = sqlite.prepare(`SELECT id FROM grants WHERE actor_id = ? AND artifact_pattern = ? AND operations = ?`);
  const insert = sqlite.prepare(`INSERT INTO grants (actor_id, agent_class, artifact_pattern, operations, created_at) VALUES (?, NULL, ?, ?, ?)`);
  const now = new Date().toISOString();
  for (const [pattern, ops] of byPattern.entries()) {
    const opsStr = [...ops].sort().join(",");
    if (check.get(actorId, pattern, opsStr)) continue;
    insert.run(actorId, pattern, opsStr, now);
  }
}
