// CascadeFederationAdapter — federates USC queries to Cascade (the temporal
// tier reference platform). Cascade's HTTP endpoint is specified in
// SPEC_usc_protocol.md Appendix B; it lives at https://cascade.metisos.co/api/usc/query.
//
// Lifecycle:
//   - Wired up only when CASCADE_BASE_URL is set in env (otherwise the
//     registry skips it; uscQuery against CV alone still works).
//   - Per-request auth via CASCADE_API_KEY (a credential Cascade issues to CV
//     for federation). Cascade-side issuance is a SETUP step documented in
//     docs/RUNBOOK_cloud_ops.md.
//
// This adapter doesn't translate USC queries — Cascade implements the
// canonical UscQuery shape per SPEC §6.1, so we forward as-is and parse the
// response per SPEC §6.1 UscQueryResponse.

import type { FederationAdapter } from "./types.js";
import type { UscQuery, UscHit } from "../types.js";

const DEFAULT_TIMEOUT_MS = 5000;

export class CascadeFederationAdapter implements FederationAdapter {
  readonly platform = "cascade";
  readonly tiers = ["temporal"] as const as Array<"cognitive" | "temporal" | "spatial" | "agent">;

  constructor(
    private baseUrl: string,
    private apiKey: string,
  ) {}

  async query(workspaceId: string, q: UscQuery, opts?: { timeoutMs?: number }): Promise<UscHit[]> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    try {
      const res = await fetch(`${this.baseUrl.replace(/\/$/, "")}/api/usc/query`, {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${this.apiKey}`,
          "X-Org-Id": workspaceId,
          "X-USC-Caller": "contextvault",
          "Content-Type": "application/json",
        },
        body: JSON.stringify(q),
        signal: controller.signal,
      });
      if (!res.ok) {
        // Per SPEC §7.2: federated remote failures don't fail the whole query.
        // The registry logs + drops this remote's contribution.
        console.warn(`[federation:cascade] query failed: ${res.status} ${res.statusText}`);
        return [];
      }
      const body = (await res.json()) as { hits: UscHit[]; total?: number; platform?: string };
      if (!Array.isArray(body.hits)) {
        console.warn(`[federation:cascade] malformed response: missing hits[]`);
        return [];
      }
      return body.hits;
    } catch (e) {
      const aborted = (e as { name?: string })?.name === "AbortError";
      console.warn(`[federation:cascade] ${aborted ? "timeout" : (e as Error).message}`);
      return [];
    } finally {
      clearTimeout(timeout);
    }
  }

  async health(): Promise<{ ok: boolean; latency_ms?: number; error?: string }> {
    const t0 = Date.now();
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3000);
      try {
        const res = await fetch(`${this.baseUrl.replace(/\/$/, "")}/api/usc/info`, {
          headers: { "Authorization": `Bearer ${this.apiKey}` },
          signal: controller.signal,
        });
        return res.ok
          ? { ok: true, latency_ms: Date.now() - t0 }
          : { ok: false, error: `HTTP ${res.status}` };
      } finally {
        clearTimeout(timeout);
      }
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }
}
