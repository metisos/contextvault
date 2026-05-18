import type { AuthProvider } from "./types.js";
import { FirebaseAuthProvider } from "./firebase.js";
import { NullAuthProvider } from "./null.js";
import { TestAuthProvider } from "./test_provider.js";

export function makeAuthProvider(): AuthProvider {
  const choice = (process.env.AUTH_PROVIDER ?? "firebase").toLowerCase();
  switch (choice) {
    case "firebase":
      return new FirebaseAuthProvider();
    case "null":
      return new NullAuthProvider();
    case "test":
      // NEVER use in production — grants any caller any uid via `Bearer test:<uid>`.
      return new TestAuthProvider();
    default:
      throw new Error(`[auth] unknown AUTH_PROVIDER=${choice}`);
  }
}
