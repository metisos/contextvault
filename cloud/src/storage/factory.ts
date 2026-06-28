// Mongo storage construction — moved out of the OSS core. Connects the Mongo
// client, picks a blob backend (filesystem default, GCS opt-in), and returns a
// CloudStorageResult the core's makeStorageProvider wraps.

import { MongoClient } from "mongodb";
import { join } from "node:path";
import { homedir } from "node:os";
import type { EventBus } from "contextvault-daemon/events";
import type { CloudStorageResult } from "contextvault-daemon/cloud_plugin";
import { MongoStorageProvider } from "./mongo/provider.js";
import { FilesystemBlobBackend, type BlobBackend } from "./mongo/blob_backend.js";

export async function makeMongoStorage(events: EventBus): Promise<CloudStorageResult> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is required when STORAGE_PROVIDER=mongo");
  const dbName = process.env.MONGODB_DB ?? "contextvault_db";

  const client = new MongoClient(uri);
  await client.connect();
  const db = client.db(dbName);

  const blobs = await makeBlobBackend();
  const provider = new MongoStorageProvider({ db, blobs, events });
  await provider.init();
  return { provider, client };
}

// Filesystem by default (local self-host); opt into GCS for horizontal scale.
//   RCOM_BLOB_BACKEND=gcs · RCOM_GCS_BUCKET=<bucket> · RCOM_GCS_KEY_PREFIX=<prefix/>
async function makeBlobBackend(): Promise<BlobBackend> {
  if ((process.env.RCOM_BLOB_BACKEND ?? "filesystem").toLowerCase() === "gcs") {
    const bucket = process.env.RCOM_GCS_BUCKET;
    if (!bucket) throw new Error("RCOM_GCS_BUCKET is required when RCOM_BLOB_BACKEND=gcs");
    const { GcsBlobBackend } = await import("./mongo/gcs_blob_backend.js");
    const blobs = new GcsBlobBackend({
      bucket,
      projectId: process.env.GCP_PROJECT_ID,
      keyPrefix: process.env.RCOM_GCS_KEY_PREFIX,
    });
    const h = await blobs.health();
    if (!h.ok) throw new Error(`GCS blob backend unhealthy: ${h.error}`);
    return blobs;
  }
  const blobs = new FilesystemBlobBackend(
    process.env.RCOM_BLOB_ROOT ?? join(homedir(), ".contextvault", "blobs"),
  );
  await blobs.init?.();
  return blobs;
}
