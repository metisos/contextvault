import type { OrgProvider } from "./types.js";
import { FirestoreOrgProvider } from "./firestore.js";
import { NullOrgProvider } from "./null.js";

export function makeOrgProvider(): OrgProvider {
  const choice = (process.env.ORG_PROVIDER ?? "firestore").toLowerCase();
  switch (choice) {
    case "firestore":
      return new FirestoreOrgProvider();
    case "null":
      return new NullOrgProvider();
    default:
      throw new Error(`[org] unknown ORG_PROVIDER=${choice}`);
  }
}
