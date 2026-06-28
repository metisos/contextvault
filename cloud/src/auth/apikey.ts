// Cloud (Firestore-backed) api-key verification — the cloud half of what used to
// live in proto/src/auth/apikey.ts. The OSS core keeps only the backend-agnostic
// projectGrants + isApiKeyToken; this module owns everything that touches Firebase.

import { createHash } from "node:crypto";
import admin from "firebase-admin";
import { getFirestore, Firestore } from "firebase-admin/firestore";
import type { AuthIdentity, VerifiedApiKey, ApiKeyGrant } from "contextvault-daemon/auth/types";

const PREFIX = "cv_";
const CACHE_TTL_MS = 60_000;
const LAST_USED_THROTTLE_MS = 5 * 60 * 1000;

interface CachedKey {
  identity: AuthIdentity;
  grants: ApiKeyGrant[];
  keyId: string;
  displayName: string | null;
  memberType: "agent" | "operator";
  expiresAt: number;
}

let db: Firestore | null = null;
const cache = new Map<string, CachedKey>();
const lastUsedFlushed = new Map<string, number>();

function getDb(): Firestore {
  if (db) return db;
  if (!admin.apps.length) throw new Error("[cloud/apikey] firebase-admin not initialized");
  const dbId = process.env.FIRESTORE_DATABASE_ID;
  db = dbId ? getFirestore(admin.app(), dbId) : getFirestore(admin.app());
  return db;
}

function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export async function verifyApiKey(bearer: string | undefined | null): Promise<VerifiedApiKey | null> {
  if (!bearer) return null;
  const token = bearer.startsWith("Bearer ") ? bearer.slice(7).trim() : bearer.trim();
  if (!token.startsWith(PREFIX)) return null;

  const hash = hashToken(token);
  const cached = cache.get(hash);
  if (cached && cached.expiresAt > Date.now()) {
    void touchLastUsed(hash);
    return {
      identity: cached.identity,
      grants: cached.grants,
      keyId: cached.keyId,
      displayName: cached.displayName,
      memberType: cached.memberType,
    };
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

  const identity: AuthIdentity = { uid: data.actor_id, kind: "api_key", orgId };
  const grants = (data.grants ?? []) as ApiKeyGrant[];
  const rawName = typeof data.name === "string" ? data.name.trim() : "";
  const displayName = rawName.length > 0 ? rawName : null;
  const memberType: "agent" | "operator" = data.member_type === "operator" ? "operator" : "agent";

  cache.set(hash, {
    identity, grants, keyId: data.id ?? doc.id, displayName, memberType,
    expiresAt: Date.now() + CACHE_TTL_MS,
  });
  void touchLastUsed(hash, orgId, data.id ?? doc.id);
  return { identity, grants, keyId: data.id ?? doc.id, displayName, memberType };
}

async function touchLastUsed(hash: string, orgId?: string, keyId?: string): Promise<void> {
  const last = lastUsedFlushed.get(hash) ?? 0;
  const now = Date.now();
  if (now - last < LAST_USED_THROTTLE_MS) return;
  lastUsedFlushed.set(hash, now);
  try {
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
      .collection("workspaces").doc(targetOrgId)
      .collection("apiKeys").doc(targetKeyId)
      .update({ last_used_at: new Date().toISOString() });
  } catch {
    /* best-effort */
  }
}

export function bustApiKeyCacheForActor(actorId: string): void {
  for (const [hash, entry] of cache.entries()) {
    if (entry.identity.uid === actorId) cache.delete(hash);
  }
}

export async function updateApiKeyGrantsByActor(
  workspaceId: string,
  actorId: string,
  grants: ApiKeyGrant[],
): Promise<number> {
  const snap = await getDb()
    .collection("workspaces").doc(workspaceId)
    .collection("apiKeys")
    .where("actor_id", "==", actorId)
    .get();
  let updated = 0;
  for (const doc of snap.docs) {
    if (doc.data().revoked) continue;
    await doc.ref.update({ grants });
    updated++;
  }
  bustApiKeyCacheForActor(actorId);
  return updated;
}
