// Shared USC default-computation. Both Sqlite and Mongo providers call this
// when WriteRequest doesn't carry an explicit usc block — guarantees the same
// defaults from both backends so production behavior is identical.
//
// The "USC for everyone" guarantee per PLAN_usc_as_cv_substrate.md Phase 1.4:
// every write produces a USC primitive, even legacy callers that don't know
// about USC. Adapters that DO know their source (Slack adapter, Cascade ingest)
// supply usc explicitly to get accurate tier + provenance + spatial coords.

import type { UscPrimitiveBlock, WriteRequest } from "./types.js";

const SYSTEM_AGENT_IDS = new Set(["metisos"]);

/**
 * Synthesize USC defaults from a WriteRequest. Used when write.usc is not provided.
 * Heuristic guesses tier + source_type from the actor identity convention:
 *   - actor_id starts with "op-" or is in SYSTEM_AGENT_IDS → tier=agent, source=agent_write
 *   - everything else (human uids from Firebase) → tier=cognitive, source=manual_upload
 *
 * Adapters that need more accurate USC should pass write.usc explicitly.
 */
export function defaultUscFor(write: WriteRequest): UscPrimitiveBlock {
  const now = new Date().toISOString();
  const isAgent =
    write.authorId.startsWith("op-") || SYSTEM_AGENT_IDS.has(write.authorId);
  return {
    spatial: null,                     // no inherent location for default writes
    temporal: { t: now, σt: 1 },        // 1s uncertainty — precise write timestamp
    provenance: {
      source_type: isAgent ? "agent_write" : "manual_upload",
      source_uri: write.uri,            // the artifact's own URI is the source of record
      fidelity: "medium",
      captured_at: now,
      captured_by: write.authorId,
    },
    tier: isAgent ? "agent" : "cognitive",
  };
}

/**
 * Resolve the final USC block to persist: caller-supplied if present, defaults otherwise.
 * Always returns a populated USC block (never null) for new writes.
 */
export function resolveUsc(write: WriteRequest): UscPrimitiveBlock {
  if (write.usc) {
    // Caller supplied; fill in captured_at if missing (caller-friendly default)
    return {
      ...write.usc,
      provenance: {
        ...write.usc.provenance,
        captured_at: write.usc.provenance.captured_at ?? new Date().toISOString(),
      },
    };
  }
  return defaultUscFor(write);
}
