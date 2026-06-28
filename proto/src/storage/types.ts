// StorageProvider — the contract every storage backend implements.
//
// Two implementations ship:
//   - SqliteStorageProvider (proto/src/storage/sqlite/)   — self-host default
//   - MongoStorageProvider  (proto/src/storage/mongo/)    — cloud / multi-tenant
//
// The factory at proto/src/storage/factory.ts picks one based on the
// STORAGE_PROVIDER env var (sqlite | mongo). The rest of the daemon — every
// route, flushqueue, FUSE mount adapter, peer sync — calls these methods and
// nothing else. There must be ZERO direct SQL or fs blob calls outside the
// SqliteStorageProvider impl, and ZERO Mongo/GCS calls outside the
// MongoStorageProvider impl.
//
// MULTI-TENANT SAFETY RULE
// ────────────────────────
// Every method takes `workspaceId` as its first argument. There is no escape
// hatch. The compiler enforces this; the Mongo impl ALSO asserts every result
// document matches the requested workspace_id at the boundary (defense in
// depth — see proto/src/storage/mongo/safety.ts). If you ever add a method,
// it MUST take workspaceId first or the multi-tenant guarantee breaks.
//
// All methods are async. SQLite is synchronous under the hood but the SQLite
// impl wraps every call in `Promise.resolve(...)` so the interface stays
// uniform. Mongo + GCS are genuinely async.

import type {
  Artifact,
  Version,
  Edge,
  Grant,
  Actor,
  ProvenanceRow,
  Operation,
  ChangeEvent,
} from "../types.js";
import type {
  WorkspaceCatalog as CatalogWorkspaceCatalog,
  DepartmentCatalog as CatalogDepartmentCatalog,
  FolderCatalog as CatalogFolderCatalog,
} from "../catalog.js";

// ─── Lifecycle ─────────────────────────────────────────────────────────────

export interface StorageProvider {
  /** Initialize connections, create indexes, run migrations. Called once on daemon boot. */
  init(): Promise<void>;
  /** Close connections, flush pending writes. Called on graceful shutdown. */
  close(): Promise<void>;
  /** Liveness + dependency check. Hits the backing store(s). */
  healthCheck(): Promise<HealthStatus>;

  // ─── Artifacts ───────────────────────────────────────────────────────────
  getArtifact(workspaceId: string, uri: string): Promise<ArtifactRecord | null>;
  listArtifacts(workspaceId: string, opts: ListArtifactsOpts): Promise<ArtifactRecord[]>;
  /**
   * Atomic write of (blob + version + optional new artifact row + provenance + event).
   * Returns the new version number. Throws on permission failure, URI/org mismatch,
   * or storage error. The blob bytes are addressed by their SHA-256.
   *
   * Idempotency: if the same blob content already exists (same SHA), the blob is
   * not rewritten, but a new version row is still created.
   */
  commitWrite(workspaceId: string, write: WriteRequest): Promise<WriteResult>;
  /** Soft delete — sets deleted_at, does not remove version history. */
  softDelete(workspaceId: string, uri: string, actorId: string): Promise<void>;
  /** Rename / move within the same workspace. The new URI must share the same workspace prefix. */
  moveArtifact(workspaceId: string, fromUri: string, toUri: string, actorId: string): Promise<void>;
  /** True if a CURRENT (non-deleted) artifact with this URI exists. */
  artifactExists(workspaceId: string, uri: string): Promise<boolean>;
  /**
   * The actor_id that created the artifact — the author of version 1. Returns
   * null if the artifact (or its version 1) does not exist. Used by the write
   * path to enforce the "update_own" agent policy (agents may revise only docs
   * they authored).
   */
  getArtifactCreator(workspaceId: string, uri: string): Promise<string | null>;

  // ─── Versions ────────────────────────────────────────────────────────────
  getVersion(workspaceId: string, uri: string, version: number): Promise<VersionRecord | null>;
  listVersions(workspaceId: string, uri: string): Promise<VersionRecord[]>;
  /**
   * Backfill metadata on an existing version row (text_extract, headline,
   * first_paragraph, word_count, doc_kind). Used by the lazy V3/V4 backfill
   * path and by the embedding pipeline (Phase 4). Returns true if updated.
   */
  updateVersionMetadata(
    workspaceId: string,
    uri: string,
    version: number,
    patch: VersionMetadataPatch,
  ): Promise<boolean>;

