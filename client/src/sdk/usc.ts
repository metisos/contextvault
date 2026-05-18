// USC protocol resource — Unified Spatiotemporal Coordinate query + info.
//
// Implements the SPEC §6 client-facing surface. Use this when you want
// time-windowed or cross-tier reasoning across CV's cognitive primitives
// (and, once federated, Cascade temporal + Spatial Memory spatial).
//
//   const hits = await client.usc.query({
//     temporal: { t_q: "2026-05-15T00:00:00Z", r_t: 7 * 86400 },
//     tier: "cognitive",
//     semantic_text: "data residency commitments",
//     limit: 10,
//   });
//
//   const info = await client.usc.info();
//   // → { platform: "contextvault", protocol_version: "1.0.0", tiers: ["cognitive", "agent"], ... }
//
// Full protocol spec: docs/SPEC_usc_protocol.md in the contextvault repo.

import type { CVRequest } from "./client.js";
import * as s from "./schemas.js";
import type { UscQuery, UscQueryResponse, UscPlatformInfo } from "./types.js";

export function makeUsc(request: CVRequest) {
  return {
    /**
     * Cross-tier USC query. Returns hits ranked by the Meridian match formula
     * (§6.5). Workspace-scoped via the client's configured workspaceId.
     */
    async query(query: UscQuery): Promise<UscQueryResponse> {
      return request<UscQueryResponse>({
        method: "POST",
        path: "/usc/query",
        body: query,
        responseSchema: s.UscQueryResponseSchema,
      });
    },

    /**
     * Platform capability declaration. Returns this CV daemon's USC conformance
     * level, tiers served, embedding configuration, and supported source types.
     * Used by federating platforms during discovery.
     */
    async info(): Promise<UscPlatformInfo> {
      return request<UscPlatformInfo>({
        method: "GET",
        path: "/usc/info",
        responseSchema: s.UscPlatformInfoSchema,
      });
    },
  };
}

export type UscResource = ReturnType<typeof makeUsc>;
