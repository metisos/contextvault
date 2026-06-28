// Local (no-Firebase) api-key store — the SQLite counterpart to apikey.ts.
//
// In local mode (AUTH_PROVIDER=local) there is no Firestore, so cv_ tokens for
// local agents are stored in the SQLite `api_keys` table (created here, idempotent).
// Same token shape as cloud: `cv_<base64url>`, SHA-256 hashed at rest. The
// daemon's auth middleware verifies local cv_ tokens through verifyLocalApiKey
// and projects their grants exactly like the cloud path.
//
// The table mirrors the Firestore apiKey doc fields so the permissions editor
// behaves identically in both modes.

import { createHash, randomBytes } from "node:crypto";
import type { Database } from "better-sqlite3";
import type { AuthIdentity } from "./types.js";
import type { Operation } from "../types.js";

const PREFIX = "cv_";

export interface LocalApiKeyGrant {
  op: Operation;
  pattern: string;
}

export interface VerifiedLocalApiKey {
  identity: AuthIdentity;
  grants: LocalApiKeyGrant[];
  keyId: string;
  displayName: string | null;
  memberType: "agent" | "operator";
}

let localDb: Database | null = null;

/** Wire the SQLite handle used by the local api-key store. Called on daemon
 *  boot in local mode (proto/src/index.ts). */
export function setLocalApiKeyDb(db: Database): void {
  localDb = db;
  ensureLocalApiKeyTable(db);
}

function db(): Database {
  if (!localDb) throw new Error("[auth/local_apikeys] local api-key store not initialized");
  return localDb;
}

/** Idempotent table creation. Safe to call on every boot. */
export function ensureLocalApiKeyTable(d: Database): void {
  d.exec(`
    CREATE TABLE IF NOT EXISTS api_keys (
      id           TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      actor_id     TEXT NOT NULL,
      name         TEXT,
      member_type  TEXT NOT NULL DEFAULT 'agent',
      prefix       TEXT,
      hashed_token TEXT NOT NULL UNIQUE,
      grants       TEXT NOT NULL,            -- JSON array of {op, pattern}
      revoked      INTEGER NOT NULL DEFAULT 0,
      expires_at   TEXT,
      created_at   TEXT NOT NULL,
      last_used_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_api_keys_actor ON api_keys (workspace_id, actor_id);
    CREATE INDEX IF NOT EXISTS idx_api_keys_hash ON api_keys (hashed_token);
  `);
}

function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function isLocalApiKeyToken(bearer: string | undefined | null): boolean {
  if (!bearer) return false;
  const t = bearer.startsWith("Bearer ") ? bearer.slice(7).trim() : bearer.trim();
  return t.startsWith(PREFIX);
}

export interface CreateLocalApiKeyArgs {
  workspaceId: string;
  actorId: string;
  name: string;
  memberType: "agent" | "operator";
  grants: LocalApiKeyGrant[];
  expiresAt?: string;
}

/** Mint a local api-key. Returns the raw token (shown once) + the key id. */
export function createLocalApiKey(args: CreateLocalApiKeyArgs): { raw: string; keyId: string } {
  const raw = PREFIX + randomBytes(32).toString("base64url");
  const id = randomBytes(8).toString("hex");
  const now = new Date().toISOString();
  db()
    .prepare(
      `INSERT INTO api_keys (id, workspace_id, actor_id, name, member_type, prefix, hashed_token, grants, revoked, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
    )
    .run(
      id,
      args.workspaceId,
      args.actorId,
      args.name.trim(),
      args.memberType,
      raw.slice(0, 12),
      hashToken(raw),
      JSON.stringify(args.grants),
      args.expiresAt ?? null,
      now,
    );
  return { raw, keyId: id };
}

export function verifyLocalApiKey(bearer: string | undefined | null): VerifiedLocalApiKey | null {
  if (!bearer) return null;
  const token = bearer.startsWith("Bearer ") ? bearer.slice(7).trim() : bearer.trim();
  if (!token.startsWith(PREFIX)) return null;
  const row = db()
    .prepare("SELECT * FROM api_keys WHERE hashed_token = ?")
    .get(hashToken(token)) as
    | {
        id: string;
        workspace_id: string;
        actor_id: string;
        name: string | null;
        member_type: string;
        grants: string;
        revoked: number;
        expires_at: string | null;
      }
    | undefined;
  if (!row || row.revoked) return null;
  if (row.expires_at && Date.now() > new Date(row.expires_at).getTime()) return null;

  // Best-effort last_used_at touch.
  try {
    db().prepare("UPDATE api_keys SET last_used_at = ? WHERE id = ?").run(new Date().toISOString(), row.id);
  } catch {
    /* ignore */
  }

  const memberType: "agent" | "operator" = row.member_type === "operator" ? "operator" : "agent";
  return {
    identity: { uid: row.actor_id, kind: "api_key", orgId: row.workspace_id },
    grants: JSON.parse(row.grants) as LocalApiKeyGrant[],
    keyId: row.id,
    displayName: row.name && row.name.trim().length > 0 ? row.name.trim() : null,
    memberType,
  };
}

export interface LocalApiKeyRow {
  id: string;
  actor_id: string;
  name: string | null;
  member_type: string;
  prefix: string | null;
  grants: LocalApiKeyGrant[];
  revoked: boolean;
  created_at: string;
  last_used_at: string | null;
}

export function listLocalApiKeys(workspaceId: string): LocalApiKeyRow[] {
  const rows = db()
    .prepare("SELECT * FROM api_keys WHERE workspace_id = ? ORDER BY created_at DESC")
    .all(workspaceId) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    actor_id: String(r.actor_id),
    name: (r.name as string | null) ?? null,
    member_type: String(r.member_type),
    prefix: (r.prefix as string | null) ?? null,
    grants: JSON.parse(String(r.grants)) as LocalApiKeyGrant[],
    revoked: !!r.revoked,
    created_at: String(r.created_at),
    last_used_at: (r.last_used_at as string | null) ?? null,
  }));
}

/** Update the durable grants for every active local key bound to an actor. */
export function updateLocalApiKeyGrantsByActor(
  workspaceId: string,
  actorId: string,
  grants: LocalApiKeyGrant[],
): number {
  const r = db()
    .prepare("UPDATE api_keys SET grants = ? WHERE workspace_id = ? AND actor_id = ? AND revoked = 0")
    .run(JSON.stringify(grants), workspaceId, actorId);
  return Number(r.changes);
}

export function revokeLocalApiKey(workspaceId: string, keyId: string): void {
  db().prepare("UPDATE api_keys SET revoked = 1 WHERE workspace_id = ? AND id = ?").run(workspaceId, keyId);
}
