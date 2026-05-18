// legacy_artifact — synthesizes a USC primitive for an artifact that pre-dates
// USC (i.e. its `usc` field is null). Used by proto/scripts/backfill-usc.ts
// during Phase 4 to populate every existing artifact's USC block in one pass.
//
// Heuristic mapping from pre-USC fields:
//   tier:                always "cognitive" (everything currently in CV pre-USC
//                        is human-authored or agent-authored cognitive content;
//                        Cascade temporal events and Spatial Memory primitives
//                        arrive natively shaped post-USC)
//   temporal.t:          the version's created_at — accurate to the second
//   temporal.σt:         derived from doc_kind — postmortems are about a
//                        specific incident (small σt); design docs are about an
//                        ongoing strategy (large σt); notes are medium
//   spatial:             null — pre-USC artifacts never had spatial coordinates
//   provenance:
//     source_type:       "legacy" — distinguishes backfilled USC from
//                        natively-captured USC; consumers may filter
//     source_uri:        the artifact's own URI (it is its own source of record)
//     fidelity:          "medium" — we're inferring, not capturing
//     captured_at:       version.created_at (when CV first saw it)
//     captured_by:       version.author_id

import type { UscPrimitiveBlock } from "../storage/types.js";

/** Input shape for the backfill — the fields of an existing version row. */
export interface LegacyArtifactInput {
  uri: string;
  version_created_at: string;        // version.created_at
  version_author_id: string;         // version.author_id
  doc_kind: string | null;
}

/** Derive a USC primitive from legacy artifact metadata. Pure function — no I/O. */
export function deriveLegacyUsc(input: LegacyArtifactInput): UscPrimitiveBlock {
  return {
    spatial: null,
    temporal: {
      t: input.version_created_at,
      σt: temporalUncertaintyFor(input.doc_kind),
    },
    provenance: {
      source_type: "legacy",
      source_uri: input.uri,
      fidelity: "medium",
      captured_at: input.version_created_at,
      captured_by: input.version_author_id,
    },
    tier: "cognitive",
  };
}

/**
 * Map doc_kind to a sensible temporal uncertainty (in seconds). Captures the
 * intuition that some artifacts refer to specific moments (small σt) while
 * others refer to ongoing strategies (large σt).
 *
 * The values are heuristic; downstream consumers should treat them as
 * order-of-magnitude estimates rather than precise confidence intervals.
 */
function temporalUncertaintyFor(doc_kind: string | null): number {
  switch (doc_kind) {
    case "postmortem":   return 3600;     // 1 hour — postmortems reference a specific incident
    case "report":       return 86400;    // 1 day — reports cover a specific period
    case "adr":          return 86400;    // 1 day — decisions made at a known time
    case "contract":     return 86400;    // 1 day — signed on a specific date
    case "brief":        return 7 * 86400; // 1 week — briefs frame a campaign or quarter
    case "notes":        return 86400;    // 1 day — note-taking session
    case "design-doc":   return 30 * 86400; // ~1 month — design evolves
    case "document":
    default:             return 30 * 86400; // ~1 month — assume general-purpose doc
  }
}
