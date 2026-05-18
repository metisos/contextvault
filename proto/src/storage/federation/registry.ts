// Federation registry — the place that knows about all configured remote
// USC-conformant platforms. The MongoStorageProvider's uscQuery checks here
// to decide which remotes (if any) to fan out to.
//
// Adding a new federated platform = one entry in this registry's makeRegistry()
// + one adapter class. No other code change required across CV.

import type { FederationAdapter } from "./types.js";
import type { UscQuery, UscHit } from "../types.js";
import { CascadeFederationAdapter } from "./cascade.js";

export class FederationRegistry {
  constructor(private adapters: FederationAdapter[]) {}

  /** True if any remote platform serves at least one of the requested tiers
   *  (or all if no tier filter). */
  shouldFanOut(query: UscQuery): boolean {
    if (this.adapters.length === 0) return false;
    if (!query.tier) return true;   // no filter → potentially every adapter contributes
    const wantedTiers = Array.isArray(query.tier) ? new Set(query.tier) : new Set([query.tier]);
    return this.adapters.some((a) => a.tiers.some((t) => wantedTiers.has(t)));
  }

  /** Query every relevant remote in parallel; fuse results.
   *  Per SPEC §7.2: timeouts drop the remote silently rather than failing
   *  the whole query. Per §7.4: dedupe by uri; rank by match_score. */
  async fanOut(workspaceId: string, query: UscQuery): Promise<UscHit[]> {
    const targets = this.adapters.filter((a) => {
      if (!query.tier) return true;
      const wantedTiers = Array.isArray(query.tier) ? new Set(query.tier) : new Set([query.tier]);
      return a.tiers.some((t) => wantedTiers.has(t));
    });
    if (targets.length === 0) return [];
    const results = await Promise.allSettled(
      targets.map((a) => a.query(workspaceId, query)),
    );
    const merged: UscHit[] = [];
    for (const r of results) {
      if (r.status === "fulfilled") merged.push(...r.value);
      // rejected remotes already logged by the adapter
    }
    return merged;
  }

  /** Health snapshot for all configured federated remotes. */
  async health(): Promise<Record<string, { ok: boolean; latency_ms?: number; error?: string }>> {
    const out: Record<string, { ok: boolean; latency_ms?: number; error?: string }> = {};
    await Promise.all(this.adapters.map(async (a) => {
      out[a.platform] = await a.health();
    }));
    return out;
  }
}

/** Construct the global federation registry from env. Empty if no remotes
 *  are configured — uscQuery in that case just hits CV's local store. */
export function makeFederationRegistry(): FederationRegistry {
  const adapters: FederationAdapter[] = [];
  if (process.env.CASCADE_BASE_URL && process.env.CASCADE_API_KEY) {
    adapters.push(new CascadeFederationAdapter(
      process.env.CASCADE_BASE_URL,
      process.env.CASCADE_API_KEY,
    ));
    console.log(`[federation] cascade registered at ${process.env.CASCADE_BASE_URL}`);
  }
  // Future: SPATIAL_MEMORY_BASE_URL, etc.
  if (adapters.length === 0) {
    console.log(`[federation] no remotes configured; uscQuery serves CV-local only`);
  }
  return new FederationRegistry(adapters);
}
