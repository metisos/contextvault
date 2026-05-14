// Edges resource — typed first-class records linking artifacts.
// Edge types: cites, derives, supersedes, contains, implements,
// informed-by, flagged-for-review (and arbitrary new types).

import type { CVRequest } from "./client.js";
import * as s from "./schemas.js";
import type {
  CreateEdgeResponse,
  Edge,
  EdgeListAllResponse,
  EdgeListResponse,
  EdgeNeighborsResponse,
} from "./types.js";

export interface CreateEdgeInput {
  source_uri: string;
  target_uri: string;
  edge_type: string;
  summary?: string;
  workspaceId?: string;
  /** Idempotency-Key header — safe to retry without dupes. */
  idempotencyKey?: string;
}

export interface QueryEdgesInput {
  source?: string;
  target?: string;
  type?: string;
  workspaceId?: string;
}

function idemHeader(key?: string): Record<string, string> | undefined {
  return key ? { "Idempotency-Key": key } : undefined;
}

export function makeEdges(request: CVRequest) {
  return {
    /** Create a typed edge. */
    async create(input: CreateEdgeInput): Promise<CreateEdgeResponse> {
      const { workspaceId, idempotencyKey, ...body } = input;
      return request<CreateEdgeResponse>({
        method: "POST",
        path: "/edges",
        body,
        headers: idemHeader(idempotencyKey),
        workspaceId,
        responseSchema: s.CreateEdgeResponseSchema,
      });
    },

    /** Delete one edge by its (source, target, type) triple. */
    async remove(
      source: string,
      target: string,
      type: string,
      opts?: { workspaceId?: string; idempotencyKey?: string },
    ): Promise<{ removed: true }> {
      return request<{ removed: true }>({
        method: "DELETE",
        path: "/edges",
        query: { source, target, type },
        headers: idemHeader(opts?.idempotencyKey),
        workspaceId: opts?.workspaceId,
      });
    },

    /** Query edges by source URI, target URI, or both — optionally filtered by type. */
    async query(input: QueryEdgesInput): Promise<Edge[]> {
      const { workspaceId, ...query } = input;
      const res = await request<EdgeListResponse>({
        method: "GET",
        path: "/edges",
        query,
        workspaceId,
        responseSchema: s.EdgeListResponseSchema,
      });
      return res.edges;
    },

    /** Workspace-wide edge list, paginated by rowid cursor. */
    async listAll(opts?: { limit?: number; cursor?: number; workspaceId?: string }): Promise<EdgeListAllResponse> {
      return request<EdgeListAllResponse>({
        method: "GET",
        path: "/edges/all",
        query: { limit: opts?.limit, cursor: opts?.cursor },
        workspaceId: opts?.workspaceId,
        responseSchema: s.EdgeListAllResponseSchema,
      });
    },

    /** BFS edge walk from a URI (up to 3 hops). */
    async neighbors(uri: string, opts?: { hops?: 1 | 2 | 3; workspaceId?: string }): Promise<EdgeNeighborsResponse> {
      return request<EdgeNeighborsResponse>({
        method: "GET",
        path: "/edges/neighbors",
        query: { uri, hops: opts?.hops },
        workspaceId: opts?.workspaceId,
        responseSchema: s.EdgeNeighborsResponseSchema,
      });
    },
  };
}

export type EdgesResource = ReturnType<typeof makeEdges>;
