// Folders resource — folder metadata (owner-curated descriptions and
// owner_actor assignments). Owner-only writes; reads available to any
// org member.

import type { CVRequest } from "./client.js";
import * as s from "./schemas.js";
import type {
  DeleteFolderMetadataResponse,
  FolderMetadata,
  FolderMetadataListResponse,
} from "./types.js";

function encodePath(path: string): string {
  return path.replace(/^\/+|\/+$/g, "").split("/").map(encodeURIComponent).join("/");
}

function idemHeader(key?: string): Record<string, string> | undefined {
  return key ? { "Idempotency-Key": key } : undefined;
}

export function makeFolders(request: CVRequest) {
  return {
    /** All folder metadata rows for the workspace. */
    async list(opts?: { workspaceId?: string }): Promise<FolderMetadata[]> {
      const res = await request<FolderMetadataListResponse>({
        method: "GET",
        path: "/folders/metadata",
        workspaceId: opts?.workspaceId,
        responseSchema: s.FolderMetadataListResponseSchema,
      });
      return res.folders;
    },

    /** Fetch one folder's metadata. */
    async get(path: string, opts?: { workspaceId?: string }): Promise<FolderMetadata> {
      const res = await request<{ folder: FolderMetadata }>({
        method: "GET",
        path: `/folders/metadata/${encodePath(path)}`,
        workspaceId: opts?.workspaceId,
        responseSchema: s.FolderMetadataGetResponseSchema,
      });
      return res.folder;
    },

    /** Upsert folder metadata (description and/or owner_actor). Owner-only. */
    async upsert(
      path: string,
      input: {
        description?: string;
        owner_actor?: string | null;
        workspaceId?: string;
        idempotencyKey?: string;
      },
    ): Promise<FolderMetadata> {
      const { workspaceId, idempotencyKey, ...body } = input;
      const res = await request<{ folder: FolderMetadata }>({
        method: "PUT",
        path: `/folders/metadata/${encodePath(path)}`,
        body,
        headers: idemHeader(idempotencyKey),
        workspaceId,
        responseSchema: s.FolderMetadataGetResponseSchema,
      });
      return res.folder;
    },

    /** Delete folder metadata. Owner-only. */
    async remove(path: string, opts?: { workspaceId?: string; idempotencyKey?: string }): Promise<DeleteFolderMetadataResponse> {
      return request<DeleteFolderMetadataResponse>({
        method: "DELETE",
        path: `/folders/metadata/${encodePath(path)}`,
        headers: idemHeader(opts?.idempotencyKey),
        workspaceId: opts?.workspaceId,
      });
    },
  };
}

export type FoldersResource = ReturnType<typeof makeFolders>;
