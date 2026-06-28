import type { AuthProvider } from "./types.js";
import { LocalAuthProvider } from "./local.js";
import { NullAuthProvider } from "./null.js";
import { TestAuthProvider } from "./test_provider.js";
import { loadCloudPlugin } from "../cloud_plugin.js";

export async function makeAuthProvider(): Promise<AuthProvider> {
  const choice = (process.env.AUTH_PROVIDER ?? "firebase").toLowerCase();
  switch (choice) {
    case "firebase": {
      // Cloud-only: provided by the contextvault-cloud plugin (Firebase Admin).
      const cloud = await loadCloudPlugin();
      if (!cloud.makeAuthProvider) {
        throw new Error("[auth] contextvault-cloud does not provide a Firebase auth provider");
      }
      return cloud.makeAuthProvider();
    }
    case "local":
      // No-Firebase local vault: the owner is trusted on localhost; cv_ agent
      // tokens are verified against the SQLite api_keys table.
      return new LocalAuthProvider();
    case "null":
      return new NullAuthProvider();
    case "test":
      // NEVER use in production — grants any caller any uid via `Bearer test:<uid>`.
      return new TestAuthProvider();
    default:
      throw new Error(`[auth] unknown AUTH_PROVIDER=${choice}`);
  }
}
