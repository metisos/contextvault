// Server-only Firestore CRUD + token utilities for workspace API keys.
//
// Tokens are opaque random strings prefixed `cv_`. They're shown to the user
// exactly once at creation; we store only their SHA-256 hash plus the first
// 12 chars (display prefix) for the management UI.

import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { adminDb } from "./firebase-admin";
import type { ApiKey, ApiKeyGrant, ApiKeySource } from "./types";

const TOKEN_PREFIX = "cv_";
const HASH_ALGO = "sha256";
/** Number of chars from the raw token we surface in the UI as a hint. */
const DISPLAY_PREFIX_LEN = 12;

export interface NewKeyResult {
  raw: string;
  apiKey: ApiKey;
}

/** Produces an opaque, URL-safe token. 32 random bytes → ~43 base64url chars. */
export function generateToken(): string {
  return TOKEN_PREFIX + randomBytes(32).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash(HASH_ALGO).update(token, "utf8").digest("hex");
}

export function displayPrefix(token: string): string {
  return token.slice(0, DISPLAY_PREFIX_LEN);
}

interface CreateArgs {
  orgId: string;
  actorId: string;
  name: string;
  memberType: "human" | "agent" | "operator";
  grants: ApiKeyGrant[];
  createdBy: string;
  /** Origin app — lets the admin UI group keys by where they came from. */
  source: ApiKeySource;
  expiresAt?: string;
}

export async function createApiKey(args: CreateArgs): Promise<NewKeyResult> {
  const raw = generateToken();
  const id = randomBytes(8).toString("hex");
  const now = new Date().toISOString();

  const doc = {
    id,
    actor_id: args.actorId,
    name: args.name.trim(),
    member_type: args.memberType,
    prefix: displayPrefix(raw),
    hashed_token: hashToken(raw),
    grants: args.grants,
    created_by: args.createdBy,
    created_at: now,
    revoked: false,
    source: args.source,
    ...(args.expiresAt ? { expires_at: args.expiresAt } : {}),
  };

  await adminDb()
    .collection("workspaces")
    .doc(args.orgId)
    .collection("apiKeys")
    .doc(id)
    .set(doc);

  return { raw, apiKey: stripHash({ ...doc }) };
}

export async function listApiKeys(orgId: string): Promise<ApiKey[]> {
  const snap = await adminDb()
    .collection("workspaces")
    .doc(orgId)
    .collection("apiKeys")
    .get();
  return snap.docs.map((d) => stripHash(d.data()));
}

export async function revokeApiKey(orgId: string, keyId: string): Promise<void> {
  await adminDb()
    .collection("workspaces")
    .doc(orgId)
    .collection("apiKeys")
    .doc(keyId)
    .update({ revoked: true });
}

export async function deleteApiKey(orgId: string, keyId: string): Promise<void> {
  await adminDb()
    .collection("workspaces")
    .doc(orgId)
    .collection("apiKeys")
    .doc(keyId)
    .delete();
}

function stripHash(data: FirebaseFirestore.DocumentData): ApiKey {
  return {
    id: data.id,
    actor_id: data.actor_id,
    name: data.name,
    member_type: data.member_type,
    prefix: data.prefix,
    grants: (data.grants ?? []) as ApiKeyGrant[],
    created_by: data.created_by,
    created_at:
      typeof data.created_at === "string"
        ? data.created_at
        : data.created_at?.toDate?.()?.toISOString() ?? new Date().toISOString(),
    last_used_at:
      typeof data.last_used_at === "string"
        ? data.last_used_at
        : data.last_used_at?.toDate?.()?.toISOString() ?? undefined,
    expires_at:
      typeof data.expires_at === "string"
        ? data.expires_at
        : data.expires_at?.toDate?.()?.toISOString() ?? undefined,
    revoked: !!data.revoked,
    // Pre-existing keys (created before the source field) read back as
    // "dashboard" since that was the only minting path at the time.
    source: (data.source as ApiKeySource) ?? "dashboard",
  };
}
