// StorageProvider factory — picks SQLite or Mongo based on env.
//
// Env:
//   STORAGE_PROVIDER=sqlite (default) | mongo
//
// SQLite path (self-host):
//   - Uses existing openDb() from ../db.js
//   - BlobStore from ../blobstore.js
//   - Path comes from RCOM_ROOT (default ~/.contextvault)
//
// Mongo path (cloud / multi-tenant):
//   - MONGODB_URI required
//   - MONGODB_DB (default "contextvault_db")
//   - Blob backend defaults to FilesystemBlobBackend rooted at RCOM_ROOT/blobs
//     (GCS swap is a one-class change later — see mongo/blob_backend.ts)

import { MongoClient } from "mongodb";
import { join } from "node:path";
import { homedir } from "node:os";
import type { StorageProvider } from "./types.js";
import { SqliteStorageProvider } from "./sqlite/provider.js";
import { MongoStorageProvider } from "./mongo/provider.js";
import { FilesystemBlobBackend, type BlobBackend } from "./mongo/blob_backend.js";
import { openDb } from "../db.js";
import { BlobStore } from "../blobstore.js";
import { EventBus } from "../events.js";

import type Database from "better-sqlite3";

export interface MakeProviderResult {
  provider: StorageProvider;
  /** Provider kind for logging / health. */
  kind: "sqlite" | "mongo";
  /** Held so the daemon can close the connection on shutdown. */
  mongoClient: MongoClient | null;
  /**
   * SQLite-mode-only: raw db handle for legacy code paths that haven't yet
   * been refactored to the StorageProvider interface (FUSE mount, peer sync,
   * idempotency middleware, the legacy single-page UI). null in Mongo mode —
   * those features are SQLite-only.
   */
  legacyDb: Database.Database | null;
  /** SQLite-mode-only: raw BlobStore for FUSE/peer. null in Mongo mode. */
  legacyBlobs: BlobStore | null;
}

export async function makeStorageProvider(events: EventBus): Promise<MakeProviderResult> {
  const kind = (process.env.STORAGE_PROVIDER ?? "sqlite") as "sqlite" | "mongo";

  if (kind === "sqlite") {
    const root = process.env.RCOM_ROOT ?? join(homedir(), ".contextvault");
    const db = openDb(join(root, "ctx.sqlite"));
    const blobs = new BlobStore(join(root, "blobs"));
    const provider = new SqliteStorageProvider({ db, blobs, events });
    await provider.init();
    return { provider, kind: "sqlite", mongoClient: null, legacyDb: db, legacyBlobs: blobs };
  }

  if (kind === "mongo") {
    const uri = process.env.MONGODB_URI;
    if (!uri) throw new Error("MONGODB_URI is required when STORAGE_PROVIDER=mongo");
    const dbName = process.env.MONGODB_DB ?? "contextvault_db";

    const client = new MongoClient(uri);
    await client.connect();
    const db = client.db(dbName);

    const blobs: BlobBackend = new FilesystemBlobBackend(
      process.env.RCOM_BLOB_ROOT ?? join(homedir(), ".contextvault", "blobs"),
    );

    const provider = new MongoStorageProvider({ db, blobs, events });
    await provider.init();
    return { provider, kind: "mongo", mongoClient: client, legacyDb: null, legacyBlobs: null };
  }

  throw new Error(`unknown STORAGE_PROVIDER: ${kind}`);
}
