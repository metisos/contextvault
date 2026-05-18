// Zod schemas for every Context Vault wire shape. Single source of truth —
// the SDK's TypeScript types are inferred from here, and the daemon's
// OpenAPI 3.1 spec is generated from these same schemas (Part B of
// docs/PLAN_cv_resilience.md).
//
// Naming convention:
//   *Schema   — the runtime-validated wire shape
//   * (in types.ts) — the inferred TS type
//
// Keep field ordering / optionality identical to what the daemon emits.
// If you change a field name here, you're changing the wire contract.

import { z } from "zod";

// ─── Shared primitives ─────────────────────────────────────────────────────

export const CtxUriSchema = z
  .string()
  .regex(/^ctx:\/\/[^/]+\/.+$/, "must be ctx://{org}/...");

export const IsoDateTimeSchema = z.string();

export const ActorTypeSchema = z.enum(["human", "agent", "operator"]);
export const OperationSchema = z.enum(["read", "write"]);

// ─── Error envelope ────────────────────────────────────────────────────────
//
// Every error response from the daemon conforms to this shape after the
// Part E unification. Pre-E rows still surface {error, reason} only; the
// client treats the extra fields as optional and falls back gracefully.
export const ErrorEnvelopeSchema = z.object({
  error: z.string(),
  reason: z.string().optional(),
  code: z.string().optional(),
  message: z.string().optional(),
  status: z.number().int().optional(),
  retryable: z.boolean().optional(),
  context: z.record(z.unknown()).optional(),
});

// ─── Artifacts ─────────────────────────────────────────────────────────────

export const ArtifactSchema = z.object({
  uri: CtxUriSchema,
  name: z.string(),
  content_type: z.string(),
  head_version: z.number().int().positive(),
  created_at: IsoDateTimeSchema,
  deleted_at: IsoDateTimeSchema.nullable(),
});

export const VersionSchema = z.object({
  version: z.number().int().positive(),
  author_id: z.string(),
  summary: z.string(),
  content_hash: z.string(),
  content_bytes: z.number().int().nonnegative(),
  created_at: IsoDateTimeSchema,
  headline: z.string().nullable(),
  first_paragraph: z.string().nullable(),
  word_count: z.number().int().nullable(),
  doc_kind: z.string().nullable(),
});

export const VersionMinimalSchema = z.object({
  version: z.number().int().positive(),
  author_id: z.string(),
  summary: z.string(),
  content_hash: z.string(),
  content_bytes: z.number().int().nonnegative(),
  created_at: IsoDateTimeSchema,
});

export const MetadataSchema = z.object({
  headline: z.string().nullable(),
  first_paragraph: z.string().nullable(),
  word_count: z.number().int().nullable(),
  doc_kind: z.string().nullable(),
});

export const CreateArtifactRequestSchema = z.object({
  uri: CtxUriSchema,
  name: z.string().min(1),
  content_type: z.string().min(1),
  content: z.string().optional(),
  content_b64: z.string().optional(),
  summary: z.string().optional(),
});

export const CreateArtifactResponseSchema = z.object({
  artifact: ArtifactSchema,
  version: z.number().int().positive(),
  extracted: z.boolean(),
  metadata: MetadataSchema,
});

export const GetArtifactResponseSchema = z.object({
  artifact: ArtifactSchema,
  version: VersionSchema,
  content: z.string(),
  extracted: z.boolean(),
});

export const UpdateArtifactRequestSchema = z.object({
  content: z.string(),
  summary: z.string().optional(),
});

export const UpdateArtifactResponseSchema = z.object({
  uri: CtxUriSchema,
  version: z.number().int().positive(),
  previous_version: z.number().int().positive(),
  metadata: MetadataSchema,
});

export const DeleteArtifactResponseSchema = z.object({
  uri: CtxUriSchema,
  deleted_at: IsoDateTimeSchema,
});

export const ArtifactHistoryResponseSchema = z.object({
  uri: CtxUriSchema,
  versions: z.array(VersionMinimalSchema),
});

