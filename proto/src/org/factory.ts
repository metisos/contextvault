import type { OrgProvider } from "./types.js";
import { FirestoreOrgProvider } from "./firestore.js";
import { NullOrgProvider } from "./null.js";
import { TestOrgProvider } from "./test_provider.js";

export function makeOrgProvider(): OrgProvider {
  const choice = (process.env.ORG_PROVIDER ?? "firestore").toLowerCase();
  switch (choice) {
    case "firestore":
      return new FirestoreOrgProvider();
    case "null":
      return new NullOrgProvider();
    case "test":
      // NEVER use in production — every authenticated request becomes a member
      // of every workspace they ask about.
      return new TestOrgProvider();
    default:
      throw new Error(`[org] unknown ORG_PROVIDER=${choice}`);
  }
}
