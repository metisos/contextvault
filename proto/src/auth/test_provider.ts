// TestAuthProvider — accepts `Bearer test:<uid>` and resolves to a synthetic
// human identity. Enabled by AUTH_PROVIDER=test. NEVER enable in production
// — it grants any caller any identity they ask for. Used for daemon smoke
// tests, local development, and CI integration tests that exercise the
// HTTP layer without real Firebase tokens.

import type { AuthIdentity, AuthProvider } from "./types.js";

const PREFIX = "test:";

export class TestAuthProvider implements AuthProvider {
  async verifyToken(bearer: string | undefined | null): Promise<AuthIdentity | null> {
    if (!bearer) return null;
    const token = bearer.startsWith("Bearer ") ? bearer.slice(7).trim() : bearer.trim();
    if (!token.startsWith(PREFIX)) return null;
    const rest = token.slice(PREFIX.length);
    // Optional second segment for orgId: "test:uid:orgId"
    const [uid, orgId] = rest.split(":");
    if (!uid) return null;
    return {
      uid,
      kind: "human",
      email: `${uid}@test.local`,
      ...(orgId ? { orgId } : {}),
    };
  }
}
