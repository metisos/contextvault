// LocalAuthProvider — the no-Firebase auth path for a vault running entirely on
// the owner's machine (AUTH_PROVIDER=local). Decision D1 in
// docs/PLAN_unified_cli_local_vault_agent_perms.md: "open-localhost".
//
// Trust model:
//   - Any request that is NOT a cv_ agent token resolves to a single implicit
//     human identity, uid "local-owner". The daemon is expected to bind to the
//     loopback interface in local mode (see proto/src/index.ts), so "reaching
//     the daemon" already means "running on this machine" = the owner.
//   - cv_ tokens never reach verifyToken: the auth middleware forks on the
//     `cv_` prefix BEFORE calling the provider, and in local mode verifies them
//     against the SQLite api_keys table (auth/local_apikeys.ts) instead of
//     Firestore. So local agents stay governed by the create+revise-own policy.
//
// NEVER select this provider for a daemon exposed beyond localhost — it grants
// owner access to every unauthenticated caller by design.

import type { AuthIdentity, AuthProvider } from "./types.js";

export const LOCAL_OWNER_UID = "local-owner";

export class LocalAuthProvider implements AuthProvider {
  async verifyToken(_bearer: string | undefined | null): Promise<AuthIdentity | null> {
    // cv_ tokens are handled by the middleware's api-key branch before we get
    // here. Everything else is the trusted local owner.
    return { uid: LOCAL_OWNER_UID, kind: "human", email: "owner@localhost" };
  }
}
