// Permissions resource — grants, effective-permission queries, and the
// explain endpoint used for debugging deny decisions.

import type { CVRequest } from "./client.js";
import * as s from "./schemas.js";
import type {
  CreateGrantRequest,
  CreateGrantResponse,
  EffectivePermissionsResponse,
  ExplainPermissionResponse,
  Grant,
  RevokeGrantResponse,
} from "./types.js";

function idemHeader(key?: string): Record<string, string> | undefined {
  return key ? { "Idempotency-Key": key } : undefined;
}

export function makePermissions(request: CVRequest) {
  return {
    /** Create a grant — pattern + ops, scoped to an actor_id or agent_class. */
    async create(input: CreateGrantRequest, opts?: { idempotencyKey?: string }): Promise<CreateGrantResponse> {
      return request<CreateGrantResponse>({
        method: "POST",
        path: "/permissions",
        body: input,
        headers: idemHeader(opts?.idempotencyKey),
        responseSchema: s.CreateGrantResponseSchema,
      });
    },

    /** List grants (optionally filtered). */
    async list(opts?: {
      org_id?: string;
      actor_id?: string;
      agent_class?: string;
      pattern_prefix?: string;
    }): Promise<Grant[]> {
      const res = await request<{ grants: Grant[] }>({
        method: "GET",
        path: "/permissions",
        query: opts,
      });
      return res.grants;
    },

    /** Revoke a single grant by id. Refuses to revoke owner-wide grants. */
    async revoke(id: number, opts?: { idempotencyKey?: string }): Promise<RevokeGrantResponse> {
      return request<RevokeGrantResponse>({
        method: "DELETE",
        path: `/permissions/${id}`,
        headers: idemHeader(opts?.idempotencyKey),
        responseSchema: s.RevokeGrantResponseSchema,
      });
    },

    /** Compute effective permissions for an actor against an org. */
    async effective(opts: {
      actor_id: string;
      org_id: string;
      op?: "read" | "write";
      limit?: number;
    }): Promise<EffectivePermissionsResponse> {
      return request<EffectivePermissionsResponse>({
        method: "GET",
        path: "/permissions/effective",
        query: opts,
        responseSchema: s.EffectivePermissionsResponseSchema,
      });
    },

    /** Explain a single allow/deny decision — useful when an agent
     *  unexpectedly hits 403. */
    async explain(opts: {
      actor_id: string;
      uri: string;
      op: "read" | "write";
    }): Promise<ExplainPermissionResponse> {
      return request<ExplainPermissionResponse>({
        method: "GET",
        path: "/permissions/explain",
        query: opts,
        responseSchema: s.ExplainPermissionResponseSchema,
      });
    },
  };
}

export type PermissionsResource = ReturnType<typeof makePermissions>;