export const ArtifactListResponseSchema = z.object({
  artifacts: z.array(ArtifactSchema),
});

export const MoveArtifactRequestSchema = z.object({
  from_uri: CtxUriSchema,
  to_uri: CtxUriSchema,
});

export const MoveArtifactResponseSchema = z.object({
  from_uri: CtxUriSchema,
  to_uri: CtxUriSchema,
  version: z.number().int().positive(),
  moved_at: IsoDateTimeSchema,
});

// ─── Neighborhood (graph walk) ─────────────────────────────────────────────

export const NeighborhoodEdgeSchema = z.object({
  source_uri: CtxUriSchema,
  target_uri: CtxUriSchema,
  type: z.string(),
  distance_from_origin: z.number().int().nonnegative(),
});

export const NeighborhoodNodeEdgesSchema = z.object({
  outbound: z.array(z.object({ type: z.string(), target_uri: CtxUriSchema })),
  inbound: z.array(z.object({ type: z.string(), source_uri: CtxUriSchema })),
});

export const NeighborhoodNodeSchema = z.object({
  uri: CtxUriSchema,
  name: z.string(),
  headline: z.string().nullable(),
  first_paragraph: z.string().nullable(),
  doc_kind: z.string(),
  word_count: z.number().int().nullable(),
  content_type: z.string(),
  head_version: z.number().int().positive(),
  byte_count: z.number().int().nonnegative(),
  created_at: IsoDateTimeSchema,
  updated_at: IsoDateTimeSchema,
  edges: NeighborhoodNodeEdgesSchema,
  distance_from_origin: z.number().int().nonnegative(),
});

export const NeighborhoodResponseSchema = z.object({
  origin_uri: CtxUriSchema,
  hops: z.number().int().min(1).max(3),
  nodes: z.array(NeighborhoodNodeSchema),
  edges: z.array(NeighborhoodEdgeSchema),
  truncated: z.boolean(),
});

// ─── Search ────────────────────────────────────────────────────────────────

export const SearchHitSchema = z.object({
  uri: CtxUriSchema,
  name: z.string(),
  snippet: z.string(),
  score: z.number(),
  matched_in: z.array(z.enum(["name", "headline", "first_paragraph", "content"])),
  doc_kind: z.string().nullable(),
});

export const SearchResponseSchema = z.object({
  query: z.string(),
  total: z.number().int().nonnegative(),
  hits: z.array(SearchHitSchema),
});

// ─── Catalog ───────────────────────────────────────────────────────────────

export const DepartmentSummarySchema = z.object({
  name: z.string(),
  description: z.string().nullable().optional(),
  artifact_count: z.number().int().nonnegative(),
  folder_count: z.number().int().nonnegative().optional(),
});

export const FolderSummarySchema = z.object({
  path: z.string(),
  name: z.string().optional(),
  description: z.string().nullable().optional(),
  artifact_count: z.number().int().nonnegative(),
  subfolder_count: z.number().int().nonnegative().optional(),
});

export const ArtifactCardSchema = z.object({
  uri: CtxUriSchema,
  name: z.string(),
  headline: z.string().nullable(),
  first_paragraph: z.string().nullable(),
  doc_kind: z.string(),
  word_count: z.number().int().nullable(),
  content_type: z.string(),
  head_version: z.number().int().positive(),
  byte_count: z.number().int().nonnegative(),
  created_at: IsoDateTimeSchema,
  updated_at: IsoDateTimeSchema,
});

export const WorkspaceCatalogResponseSchema = z.object({
  name: z.string().optional(),
  description: z.string().nullable().optional(),
  aboutMission: z.string().nullable().optional(),
  voiceConventions: z.string().nullable().optional(),
  glossary: z.string().nullable().optional(),
  extraMarkdown: z.string().nullable().optional(),
  departments: z.array(DepartmentSummarySchema),
  artifact_count: z.number().int().nonnegative(),
  edge_count: z.number().int().nonnegative(),
  generated_at: IsoDateTimeSchema,
});

