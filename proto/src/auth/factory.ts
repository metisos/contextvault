import type { AuthProvider } from "./types.js";
import { FirebaseAuthProvider } from "./firebase.js";
import { NullAuthProvider } from "./null.js";

export function makeAuthProvider(): AuthProvider {
  const choice = (process.env.AUTH_PROVIDER ?? "firebase").toLowerCase();
  switch (choice) {
    case "firebase":
      return new FirebaseAuthProvider();
    case "null":
      return new NullAuthProvider();
    default:
      throw new Error(`[auth] unknown AUTH_PROVIDER=${choice}`);
  }
}
