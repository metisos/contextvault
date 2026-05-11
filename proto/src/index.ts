#!/usr/bin/env node
import { join } from "node:path";
import { openDb } from "./db.js";
import { BlobStore } from "./blobstore.js";
import { EventBus } from "./events.js";
import { makeServer } from "./server.js";
import { startPeer } from "./peer.js";
import { createMount, type Mount } from "./fuse/mount.js";
import { makeAuthProvider } from "./auth/factory.js";
import { makeOrgProvider } from "./org/factory.js";

const ROOT = process.env.RCOM_ROOT ?? join(process.cwd(), ".rcom");
const PORT = Number(process.env.PORT ?? 7777);
const PEER_URL = process.env.RCOM_PEER_URL;
const PEER_ACTOR = process.env.RCOM_PEER_ACTOR;
const MOUNT = process.env.RCOM_MOUNT;
const MOUNT_ORG = process.env.RCOM_MOUNT_ORG ?? process.env.RCOM_ORG ?? "local";
const MOUNT_ACTOR = process.env.RCOM_FUSE_ACTOR ?? "fuse-user";
const DEMO_ORG_ID = process.env.RCOM_DEMO_ORG_ID ?? "ws-demo-acme";
const DEMO_CURATOR_UID = process.env.RCOM_DEMO_CURATOR_UID;

const db = openDb(join(ROOT, "ctx.sqlite"));
const blobs = new BlobStore(join(ROOT, "objects"));
const bus = new EventBus();
bus.setMaxListeners(256);

const auth = makeAuthProvider();
const org = makeOrgProvider();

const app = makeServer({
  db,
  blobs,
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
    // UI actor is independent from FUSE actor; keep default "ui-viewer"
  },
});

const server = app.listen(PORT, () => {
  console.log(`[rcom] daemon listening on http://localhost:${PORT}`);
  console.log(`[rcom] store at ${ROOT}`);
});

let stopPeer: (() => void) | null = null;
if (PEER_URL && PEER_ACTOR) {
  startPeer({ db, blobs, bus }, { peerUrl: PEER_URL, actorId: PEER_ACTOR }).then((stop) => {
    stopPeer = stop;
    console.log(`[rcom] peer client started -> ${PEER_URL}`);
  });
}

let mount: Mount | null = null;
if (MOUNT) {
  mount = createMount({ db, blobs, bus, cfg: { mountpoint: MOUNT, org: MOUNT_ORG, actorId: MOUNT_ACTOR } });
  mount.fuse.mount((err) => {
    if (err) console.error("[fuse] mount failed:", err);
    else console.log(`[fuse] mounted at ${MOUNT} (org=${MOUNT_ORG}, actor=${MOUNT_ACTOR})`);
  });
}

let shuttingDown = false;
const shutdown = () => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log("[rcom] shutting down");
  if (stopPeer) stopPeer();
  if (mount) mount.flushAll();

  // SSE subscribers hold long-lived connections that keep server.close()
  // hanging forever (and make systemd SIGKILL us after 90s, breaking
  // deploys). Disconnect everyone immediately, then close.
  server.closeAllConnections();

  const done = () => {
    server.close(() => {
      try { db.close(); } catch { /* ignore */ }
      process.exit(0);
    });
  };
  if (mount) {
    mount.fuse.unmount((err) => {
      if (err) console.error("[fuse] unmount:", err.message ?? err);
      done();
    });
  } else {
    done();
  }
  // Belt-and-suspenders: forcibly exit after 3s no matter what, so a
  // stuck handler can't keep systemd waiting and aborting the deploy.
  setTimeout(() => {
    console.log("[rcom] force-exit after grace period");
    process.exit(0);
  }, 3000).unref();
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
