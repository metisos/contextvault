#!/usr/bin/env node
import { EventBus } from "./events.js";
import { makeServer } from "./server.js";
import { startPeer } from "./peer.js";
import { createMount, type Mount } from "./fuse/mount.js";
import { makeAuthProvider } from "./auth/factory.js";
import { makeOrgProvider } from "./org/factory.js";
import { makeStorageProvider } from "./storage/factory.js";

const PORT = Number(process.env.PORT ?? 7777);
const PEER_URL = process.env.RCOM_PEER_URL;
const PEER_ACTOR = process.env.RCOM_PEER_ACTOR;
const MOUNT = process.env.RCOM_MOUNT;
const MOUNT_ORG = process.env.RCOM_MOUNT_ORG ?? process.env.RCOM_ORG ?? "local";
const MOUNT_ACTOR = process.env.RCOM_FUSE_ACTOR ?? "fuse-user";
const DEMO_ORG_ID = process.env.RCOM_DEMO_ORG_ID ?? "ws-demo-acme";
const DEMO_CURATOR_UID = process.env.RCOM_DEMO_CURATOR_UID;

const bus = new EventBus();
bus.setMaxListeners(256);

const auth = makeAuthProvider();
const org = makeOrgProvider();

const storageRes = await makeStorageProvider(bus);
console.log(`[rcom] storage backend: ${storageRes.kind}`);

const app = makeServer({
  storage: storageRes.provider,
  storageKind: storageRes.kind,
  db: storageRes.legacyDb,
  blobs: storageRes.legacyBlobs,
  bus,
  auth,
  org,
  orgConfig: {
    defaultOrgId: DEMO_ORG_ID,
    demoCuratorUid: DEMO_CURATOR_UID,
  },
  ui: {
    label: process.env.RCOM_LABEL ?? `MetisOS :${PORT}`,
    port: PORT,
    peerUrl: PEER_URL,
    org: MOUNT_ORG,
  },
});

const server = app.listen(PORT, () => {
  console.log(`[rcom] daemon listening on http://localhost:${PORT}`);
});

let stopPeer: (() => void) | null = null;
// peer + fuse are SQLite-only (they need the local db + blob store).
if (PEER_URL && PEER_ACTOR && storageRes.legacyDb && storageRes.legacyBlobs) {
  startPeer(
    { db: storageRes.legacyDb, blobs: storageRes.legacyBlobs, bus },
    { peerUrl: PEER_URL, actorId: PEER_ACTOR },
  ).then((stop) => {
    stopPeer = stop;
    console.log(`[rcom] peer client started -> ${PEER_URL}`);
  });
} else if (PEER_URL && storageRes.kind === "mongo") {
  console.log(`[rcom] peer sync disabled (SQLite-only feature); cloud daemon uses Change Streams instead [v2]`);
}

let mount: Mount | null = null;
if (MOUNT && storageRes.legacyDb && storageRes.legacyBlobs) {
  mount = createMount({
    db: storageRes.legacyDb,
    blobs: storageRes.legacyBlobs,
    bus,
    cfg: { mountpoint: MOUNT, org: MOUNT_ORG, actorId: MOUNT_ACTOR },
  });
  mount.fuse.mount((err) => {
    if (err) console.error("[fuse] mount failed:", err);
    else console.log(`[fuse] mounted at ${MOUNT} (org=${MOUNT_ORG}, actor=${MOUNT_ACTOR})`);
  });
} else if (MOUNT && storageRes.kind === "mongo") {
  console.log(`[rcom] FUSE mount disabled (SQLite-only feature in v1)`);
}

let shuttingDown = false;
const shutdown = () => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log("[rcom] shutting down");
  if (stopPeer) stopPeer();
  if (mount) mount.flushAll();

  server.closeAllConnections();

  const done = async () => {
    await storageRes.provider.close().catch(() => {});
    if (storageRes.mongoClient) await storageRes.mongoClient.close().catch(() => {});
    server.close(() => process.exit(0));
  };
  if (mount) {
    mount.fuse.unmount((err) => {
      if (err) console.error("[fuse] unmount:", err.message ?? err);
      void done();
    });
  } else {
    void done();
  }
  setTimeout(() => {
    console.log("[rcom] force-exit after grace period");
    process.exit(0);
  }, 3000).unref();
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
