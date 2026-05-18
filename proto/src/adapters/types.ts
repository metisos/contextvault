// UscAdapter — the contract every USC ingestion pipeline implements.
//
// An adapter takes a raw source event (a Slack message, a dashboard upload, a
// Cascade event, a Splunk event, a drone capture, etc.) and produces a
// UscArtifact ready for cv_push. The reasoning engine queries CV through a
// uniform interface — the adapters are the polymorphic seam where source
// diversity collapses into one substrate.
//
// Three reference implementations ship here:
//   - manual_upload    (dashboard / API upload from a human)
//   - agent_write      (cv_push from an operator)
//   - legacy_artifact  (synthesizes USC for pre-USC artifacts during backfill)
//
// External adapters (live in their source-of-truth repos):
//   - slack_decision   (agentpattern) — Slack thread → decision artifact
//   - cascade_event    (cascade)      — Cascade temporal events
//   - drone_capture    (spatial)      — Spatial Memory primitives
//
// See docs/SPEC_usc_protocol.md §4 for the canonical UscPrimitive shape and
// docs/PLAN_usc_as_cv_substrate.md §"Adapter contract" for design rationale.

import type { UscPrimitiveBlock } from "../storage/types.js";

/**
 * A USC-shaped artifact ready for cv_push. Slimmer than UscPrimitive — this is
 * the producer side (what adapters emit); the storage layer handles the rest
 * (workspace_id stamping, identifier generation, embedding).
 */
export interface UscArtifact {
  /** Stable identifier within the workspace. Conventionally a ctx:// URI for
   *  cognitive artifacts; for raw events, a deterministic source-derived id. */
  uri: string;
  /** Human-friendly name. */
  name: string;
  /** MIME type. */
  content_type: string;
  /** The payload to embed in the content-addressed blob store. */
  content: Buffer | string;
  /** Full USC primitive — caller defines spatial/temporal/provenance/tier. */
  usc: UscPrimitiveBlock;
  /** Optional edges to existing artifacts (cites, supersedes, informed-by, etc.). */
  edges?: Array<{ target_uri: string; edge_type: string; summary?: string }>;
}

/**
 * Per-request context the adapter needs to produce a workspace-scoped UscArtifact.
 * Adapters that need LLM distillation (Slack decisions, customer call summaries)
 * receive `llm` here.
 */
export interface AdapterContext {
  workspace_id: string;
  /** The actor on whose behalf the adapter is running. Operator id for cv_push;
   *  human uid for dashboard upload; service id for ingestion pipelines. */
  actor_id: string;
  /** Default spatial frame for this workspace (null for remote-only orgs).
   *  Adapters may override with a more specific frame when they know one. */
  workspace_frame?: string | null;
  /** Optional LLM client for adapters that distill / classify raw events. */
  llm?: unknown;
}

export interface UscAdapter<RawEvent = unknown> {
  /** Stable identifier for this adapter — matches the source_type in produced
   *  primitives' provenance. */
  readonly source_type: string;

  /** True if this raw event is worth capturing (signal, not noise). Default
   *  implementations may return true unconditionally for adapters where every
   *  event matters (manual_upload, Cascade events); adapters over high-volume
   *  noisy sources (Slack) implement real LLM classification. */
  isSignal(event: RawEvent, ctx: AdapterContext): Promise<boolean>;

  /** Normalize the raw event into a UscArtifact ready to write. */
  normalize(event: RawEvent, ctx: AdapterContext): Promise<UscArtifact>;
}