  // ─── Blobs ───────────────────────────────────────────────────────────────
  /** Read a blob by SHA-256. Returns null if missing. */
  readBlob(workspaceId: string, sha256: string): Promise<Buffer | null>;
  /** True if the blob exists in this workspace's blob namespace. */
  blobExists(workspaceId: string, sha256: string): Promise<boolean>;

  // ─── Edges (typed graph) ─────────────────────────────────────────────────
  getOutgoingEdges(workspaceId: string, sourceUri: string): Promise<Edge[]>;
  getIncomingEdges(workspaceId: string, targetUri: string): Promise<Edge[]>;
  listAllEdges(workspaceId: string, opts: PageOpts): Promise<{ edges: Edge[]; nextCursor: string | null }>;
  createEdge(workspaceId: string, edge: Edge): Promise<void>;
  deleteEdge(workspaceId: string, sourceUri: string, edgeType: string, targetUri: string): Promise<void>;

  // ─── Actors ──────────────────────────────────────────────────────────────
  getActor(workspaceId: string, actorId: string): Promise<Actor | null>;
  listActors(workspaceId: string, filter?: ActorFilter): Promise<Actor[]>;
  /** Insert-or-update. Created actors get created_at; updates touch last_seen_at if heartbeat=true. */
  upsertActor(workspaceId: string, actor: Actor, heartbeat?: boolean): Promise<void>;
  /** Cheap last_seen_at touch — does not modify other fields. */
  heartbeatActor(workspaceId: string, actorId: string): Promise<void>;

  // ─── Permissions ─────────────────────────────────────────────────────────
  /** Pattern-match check against the grants table. The hot-path call. */
  can(workspaceId: string, actorId: string, uri: string, op: Operation): Promise<CanResult>;
  /** Idempotent grant creation — used by org middleware on first member access. */
  ensureGrant(workspaceId: string, actorId: string, pattern: string, ops: Operation[]): Promise<void>;
  /**
   * Replace ALL of an actor's grants with the supplied set (atomic). Used by the
   * api-key grant projection and the permissions editor so that REMOVING a
   * capability actually takes effect (ensureGrant alone is additive and would
   * leak revoked ops). Pass an empty array to clear an actor's grants.
   */
  replaceActorGrants(
    workspaceId: string,
    actorId: string,
    grants: Array<{ pattern: string; ops: Operation[] }>,
  ): Promise<void>;
  listGrants(workspaceId: string, filter?: GrantFilter): Promise<Grant[]>;
  /** Create a grant unconditionally (admin route). */
  createGrant(workspaceId: string, grant: Omit<Grant, "id" | "created_at">): Promise<Grant>;
  deleteGrant(workspaceId: string, grantId: number): Promise<void>;

  // ─── Provenance (append-only) ────────────────────────────────────────────
  recordProvenance(workspaceId: string, entry: Omit<ProvenanceRow, "id" | "created_at">): Promise<void>;
  listProvenance(workspaceId: string, opts: ProvenanceListOpts): Promise<ProvenanceRow[]>;

  // ─── Search ──────────────────────────────────────────────────────────────
  /**
   * Search artifacts within a workspace. The `mode` parameter controls retrieval:
   *
   *   - "keyword" (default in Phase 1) — FTS5 BM25 / Atlas Text Search
   *   - "vector"  (Phase 4+) — semantic similarity over Nomic v1.5 embeddings
   *   - "hybrid"  (Phase 5+) — RRF (k=60) fusion of keyword + vector ranks
   *
   * Implementations that don't yet support a mode throw `UnsupportedModeError`.
   * The route layer can degrade gracefully (mode=hybrid → mode=keyword).
   */
  search(workspaceId: string, opts: SearchOpts): Promise<SearchHit[]>;

