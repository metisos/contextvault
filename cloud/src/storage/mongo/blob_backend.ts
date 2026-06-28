// BlobBackend — pluggable byte storage for the Mongo path.
//
// Today: FilesystemBlobBackend stores blobs in a local content-addressed
// directory with a per-workspace prefix. This preserves the same layout
// today's BlobStore uses, while adding workspace_id segmentation so per-tenant
// deletion is one rmtree.
//
// Tomorrow: GcsBlobBackend implements the same interface against a GCS bucket.
// Swap is a one-class change — no other code depends on the backend choice.

import { mkdir, readFile, writeFile, access } from "node:fs/promises";
import { constants as fsc } from "node:fs";
import { join } from "node:path";

export interface BlobBackend {
  init?(): Promise<void>;
  health(): Promise<{ ok: boolean; latency_ms?: number; error?: string }>;
  write(workspaceId: string, sha256: string, bytes: Buffer): Promise<void>;
  read(workspaceId: string, sha256: string): Promise<Buffer | null>;
  exists(workspaceId: string, sha256: string): Promise<boolean>;
}

export class FilesystemBlobBackend implements BlobBackend {
  constructor(private root: string) {}

  async init(): Promise<void> {
    await mkdir(this.root, { recursive: true });
  }

  async health(): Promise<{ ok: boolean; latency_ms?: number; error?: string }> {
    const t0 = Date.now();
    try {
      await access(this.root, fsc.R_OK | fsc.W_OK);
      return { ok: true, latency_ms: Date.now() - t0 };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }

  async write(workspaceId: string, sha256: string, bytes: Buffer): Promise<void> {
    const { dir, path } = this.pathFor(workspaceId, sha256);
    await mkdir(dir, { recursive: true });
    if (await this.exists(workspaceId, sha256)) return; // idempotent
    await writeFile(path, bytes);
  }

  async read(workspaceId: string, sha256: string): Promise<Buffer | null> {
    const { path } = this.pathFor(workspaceId, sha256);
    try {
      return await readFile(path);
    } catch {
      return null;
    }
  }

  async exists(workspaceId: string, sha256: string): Promise<boolean> {
    const { path } = this.pathFor(workspaceId, sha256);
    try {
      await access(path, fsc.R_OK);
      return true;
    } catch {
      return false;
    }
  }

  private pathFor(workspaceId: string, sha256: string): { dir: string; path: string } {
    // {root}/{workspace_id}/blobs/{ab}/{cd}/{sha}
    const dir = join(this.root, workspaceId, "blobs", sha256.slice(0, 2), sha256.slice(2, 4));
    return { dir, path: join(dir, sha256.slice(4)) };
  }
}
