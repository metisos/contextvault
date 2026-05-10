// API-key authentication for headless agents/operators.
//
// Tokens are `cv_<base64url>` strings. We never store the raw token — only its
// SHA-256 hash. On each request:
//   1. Hash the token
//   2. Look up the apiKeys doc by hashed_token (collection group query)
//   3. Cache the resolution for 60s
//   4. Project the apiKey's grants into the daemon's SQLite grants table
//      so the existing can() check sees them (no special-case route logic)
//   5. Lazily update last_used_at (debounced to once per 5 min per key)
//
// The actor_id from the apiKey doc becomes the request's `uid` — so the rest
// of the daemon (provenance, can(), bus events) treats it identically to a
// human's uid.

import { createHash } from "node:crypto";
import admin from "firebase-admin";
import { getFirestore, Firestore } from "firebase-admin/firestore";
import type { Database } from "better-sqlite3";
import type { AuthIdentity } from "./types.js";

const PREFIX = "cv_";
const CACHE_TTL_MS = 60_000;
const LAST_USED_THROTTLE_MS = 5 * 60 * 1000;

interface ApiKeyGrant {
  op: "read" | "write";
  pattern: string;
}

interface CachedKey {
  identity: AuthIdentity;
  grants: ApiKeyGrant[];
  keyId: string;
  expiresAt: number;
}

let db: Firestore | null = null;
const cache = new Map<string, CachedKey>();
const lastUsedFlushed = new Map<string, number>(); // hashedToken → lastFlushTs

function getDb(): Firestore {
  if (db) return db;
  if (!admin.apps.length) {
    throw new Error("[auth/apikey] firebase-admin not initialized");
  }
  const dbId = process.env.FIRESTORE_DATABASE_ID;
  db = dbId ? getFirestore(admin.app(), dbId) : getFirestore(admin.app());
  return db;
}

export function isApiKeyToken(bearer: string | undefined | null): boolean {
  if (!bearer) return false;
  const token = bearer.startsWith("Bearer ") ? bearer.slice(7).trim() : bearer.trim();
  return token.startsWith(PREFIX);
}

function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export async function verifyApiKey(
  bearer: string | undefined | null,
): Promise<{ identity: AuthIdentity; grants: ApiKeyGrant[]; keyId: string } | null> {
  if (!bearer) return null;
  const token = bearer.startsWith("Bearer ") ? bearer.slice(7).trim() : bearer.trim();
  if (!token.startsWith(PREFIX)) return null;

  const hash = hashToken(token);
  const cached = cache.get(hash);
  if (cached && cached.expiresAt > Date.now()) {
    void touchLastUsed(hash);
    return { identity: cached.identity, grants: cached.grants, keyId: cached.keyId };
  }

  const snap = await getDb()
    .collectionGroup("apiKeys")
    .where("hashed_token", "==", hash)
    .limit(1)
    .get();
  if (snap.empty) return null;

  const doc = snap.docs[0];
  const data = doc.data();
  if (data.revoked) return null;
  if (typeof data.expires_at === "string" && Date.now() > new Date(data.expires_at).getTime()) {
    return null;
  }

  const orgRef = doc.ref.parent.parent;
  if (!orgRef) return null;
  const orgId = orgRef.id;

  const identity: AuthIdentity = {
    uid: data.actor_id,
    kind: "api_key",
    orgId,
  };
  const grants = (data.grants ?? []) as ApiKeyGrant[];
  cache.set(hash, {
    identity,
    grants,
    keyId: data.id ?? doc.id,
    expiresAt: Date.now() + CACHE_TTL_MS,
  });
  void touchLastUsed(hash, orgId, data.id ?? doc.id);
  return { identity, grants, keyId: data.id ?? doc.id };
}

async function touchLastUsed(hash: string, orgId?: string, keyId?: string): Promise<void> {
  const last = lastUsedFlushed.get(hash) ?? 0;
  const now = Date.now();
  if (now - last < LAST_USED_THROTTLE_MS) return;
  lastUsedFlushed.set(hash, now);
  try {
    // If we don't know orgId/keyId (cache hit path), look them up.
    let targetOrgId = orgId;
    let targetKeyId = keyId;
    if (!targetOrgId || !targetKeyId) {
      const c = cache.get(hash);
      const snap = await getDb()
        .collectionGroup("apiKeys")
        .where("hashed_token", "==", hash)
        .limit(1)
        .get();
      if (snap.empty) return;
      const ref = snap.docs[0].ref;
      targetOrgId = ref.parent.parent?.id;
      targetKeyId = c?.keyId ?? snap.docs[0].id;
    }
    if (!targetOrgId || !targetKeyId) return;
    await getDb()
      .collection("workspaces")
      .doc(targetOrgId)
      .collection("apiKeys")
      .doc(targetKeyId)
      .update({ last_used_at: new Date().toISOString() });
  } catch {
    /* swallow — last_used_at is best-effort */
  }
}

// Project an API key's declared grants into the daemon's SQLite grants table
// so the existing can() permission check finds them. Idempotent — only
// inserts rows that don't already exist for this actor+pattern+ops.
export function projectGrants(
  sqlite: Database,
  actorId: string,
  grants: ApiKeyGrant[],
): void {
  if (grants.length === 0) return;

  // The daemon's grants table stores operations as a comma-joined string
  // (e.g. "read,write"). API keys list ops one-at-a-time per pattern; we
  // group by pattern and merge ops to match.
  const byPattern = new Map<string, Set<"read" | "write">>();
  for (const g of grants) {
    const set = byPattern.get(g.pattern) ?? new Set();
    set.add(g.op);
    byPattern.set(g.pattern, set);
  }

  // Ensure the actor exists in the actors table — the can() check joins on
  // actor_id and returns "actor not found" otherwise.
  sqlite
    .prepare(
      `INSERT OR IGNORE INTO actors (actor_id, actor_type, name, agent_class, created_at)
       VALUES (?, 'agent', ?, NULL, ?)`,
    )
    .run(actorId, actorId, new Date().toISOString());

  const check = sqlite.prepare(
    `SELECT id FROM grants WHERE actor_id = ? AND artifact_pattern = ? AND operations = ?`,
  );
  const insert = sqlite.prepare(
    `INSERT INTO grants (actor_id, agent_class, artifact_pattern, operations, created_at)
     VALUES (?, NULL, ?, ?, ?)`,
  );
  const now = new Date().toISOString();
  for (const [pattern, ops] of byPattern.entries()) {
    const opsStr = [...ops].sort().join(",");
    if (check.get(actorId, pattern, opsStr)) continue;
    insert.run(actorId, pattern, opsStr, now);
  }
}