  /**
   * USC cross-tier query (Phase 3 of PLAN_usc_as_cv_substrate.md, per SPEC §6.1).
   * Matches primitives by spatial / temporal / tier / semantic_text factors using
   * the Meridian match formula (SPEC §6.5). Mongo implements all factors;
   * SQLite implements temporal + tier + semantic but throws
   * UnsupportedModeError when a spatial factor is provided.
   */
  uscQuery(workspaceId: string, query: UscQuery): Promise<UscHit[]>;

  // ─── Catalog (hierarchical navigation) ───────────────────────────────────
  // High-level catalog builders. Implementations may delegate to the
  // backend-agnostic builder in proto/src/catalog.ts (passing in raw data
  // sourced from their native queries) — the provider just needs to return
  // the right shape per the catalog.ts interfaces.
  getWorkspaceCatalog(workspaceId: string, actorId: string, workspace: WorkspaceCatalogMeta): Promise<WorkspaceCatalog>;
  getDeptCatalog(workspaceId: string, actorId: string, dept: string): Promise<DeptCatalog>;
  getFolderCatalog(workspaceId: string, actorId: string, path: string): Promise<FolderCatalog | null>;
  /**
   * Bulk fetch of artifact + head-version metadata for the catalog/chat
   * layers. One JOIN in SQLite ($lookup in Mongo). Returns rows the actor can
   * read; permission filtering happens inside the provider.
   */
  listArtifactCards(workspaceId: string, actorId: string): Promise<ArtifactCardData[]>;

  // ─── Folder metadata (descriptions, ownership) ───────────────────────────
  getFolderMetadata(workspaceId: string, folderPath: string): Promise<FolderMetadata | null>;
  listFolderMetadata(workspaceId: string): Promise<FolderMetadata[]>;
  upsertFolderMetadata(workspaceId: string, folderPath: string, patch: FolderMetadataPatch): Promise<FolderMetadata>;
  deleteFolderMetadata(workspaceId: string, folderPath: string): Promise<boolean>;

  // ─── Idempotency keys (24h response cache) ───────────────────────────────
  getIdempotencyRecord(workspaceId: string, actorId: string, key: string): Promise<IdempotencyRecord | null>;
  saveIdempotencyRecord(workspaceId: string, record: IdempotencyRecord): Promise<void>;
  /** Sweep records older than `olderThan` (cron-driven, daily). */
  purgeIdempotencyRecords(workspaceId: string, olderThan: Date): Promise<number>;

  // ─── Agent invocations (audit log for tool calls) ────────────────────────
  recordInvocationStart(workspaceId: string, actorId: string, startedAt: Date): Promise<number>;
  recordInvocationEnd(workspaceId: string, invocationId: number, end: InvocationEnd): Promise<void>;
}

// ─── Health ────────────────────────────────────────────────────────────────

export interface HealthStatus {
  ok: boolean;
  // Per-dependency status. Always populated; ok==false if any dep is degraded.
  deps: Record<string, { ok: boolean; latency_ms?: number; error?: string }>;
}

// ─── Artifact + Version records (richer than the public types) ─────────────

/**
 * Storage-layer artifact record. Mirrors today's `artifacts` table row.
 * Wider than the public `Artifact` type because routes need head_version etc.
 */
export interface ArtifactRecord extends Artifact {
  workspace_id: string;
}

/**
 * Storage-layer version record. Includes the extracted metadata fields
 * (V3/V4) and the embedding (Phase 4+).
 */
export interface VersionRecord extends Version {
  workspace_id: string;
  text_extract: string | null;
  headline: string | null;
  first_paragraph: string | null;
  word_count: number | null;
  doc_kind: string | null;
  // Phase 4+: 768-dim L2-normalized vector. Null when not yet embedded.
  embedding: number[] | null;
  // Phase 4+: the text that was actually embedded (for cache-busting if the
  // extraction algorithm changes). Usually `${name}\n${headline}\n${first_paragraph}`.
  semantic_text: string | null;
  // USC Phase 1+: full primitive block. Nullable for legacy artifacts until backfill (Phase 4).
  usc: UscPrimitiveBlock | null;
}