export const CatalogStatsResponseSchema = z.object({
  org_id: z.string(),
  artifact_count: z.number().int().nonnegative(),
  edge_count: z.number().int().nonnegative(),
  department_count: z.number().int().nonnegative(),
  generated_at: IsoDateTimeSchema,
});

export const DeptCatalogResponseSchema = z.object({
  metadata: z.object({
    name: z.string(),
    description: z.string().nullable().optional(),
  }),
  folders: z.array(FolderSummarySchema),
  artifacts: z.array(ArtifactCardSchema),
});

export const FolderCatalogResponseSchema = z.object({
  metadata: z.object({
    path: z.string(),
    description: z.string().nullable().optional(),
  }),
  artifacts: z.array(ArtifactCardSchema),
  subfolders: z.array(FolderSummarySchema),
});

// ─── Edges ─────────────────────────────────────────────────────────────────

export const EdgeSchema = z.object({
  source_uri: CtxUriSchema,
  target_uri: CtxUriSchema,
  edge_type: z.string(),
  author_id: z.string(),
  summary: z.string().nullable(),
  created_at: IsoDateTimeSchema,
});

export const CreateEdgeRequestSchema = z.object({
  source_uri: CtxUriSchema,
  target_uri: CtxUriSchema,
  edge_type: z.string().min(1),
  summary: z.string().optional(),
});

export const CreateEdgeResponseSchema = z.object({
  edge: EdgeSchema,
});

export const EdgeListResponseSchema = z.object({
  edges: z.array(EdgeSchema),
});

export const EdgeListAllResponseSchema = z.object({
  edges: z.array(EdgeSchema),
  next_cursor: z.number().int().nullable(),
});

export const EdgeNeighborsResponseSchema = z.object({
  uri: CtxUriSchema,
  hops: z.number().int().min(1).max(3),
  edges: z.array(EdgeSchema),
  truncated: z.boolean(),
});

// ─── Workers / Actors ──────────────────────────────────────────────────────

export const ActorSchema = z.object({
  actor_id: z.string(),
  actor_type: ActorTypeSchema,
  name: z.string(),
  agent_class: z.string().nullable(),
  description: z.string().nullable(),
  watch_pattern: z.string().nullable(),
  last_seen_at: IsoDateTimeSchema.nullable(),
  created_at: IsoDateTimeSchema,
});

export const WorkerSchema = ActorSchema.extend({
  online: z.boolean().nullable(),
  is_system: z.boolean(),
});

export const AgentWorkerSchema = WorkerSchema.extend({
  invocations_24h: z.number().int().nonnegative(),
  ok_24h: z.number().int().nonnegative(),
  avg_latency_ms: z.number().nullable(),
});

export const WorkersListResponseSchema = z.object({
  workers: z.array(WorkerSchema),
});

export const OperatorsListResponseSchema = z.object({
  operators: z.array(WorkerSchema),
});

export const AgentsListResponseSchema = z.object({
  agents: z.array(AgentWorkerSchema),
});

export const CreateActorRequestSchema = z.object({
  actor_id: z.string().min(1),
  actor_type: ActorTypeSchema,
  name: z.string().min(1),
  agent_class: z.string().optional(),
  description: z.string().optional(),
  watch_pattern: z.string().optional(),
});

export const HeartbeatResponseSchema = z.object({
  actor_id: z.string(),
  last_seen_at: IsoDateTimeSchema,
});

// ─── Provenance ────────────────────────────────────────────────────────────

export const ProvenanceRowSchema = z.object({
  id: z.number().int(),
  actor_id: z.string(),
  operation: z.string(),
  artifact_uri: CtxUriSchema,
  version: z.number().int().nullable(),
  created_at: IsoDateTimeSchema,
});

export const ProvenanceResponseSchema = z.object({
  provenance: z.array(ProvenanceRowSchema),
});

// ─── Folders metadata ──────────────────────────────────────────────────────

