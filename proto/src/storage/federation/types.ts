// Federation contracts — Phase 6 of PLAN_usc_as_cv_substrate.md, SPEC §7.
//
// A FederationAdapter implements query fanout to a remote USC-conformant
// platform. v1 ships Cascade; Spatial Memory and future platforms slot in
// via the same interface, no other code changes required.

import type { UscQuery, UscHit } from "../types.js";

export interface FederationAdapter {
  /** Stable platform identifier matching what /api/usc/info returns remotely. */
  readonly platform: string;

  /** Which tiers this remote platform serves. The registry uses this to skip
   *  federation calls when the local query's tier filter excludes them. */
  readonly tiers: Array<"cognitive" | "temporal" | "spatial" | "agent">;

  /** Query the remote platform. Implementations MUST:
   *  - Forward X-Org-Id (the workspace_id) verbatim.
   *  - Apply their own auth header (per-remote credentials).
   *  - Respect a reasonable timeout (default 5s; remote platforms that don't
   *    respond should be dropped from the federated result, not fail the
   *    whole query — see SPEC §7.2).
   *  - Return UscHit[] in the canonical shape; the registry handles fusion.
   */
  query(workspaceId: string, q: UscQuery, opts?: { timeoutMs?: number }): Promise<UscHit[]>;

  /** Liveness check. Used by /health to surface federation status. */
  health(): Promise<{ ok: boolean; latency_ms?: number; error?: string }>;
}