export interface VersionMetadataPatch {
  text_extract?: string | null;
  headline?: string | null;
  first_paragraph?: string | null;
  word_count?: number | null;
  doc_kind?: string | null;
  embedding?: number[] | null;
  semantic_text?: string | null;
  /** USC primitive block — Phase 1+ of PLAN_usc_as_cv_substrate.md. Nullable; when
   *  omitted, providers synthesize minimum-viable defaults (tier: cognitive,
   *  temporal: now, spatial: null, provenance: derived from context). */
  usc?: UscPrimitiveBlock | null;
}

/** USC primitive block carried on every artifact version.
 *  See docs/SPEC_usc_protocol.md §4 for the canonical shape + conformance rules. */
export interface UscPrimitiveBlock {
  spatial: {
    s: [number, number, number];
    frame: string;
    σs: number;
  } | null;
  temporal: {
    t: string;        // ISO 8601 UTC
    σt: number;       // seconds
  };
  provenance: {
    source_type: string;          // e.g. "manual_upload", "agent_write", "slack_decision"
    source_uri: string;           // stable external URL or identifier
    derivation_chain?: Array<{
      primitive_identifier: string;
      platform?: string;          // omit for same-platform parents
      relation: string;           // "informed-by" | "supersedes" | "cites" | ...
    }>;
    fidelity: "high" | "medium" | "low" | "projected";
    captured_at: string;          // when this primitive was created in CV
    captured_by: string;          // actor id of the agent/user that captured it
  };
  tier: "cognitive" | "temporal" | "spatial" | "agent";
}

// ─── Write request ─────────────────────────────────────────────────────────

export interface WriteRequest {
  uri: string;
  content: Buffer;
  contentType: string;
  authorId: string;
  // Optional — if omitted, the existing artifact is updated (new version).
  // If provided, a new artifact row is created (must not already exist).
  create?: {
    name: string;
  };
  // Optional metadata override. If omitted, extract_metadata.ts runs against the
  // content. Provide explicitly when re-importing already-extracted material.
  metadata?: VersionMetadataPatch;
  /** Optional caller-supplied USC block. When omitted, providers synthesize
   *  minimum-viable defaults (tier: cognitive | agent based on actor, temporal:
   *  now, spatial: null, provenance: derived from source context). Adapters that
   *  know their source (Slack adapter, Cascade ingest, etc.) supply this
   *  explicitly to get accurate tier + provenance. */
  usc?: UscPrimitiveBlock;
  // Optional: emit one or more events instead of the default artifact.created /
  // artifact.updated. Used by move + soft-delete code paths.
  customEvent?: Omit<ChangeEvent, "event_id" | "created_at">;
}

export interface WriteResult {
  uri: string;
  version: number;
  blob_sha: string;
  blob_bytes: number;
  blob_deduped: boolean; // true if the SHA already existed in the blob store
  created_artifact: boolean; // true if a new artifact row was created
}

// ─── Listing + paging ──────────────────────────────────────────────────────

export interface ListArtifactsOpts {
  /** URI prefix filter (e.g. "ctx://ws-xxx/engineering/") */
  prefix?: string;
  /** Include soft-deleted? Defaults to false. */
  includeDeleted?: boolean;
  /** ORDER BY updated_at DESC by default. */
  orderBy?: "updated_at" | "created_at" | "uri";
  limit?: number;
  offset?: number;
}

export interface PageOpts {
  limit?: number;
  /** Opaque cursor returned by previous page. */
  cursor?: string | null;
}

// ─── Actors + grants ───────────────────────────────────────────────────────

export interface ActorFilter {
  actor_type?: "human" | "agent" | "operator";
  agent_class?: string;
}

export interface GrantFilter {
  actor_id?: string;
  agent_class?: string;
}

export interface CanResult {
  allowed: boolean;
  reason: string;
  grant_id?: number;
}

// ─── Provenance ────────────────────────────────────────────────────────────

export interface ProvenanceListOpts {
  artifact_uri?: string;
  actor_id?: string;
  operation?: Operation;
  since?: Date;
  limit?: number;
}

// ─── Search ────────────────────────────────────────────────────────────────

export type SearchMode = "keyword" | "vector" | "hybrid";

