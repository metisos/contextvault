#!/usr/bin/env node
import { EventBus } from "./events.js";
import { makeServer } from "./server.js";
import { startPeer } from "./peer.js";
// FUSE is type-only here so the native @cocalc/fuse-native module is loaded
// lazily (only when RCOM_MOUNT is set) — it stays an optionalDependency.
import type { Mount } from "./fuse/mount.js";
import { makeAuthProvider } from "./auth/factory.js";
import { makeOrgProvider } from "./org/factory.js";
import { makeStorageProvider } from "./storage/factory.js";
import { setLocalApiKeyDb } from "./auth/local_apikeys.js";
import { cloudSelected, loadCloudPlugin } from "./cloud_plugin.js";

const PORT = Number(process.env.PORT ?? 7777);
const LOCAL_MODE = (process.env.AUTH_PROVIDER ?? "").toLowerCase() === "local";
const PEER_URL = process.env.RCOM_PEER_URL;
const PEER_ACTOR = process.env.RCOM_PEER_ACTOR;
const MOUNT = process.env.RCOM_MOUNT;
const MOUNT_ORG = process.env.RCOM_MOUNT_ORG ?? process.env.RCOM_ORG ?? "local";
const MOUNT_ACTOR = process.env.RCOM_FUSE_ACTOR ?? "fuse-user";
const DEMO_ORG_ID = process.env.RCOM_DEMO_ORG_ID ?? "ws-demo-acme";
const DEMO_CURATOR_UID = process.env.RCOM_DEMO_CURATOR_UID;

const bus = new EventBus();
bus.setMaxListeners(256);

const auth = await makeAuthProvider();
const org = await makeOrgProvider();

const storageRes = await makeStorageProvider(bus);
console.log(`[rcom] storage backend: ${storageRes.kind}`);

// /chat is a cloud feature (Vertex) supplied by the contextvault-cloud plugin.
// The OSS daemon ships no chat route — agents use MCP instead.
let chatRouter;
if (cloudSelected()) {
  try {
    const cloud = await loadCloudPlugin();
    chatRouter = cloud.makeChatRouter?.({
      db: storageRes.legacyDb,
      blobs: storageRes.legacyBlobs,
      bus,
    });
  } catch {
    /* no cloud plugin → no /chat */
  }
}

// Local-vault mode: cv_ agent tokens live in the SQLite api_keys table, not
// Firestore. Wire the store to the same SQLite handle the storage layer uses.
if (LOCAL_MODE) {
  if (!storageRes.legacyDb) {
    console.error("[rcom] AUTH_PROVIDER=local requires STORAGE_PROVIDER=sqlite");
    process.exit(1);
  }
  setLocalApiKeyDb(storageRes.legacyDb);
  console.log(`[rcom] local-vault mode: api keys in SQLite, no Firebase`);
}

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
  chatRouter,
  ui: {
    label: process.env.RCOM_LABEL ?? `MetisOS :${PORT}`,
    port: PORT,
    peerUrl: PEER_URL,
    org: MOUNT_ORG,
  },
});

// In local mode the owner is trusted with no token, so the daemon MUST stay on
// the loopback interface — binding 127.0.0.1 is what makes "reached the daemon"
// equivalent to "running on this machine". Cloud/self-host modes bind all
// interfaces as before (they require real tokens).
const server = LOCAL_MODE
  ? app.listen(PORT, "127.0.0.1", () => {
      console.log(`[rcom] daemon listening on http://127.0.0.1:${PORT} (local, loopback-only)`);
    })
  : app.listen(PORT, () => {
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
  // Lazy-load FUSE so the native @cocalc/fuse-native dep is only required when
  // a mount is actually requested (optionalDependency).
  const { createMount } = await import("./fuse/mount.js");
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

// Semantic backfill (V8): embed anything that predates the migration or was
// written while embedding was off. Runs in the background after boot so the
// first request never waits on it; the EmbedQueue throttles itself. Guarded by
// duck-typing so the Mongo provider (cloud plugin) is naturally skipped.
const maybeBackfill = storageRes.provider as { embedBackfillMissing?: (o?: { log?: boolean }) => Promise<number> };
if (storageRes.kind === "sqlite" && typeof maybeBackfill.embedBackfillMissing === "function") {
  setTimeout(() => {
    maybeBackfill
      .embedBackfillMissing!({ log: false })
      .then((n) => {
        if (n > 0) console.log(`[embed] boot backfill complete — ${n} version(s) embedded`);
      })
      .catch((e) => console.warn(`[embed] boot backfill failed: ${(e as Error).message}`));
  }, 2000).unref();
}

let shuttingDown = false;
const shutdown = () => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log("[rcom] shutting down");
  const maybeStopEmbed = storageRes.provider as { stopEmbedding?: () => void };
  maybeStopEmbed.stopEmbedding?.();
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
