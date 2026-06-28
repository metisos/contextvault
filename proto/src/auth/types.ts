// Pluggable authentication abstraction.
//
// The daemon never imports a concrete provider directly — only routes and
// middleware see this interface. The Firebase implementation lives in
// `firebase.ts`; alternative implementations (JWT, OIDC, no-op) plug in via
// the factory without route-handler changes. This is the seam that keeps the
// cloud build (Firebase) and the self-host build (BYO auth) on one codebase.

export interface AuthIdentity {
  uid: string;
  email?: string;
  /**
   * 'human' — a Firebase-backed user; the org middleware auto-grants
   *   read+write on the whole workspace.
   * 'api_key' — a headless agent/operator with a cv_ token; grants are
   *   projected from the apiKey doc explicitly (no auto-grant).
   */
  kind: "human" | "api_key";
  /** When kind='api_key', the orgId the key is bound to. */
  orgId?: string;
}

export interface AuthProvider {
  /**
   * Verify a bearer credential. Returns the resolved identity, or null if the
   * credential is missing/invalid/expired. Implementations must NOT throw for
   * invalid input — return null and let the middleware emit 401.
   */
  verifyToken(bearer: string | undefined | null): Promise<AuthIdentity | null>;
}

// ── API-key result shapes (shared by the local SQLite store and the cloud
//    Firestore store) ───────────────────────────────────────────────────────
// Kept in core (not in apikey.ts) so the core auth middleware AND the cloud
// plugin both reference one definition without the cloud Firestore code leaking
// into the OSS build.

import type { Operation } from "../types.js";

export interface ApiKeyGrant {
  op: Operation;
  pattern: string;
}

export interface VerifiedApiKey {
  identity: AuthIdentity;
  grants: ApiKeyGrant[];
  keyId: string;
  displayName: string | null;
  memberType: "agent" | "operator";
}