export interface SearchOpts {
  query: string;
  mode?: SearchMode; // default depends on provider: "keyword" for SQLite v1, "hybrid" for Mongo
  // Optional pre-filters — applied BEFORE the keyword/vector index, not after.
  dept?: string;
  folder?: string;
  doc_kind?: string;
  limit?: number;
  /** Caller-supplied actor id for permission filtering. Required. */
  actorId: string;
}

export interface SearchHit {
  uri: string;
  name: string;
  snippet: string;
  /** Normalized to [0, 1] across modes — RRF for hybrid, BM25 normalized for keyword, cosine for vector. */
  score: number;
  matched_in: string[];
  doc_kind: string | null;
}

export class UnsupportedModeError extends Error {
  constructor(mode: SearchMode | string, provider: string) {
    super(`Search mode '${mode}' is not supported by ${provider} provider`);
    this.name = "UnsupportedModeError";
  }
}

// ─── USC query types (Phase 3 / SPEC §6) ───────────────────────────────────

export interface UscQuery {
  spatial?: {
    s_q: [number, number, number];
    frame: string;
    r_s: number;             // radius in meters
  };
  temporal?: {
    t_q: string;             // ISO 8601 UTC
    r_t: number;             // radius in seconds
  };
  tier?: "cognitive" | "temporal" | "spatial" | "agent" | Array<"cognitive" | "temporal" | "spatial" | "agent">;
  semantic_text?: string;
  source_type?: string | string[];
  limit?: number;
  threshold?: number;        // default 0.05 per Meridian
  include_aspatial?: boolean; // default false — null-spatial primitives excluded from spatial queries
  include_projected?: boolean; // default false — fidelity: projected primitives excluded
  /** Required for permission filtering. */
  actorId: string;
}

export interface UscHit {
  primitive: {
    workspace_id: string;
    uri: string;
    name: string;
    tier: "cognitive" | "temporal" | "spatial" | "agent";
    temporal: { t: string; σt: number };
    spatial: { s: [number, number, number]; frame: string; σs: number } | null;
    provenance: {
      source_type: string;
      source_uri: string;
      fidelity: "high" | "medium" | "low" | "projected";
      captured_at?: string;
      captured_by?: string;
    };
  };
  /** Per Meridian's formula in [0, 1]. */
  match_score: number;
  scoring: {
    spatial: number | null;
    temporal: number | null;
    semantic: number | null;
  };
  distances: {
    spatial_m: number | null;
    temporal_s: number | null;
  };
}

// ─── Catalog (hierarchical workspace navigation) ───────────────────────────
// Re-exported from catalog.ts so the in-process catalog code and the storage
// interface speak exactly the same types. If the catalog shape changes, both
// places update together.

export type WorkspaceCatalog = CatalogWorkspaceCatalog;
export type DeptCatalog = CatalogDepartmentCatalog;
export type FolderCatalog = CatalogFolderCatalog;
/** Display metadata about the workspace, sourced from Firestore. */
export type WorkspaceCatalogMeta = CatalogWorkspaceCatalog["workspace"];

/**
 * Rich artifact + head-version row used by the catalog and chat layers.
 * Returned by listArtifactCards; provider impls fetch this in one query.
 */
export interface ArtifactCardData {
  uri: string;
  name: string;
  content_type: string;
  head_version: number;
  created_at: string;
  updated_version_created_at: string;
  byte_count: number;
  headline: string | null;
  first_paragraph: string | null;
  word_count: number | null;
  doc_kind: string | null;
}

// ─── Folder metadata ───────────────────────────────────────────────────────

export interface FolderMetadata {
  workspace_id: string;
  folder_path: string;
  description: string | null;
  owner_actor: string | null;
  created_at: string;
  updated_at: string;
}

export interface FolderMetadataPatch {
  description?: string | null;
  owner_actor?: string | null;
}

// ─── Idempotency ───────────────────────────────────────────────────────────

export interface IdempotencyRecord {
  workspace_id: string;
  actor_id: string;
  key: string;
  method: string;
  path: string;
  response_status: number;
  response_body: string;
  created_at: string;
}

// ─── Agent invocations ─────────────────────────────────────────────────────

export interface InvocationEnd {
  finishedAt: Date;
  latencyMs: number;
  ok: boolean;
  error?: string;
}
