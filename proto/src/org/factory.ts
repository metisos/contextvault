import type { OrgProvider } from "./types.js";
import { LocalOrgProvider } from "./local.js";
import { NullOrgProvider } from "./null.js";
import { TestOrgProvider } from "./test_provider.js";
import { loadCloudPlugin } from "../cloud_plugin.js";

export async function makeOrgProvider(): Promise<OrgProvider> {
  const choice = (process.env.ORG_PROVIDER ?? "firestore").toLowerCase();
  switch (choice) {
    case "firestore": {
      // Cloud-only: provided by the contextvault-cloud plugin (Firestore).
      const cloud = await loadCloudPlugin();
      if (!cloud.makeOrgProvider) {
        throw new Error("[org] contextvault-cloud does not provide a Firestore org provider");
      }
      return cloud.makeOrgProvider();
    }
    case "local":
      // No-Firestore local vault: one implicit workspace owned by local-owner.
      return new LocalOrgProvider();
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
