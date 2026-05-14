// Catalog resource — hierarchical workspace / dept / folder catalogs.
//
// HISTORICAL GOTCHA: the wire shape returns:
//   workspace level — `departments: [{ name, artifact_count }]`  (NOT .dept)
//   dept level      — `folders: [...]`, `artifacts: [...]`
//   folder level    — `subfolders: [...]`, `artifacts: [...]`   (NOT folders)
// This was the silent-bug source for HTTP consumers before the typed SDK.
// The Zod schemas in schemas.ts pin these names; the daemon and clients
// can no longer drift.

import type { CVRequest } from "./client.js";
import * as s from "./schemas.js";
import type {
  CatalogStatsResponse,
  DeptCatalogResponse,
  FolderCatalogResponse,
  WorkspaceCatalogResponse,
} from "./types.js";

export function makeCatalog(request: CVRequest) {
  return {
    /** Top-level workspace catalog — departments + counts + metadata. */
    async workspace(opts?: { workspaceId?: string }): Promise<WorkspaceCatalogResponse> {
      return request<WorkspaceCatalogResponse>({
        method: "GET",
        path: "/catalog",
        workspaceId: opts?.workspaceId,
        responseSchema: s.WorkspaceCatalogResponseSchema,
      });
    },

    /** Lightweight stats (artifact count, edge count, dept count). */
    async stats(opts?: { workspaceId?: string }): Promise<CatalogStatsResponse> {
      return request<CatalogStatsResponse>({
        method: "GET",
        path: "/catalog/stats",
        workspaceId: opts?.workspaceId,
        responseSchema: s.CatalogStatsResponseSchema,
      });
    },

    /** Department catalog — folders + a sample of artifacts under one dept. */
    async dept(dept: string, opts?: { workspaceId?: string }): Promise<DeptCatalogResponse> {
      return request<DeptCatalogResponse>({
        method: "GET",
        path: `/catalog/dept/${encodeURIComponent(dept)}`,
        workspaceId: opts?.workspaceId,
        responseSchema: s.DeptCatalogResponseSchema,
      });
    },

    /** Folder catalog at an arbitrary nesting depth. Multi-segment paths
     *  are passed verbatim — the daemon's wildcard `:path*` accepts them. */
    async folder(path: string, opts?: { workspaceId?: string }): Promise<FolderCatalogResponse> {
      const cleaned = path.replace(/^\/+|\/+$/g, "");
      return request<FolderCatalogResponse>({
        method: "GET",
        path: `/catalog/folder/${cleaned.split("/").map(encodeURIComponent).join("/")}`,
        workspaceId: opts?.workspaceId,
        responseSchema: s.FolderCatalogResponseSchema,
      });
    },
  };
}

export type CatalogResource = ReturnType<typeof makeCatalog>;
