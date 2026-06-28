// GcsBlobBackend — Google Cloud Storage implementation of BlobBackend.
//
// Mirrors FilesystemBlobBackend's content-addressed, per-workspace layout, but
// stores bytes as GCS objects instead of local files. This removes the
// single-node local-disk cap so the Mongo path scales horizontally: any number
// of stateless daemon instances can share one bucket.
//
// Object key scheme (identical sharding to the filesystem backend, minus the
// local root):  {keyPrefix}{workspace_id}/blobs/{ab}/{cd}/{sha256[4:]}
//
// Selected via env (see factory.ts):
//   RCOM_BLOB_BACKEND=gcs
//   RCOM_GCS_BUCKET=<bucket>          (required)
//   RCOM_GCS_KEY_PREFIX=<prefix/>     (optional, default "")
//   GCP_PROJECT_ID / GOOGLE_APPLICATION_CREDENTIALS resolve ADC as usual.

import { Storage, type Bucket } from "@google-cloud/storage";
import type { BlobBackend } from "./blob_backend.js";

export interface GcsBlobOpts {
  bucket: string;
  projectId?: string;
  keyPrefix?: string;
}

export class GcsBlobBackend implements BlobBackend {
  private bucket: Bucket;
  private bucketName: string;
  private keyPrefix: string;

  constructor(opts: GcsBlobOpts) {
    if (!opts.bucket) throw new Error("GcsBlobBackend requires a bucket name (RCOM_GCS_BUCKET)");
    this.bucketName = opts.bucket;
    this.keyPrefix = opts.keyPrefix ?? "";
    const storage = new Storage(opts.projectId ? { projectId: opts.projectId } : {});
    this.bucket = storage.bucket(opts.bucket);
  }

  async health(): Promise<{ ok: boolean; latency_ms?: number; error?: string }> {
    const t0 = Date.now();
    try {
      const [exists] = await this.bucket.exists();
      if (!exists) return { ok: false, error: `GCS bucket ${this.bucketName} not found or inaccessible` };
      return { ok: true, latency_ms: Date.now() - t0 };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }

  async write(workspaceId: string, sha256: string, bytes: Buffer): Promise<void> {
    // Content-addressed: identical bytes => identical key, so a present object is
    // already correct. Skip the upload to stay idempotent and save egress.
    if (await this.exists(workspaceId, sha256)) return;
    await this.file(workspaceId, sha256).save(bytes, {
      resumable: false,
      metadata: { contentType: "application/octet-stream" },
    });
  }

  async read(workspaceId: string, sha256: string): Promise<Buffer | null> {
    try {
      const [buf] = await this.file(workspaceId, sha256).download();
      return buf;
    } catch (e) {
      // Only a genuine 404 means "no such blob". Surface everything else
      // (permissions, network) instead of masking it as a missing blob —
      // a silently-swallowed perms error would look like data loss.
      if ((e as { code?: number }).code === 404) return null;
      throw e;
    }
  }

  async exists(workspaceId: string, sha256: string): Promise<boolean> {
    const [exists] = await this.file(workspaceId, sha256).exists();
    return exists;
  }

  private file(workspaceId: string, sha256: string) {
    return this.bucket.file(this.keyFor(workspaceId, sha256));
  }

  private keyFor(workspaceId: string, sha256: string): string {
    // mirrors FilesystemBlobBackend.pathFor sharding
    return `${this.keyPrefix}${workspaceId}/blobs/${sha256.slice(0, 2)}/${sha256.slice(2, 4)}/${sha256.slice(4)}`;
  }
}
