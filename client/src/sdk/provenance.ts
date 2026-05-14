// Provenance resource — append-only audit log of every read and write.

import type { CVRequest } from "./client.js";
import * as s from "./schemas.js";
import type { ProvenanceResponse, ProvenanceRow } from "./types.js";

export function makeProvenance(request: CVRequest) {
  return {
    /** Query provenance — by artifact URI, by actor, or both. */
    async query(opts?: {
      artifact?: string;
      actor?: string;
      limit?: number;
      workspaceId?: string;
    }): Promise<ProvenanceRow[]> {
      const res = await request<ProvenanceResponse>({
        method: "GET",
        path: "/provenance",
        query: { artifact: opts?.artifact, actor: opts?.actor, limit: opts?.limit },
        workspaceId: opts?.workspaceId,
        responseSchema: s.ProvenanceResponseSchema,
      });
      return res.provenance;
    },

    /** Convenience: rows for a single artifact (most common pattern). */
    async forUri(uri: string, opts?: { limit?: number; workspaceId?: string }): Promise<ProvenanceRow[]> {
      return this.query({ artifact: uri, limit: opts?.limit, workspaceId: opts?.workspaceId });
    },
  };
}

export type ProvenanceResource = ReturnType<typeof makeProvenance>;