export const FolderMetadataSchema = z.object({
  org_id: z.string(),
  folder_path: z.string(),
  description: z.string().nullable(),
  owner_actor: z.string().nullable(),
  created_at: IsoDateTimeSchema,
  updated_at: IsoDateTimeSchema,
});

export const FolderMetadataListResponseSchema = z.object({
  folders: z.array(FolderMetadataSchema),
});

export const FolderMetadataGetResponseSchema = z.object({
  folder: FolderMetadataSchema,
});

export const UpsertFolderMetadataRequestSchema = z.object({
  description: z.string().optional(),
  owner_actor: z.string().nullable().optional(),
});

export const DeleteFolderMetadataResponseSchema = z.object({
  ok: z.literal(true),
  removed_path: z.string(),
});

// ─── Permissions / Grants ──────────────────────────────────────────────────

export const GrantSchema = z.object({
  id: z.number().int(),
  actor_id: z.string().nullable(),
  agent_class: z.string().nullable(),
  artifact_pattern: z.string(),
  operations: z.array(OperationSchema),
  created_at: IsoDateTimeSchema,
});

export const GrantListResponseSchema = z.object({
  grants: z.array(GrantSchema),
});

export const CreateGrantRequestSchema = z
  .object({
    artifact_pattern: z.string().min(1),
    operations: z.union([OperationSchema, z.array(OperationSchema)]),
    actor_id: z.string().optional(),
    agent_class: z.string().optional(),
    org_id: z.string().optional(),
  })
  .refine((g) => !!(g.actor_id || g.agent_class), {
    message: "actor_id or agent_class required",
  });

export const CreateGrantResponseSchema = z.object({
  grant_id: z.number().int(),
});

export const RevokeGrantResponseSchema = z.object({
  ok: z.literal(true),
  removed_id: z.number().int(),
});

export const EffectivePermissionsResponseSchema = z.object({
  actor_id: z.string(),
  org_id: z.string(),
  op: OperationSchema,
  total_artifacts: z.number().int().nonnegative(),
  matched: z.number().int().nonnegative(),
  sample: z.array(z.object({ uri: CtxUriSchema, name: z.string() })),
});

export const ExplainPermissionResponseSchema = z.object({
  allowed: z.boolean(),
  reason: z.string(),
  grant_id: z.number().int().nullable(),
});

// ─── Chat ──────────────────────────────────────────────────────────────────

export const ChatMessageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string(),
});

export const ChatRequestSchema = z.object({
  messages: z.array(ChatMessageSchema),
});

export const ChatWriteSchema = z.object({
  tool: z.string(),
  ok: z.boolean(),
  uri: CtxUriSchema.optional(),
  detail: z.unknown().optional(),
});

export const ChatUsageSchema = z.object({
  input_tokens: z.number().int().nonnegative(),
  output_tokens: z.number().int().nonnegative(),
  cache_read_input_tokens: z.number().int().nonnegative(),
  cache_creation_input_tokens: z.number().int().nonnegative(),
});

export const ChatResponseSchema = z.object({
  reply: z.string(),
  context_artifacts: z.number().int().nonnegative(),
  context_edges: z.number().int().nonnegative(),
  model: z.string(),
  writes: z.array(ChatWriteSchema),
  usage: ChatUsageSchema,
});

// ─── Subscriptions / Change events ─────────────────────────────────────────

export const ChangeEventTypeSchema = z.enum([
  "artifact.created",
  "artifact.updated",
  "artifact.deleted",
  "artifact.moved",
  "artifact.metadata_extracted",
  "edge.created",
  "edge.removed",
  "folder.metadata_changed",
]);

export const ChangeEventSchema = z.object({
  event_id: z.string(),
  event_type: ChangeEventTypeSchema,
  artifact_uri: CtxUriSchema.optional(),
  version: z.number().int().optional(),
  previous_version: z.number().int().optional(),
  from_uri: CtxUriSchema.optional(),
  to_uri: CtxUriSchema.optional(),
  source_uri: CtxUriSchema.optional(),
  target_uri: CtxUriSchema.optional(),
  edge_type: z.string().optional(),
  folder_path: z.string().optional(),
  author_id: z.string().optional(),
  summary: z.string().optional(),
  created_at: IsoDateTimeSchema,
});

