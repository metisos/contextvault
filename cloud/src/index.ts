// contextvault-cloud — the closed-source cloud plugin for the OSS Context Vault
// daemon. Installed only by the Metis cloud deployment. Implements the CloudPlugin
// contract (proto/src/cloud_plugin.ts) so the core factories can resolve Firebase
// auth, Firestore orgs, Mongo storage, cloud api-key verification, and the Vertex
// /chat route — none of which ship in the open-source `contextvault-daemon`.

import type { CloudPlugin } from "contextvault-daemon/cloud_plugin";
import { FirebaseAuthProvider } from "./auth/firebase.js";
import { FirestoreOrgProvider } from "./org/firestore.js";
import { makeMongoStorage } from "./storage/factory.js";
import { verifyApiKey, updateApiKeyGrantsByActor } from "./auth/apikey.js";
import { chatRouter } from "./routes/chat.js";

const plugin: CloudPlugin = {
  makeAuthProvider: () => new FirebaseAuthProvider(),
  makeOrgProvider: () => new FirestoreOrgProvider(),
  makeMongoStorage,
  verifyApiKey,
  updateApiKeyGrantsByActor,
  // The core passes db/blobs as unknown (it doesn't know the SQLite types in
  // Mongo mode they're null); chat reads workspace state via req.storage anyway.
  makeChatRouter: (opts) =>
    chatRouter(opts as Parameters<typeof chatRouter>[0]),
};

export function getCloudPlugin(): CloudPlugin {
  return plugin;
}

export default plugin;
