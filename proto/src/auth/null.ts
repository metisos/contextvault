import type { AuthIdentity, AuthProvider } from "./types.js";

// Always rejects. Used by tests to verify the abstraction holds — flipping
// AUTH_PROVIDER=null at boot must produce 401s on every authenticated route
// without crashing or short-circuiting back to a default identity.
export class NullAuthProvider implements AuthProvider {
  async verifyToken(_bearer: string | undefined | null): Promise<AuthIdentity | null> {
    return null;
  }
}