// ─── Health ────────────────────────────────────────────────────────────────

export const HealthResponseSchema = z.object({
  ok: z.literal(true),
  version: z.string(),
  spec: z.string(),
});

// ─── USC (Unified Spatiotemporal Coordinate) protocol — SPEC v1.0.0 ────────
//
// Canonical types for the protocol every MetisOS world-model platform
// implements. CV is the cognitive-tier reference implementation; this SDK
// surfaces the same shapes to anyone building against it (operators in
// agentpattern, external tools, future platforms).
//
// Full spec: docs/SPEC_usc_protocol.md in the contextvault repo.

export const UscTierSchema = z.enum(["cognitive", "temporal", "spatial", "agent"]);

export const UscSpatialSchema = z.object({
  s: z.tuple([z.number(), z.number(), z.number()]),
  frame: z.string(),
  σs: z.number(),
});

export const UscTemporalSchema = z.object({
  t: IsoDateTimeSchema,
  σt: z.number(),
});

export const UscProvenanceSchema = z.object({
  source_type: z.string(),
  source_uri: z.string(),
  derivation_chain: z
    .array(
      z.object({
        primitive_identifier: z.string(),
        platform: z.string().optional(),
        relation: z.string(),
      }),
    )
    .optional(),
  fidelity: z.enum(["high", "medium", "low", "projected"]),
  captured_at: IsoDateTimeSchema.optional(),
  captured_by: z.string().optional(),
});

export const UscPrimitiveBlockSchema = z.object({
  spatial: UscSpatialSchema.nullable(),
  temporal: UscTemporalSchema,
  provenance: UscProvenanceSchema,
  tier: UscTierSchema,
});

export const UscQuerySchema = z.object({
  spatial: z
    .object({
      s_q: z.tuple([z.number(), z.number(), z.number()]),
      frame: z.string(),
      r_s: z.number(),
    })
    .optional(),
  temporal: z
    .object({
      t_q: IsoDateTimeSchema,
      r_t: z.number(),
    })
    .optional(),
  tier: z.union([UscTierSchema, z.array(UscTierSchema)]).optional(),
  semantic_text: z.string().optional(),
  source_type: z.union([z.string(), z.array(z.string())]).optional(),
  limit: z.number().int().min(1).max(100).optional(),
  threshold: z.number().min(0).max(1).optional(),
  include_aspatial: z.boolean().optional(),
  include_projected: z.boolean().optional(),
});

export const UscHitSchema = z.object({
  primitive: z.object({
    workspace_id: z.string(),
    uri: z.string(),
    name: z.string(),
    tier: UscTierSchema,
    temporal: UscTemporalSchema,
    spatial: UscSpatialSchema.nullable(),
    provenance: UscProvenanceSchema,
  }),
  match_score: z.number(),
  scoring: z.object({
    spatial: z.number().nullable(),
    temporal: z.number().nullable(),
    semantic: z.number().nullable(),
  }),
  distances: z.object({
    spatial_m: z.number().nullable(),
    temporal_s: z.number().nullable(),
  }),
});

export const UscQueryResponseSchema = z.object({
  hits: z.array(UscHitSchema),
  total: z.number(),
  platform: z.string(),
});

export const UscPlatformInfoSchema = z.object({
  platform: z.string(),
  protocol_version: z.string(),
  conformance_level: z.enum(["L1", "L2", "L3"]),
  tiers: z.array(UscTierSchema),
  source_types: z.record(UscTierSchema, z.array(z.string())),
  embeddings: z
    .object({
      model_id: z.string(),
      dimensions: z.number(),
      tiers: z.array(UscTierSchema),
    })
    .nullable(),
  supports_projection: z.boolean(),
  spatial: z.object({
    supported: z.boolean(),
    declared_frames: z.array(z.string()).optional(),
  }),
});
