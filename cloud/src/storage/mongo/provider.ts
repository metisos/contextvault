// MongoStorageProvider — cloud / multi-tenant backend for Context Vault.
//
// Storage layout:
//   - Metadata (artifacts, versions, edges, grants, actors, provenance,
//     folder_metadata, idempotency, agent_invocations) lives in MongoDB.
//   - Blob bodies live in a BlobBackend (filesystem today; GCS later — the
//     interface is the same).
//   - Embeddings are stored as `number[]` on the version document. We DO NOT
//     use Atlas Vector Search (tier-quota-limited). Vector queries are done
//     in-process via cosine similarity over candidates pre-filtered by
//     workspace_id. Fast enough for workspaces under ~100k artifacts.
//
// Multi-tenant safety:
//   - Every document has top-level `workspace_id`.
//   - Every compound index leads with `workspace_id`.
//   - Every query filters by `workspace_id` — enforced because every method
//     takes it as the first argument.
//   - Every returned document is asserted against the requested workspace_id
//     by ensureWorkspace() (see safety.ts).
//
// Transactions:
//   - commitWrite uses a Mongo multi-document transaction (replica set
//     required — Atlas always is). Atomicity matches today's SQLite path.
//
// What's NOT implemented in this provider:
//   - FUSE mount (intentional — FUSE is a self-host-only feature)
//   - SSE event-bus integration (the existing in-process EventBus continues
//     to fire; cross-instance fan-out via Mongo Change Streams is a v2 item)
//   - sqlite-vec backfill (irrelevant — Mongo path uses Nomic + in-process cosine)

import {
  type Collection,
  type Db,
  type ClientSession,
} from "mongodb";
import type { BlobBackend } from "./blob_backend.js";
import { ensureWorkspace, ensureWorkspaceAll, assertWorkspaceUri } from "./safety.js";
import { minimatch } from "minimatch";
import { createHash } from "node:crypto";
import { extractMetadata } from "contextvault-daemon/extract_metadata";
import { EventBus } from "contextvault-daemon/events";
import { parseUri, type ChangeEvent } from "contextvault-daemon/types";
import { grantSatisfies } from "contextvault-daemon/permissions_policy";
import { resolveUsc } from "contextvault-daemon/storage/usc_defaults";
import type { UscPrimitiveBlock } from "contextvault-daemon/storage/types";
import { FederationRegistry, makeFederationRegistry } from "contextvault-daemon/storage/federation/registry";
import type {
  StorageProvider,
  HealthStatus,
  ArtifactRecord,
  VersionRecord,
  VersionMetadataPatch,
  WriteRequest,
  WriteResult,
  ListArtifactsOpts,
  PageOpts,
  ActorFilter,
  GrantFilter,
  CanResult,
  ProvenanceListOpts,
  SearchOpts,
  SearchHit,
  UscQuery,
  UscHit,
  WorkspaceCatalog,
  DeptCatalog,
  FolderCatalog,
  WorkspaceCatalogMeta,
  ArtifactCardData,
  FolderMetadata,
  FolderMetadataPatch,
  IdempotencyRecord,
  InvocationEnd,
} from "contextvault-daemon/storage/types";
import type {
  Edge,
  Grant,
  Actor,
  ProvenanceRow,
  Operation,
} from "contextvault-daemon/types";

// ─── Document shapes (Mongo-side) ─────────────────────────────────────────

interface ArtifactDoc {
  workspace_id: string;
  uri: string;
  name: string;
  content_type: string;
  head_version: number;
  created_at: string;
  /** Phase 1.7: last-modified time on the artifact itself. Set on every version
   *  write, soft-delete, and move. Backfilled on read for legacy docs that
   *  predate this field (see normalize helper). */
  updated_at: string;
  deleted_at: string | null;
}

interface VersionDoc {
  workspace_id: string;
  uri: string;
  version: number;
  author_id: string;
  summary: string;
  content_hash: string;
  content_bytes: number;
  created_at: string;
  text_extract: string | null;
  headline: string | null;
  first_paragraph: string | null;
  word_count: number | null;
  doc_kind: string | null;
  embedding: number[] | null;
  semantic_text: string | null;
  /** USC primitive block. Nullable for legacy versions until Phase 4 backfill. */
  usc: UscPrimitiveBlock | null;
}

interface EdgeDoc extends Edge {
  workspace_id: string;
}

interface GrantDoc {
  workspace_id: string;
  grant_id: number;
  actor_id: string | null;
  agent_class: string | null;
  artifact_pattern: string;
  operations: string;
  created_at: string;
}

interface ActorDoc extends Actor {
  workspace_id: string;
  description: string | null;
  watch_pattern: string | null;
  last_seen_at: string | null;
  created_at: string;
}

interface ProvenanceDoc {
  workspace_id: string;
  prov_id: number;
  actor_id: string;
  operation: string;
  artifact_uri: string;
  version: number | null;
  downstream_uri: string | null;
  created_at: string;
}

interface FolderMetadataDoc {
  workspace_id: string;
  folder_path: string;
  description: string | null;
  owner_actor: string | null;
  created_at: string;
  updated_at: string;
}

interface IdempotencyDoc {
  workspace_id: string;
  actor_id: string;
  key: string;
  method: string;
  path: string;
  response_status: number;
  response_body: string;
  created_at: string;
}

interface InvocationDoc {
  workspace_id: string;
  invocation_id: number;
  actor_id: string;
  started_at: string;
  finished_at: string | null;
  latency_ms: number | null;
  ok: boolean | null;
  error: string | null;
}

// ─── Counter helper (Mongo lacks SQLite AUTOINCREMENT) ────────────────────

interface CounterDoc {
  _id: string; // "{workspace_id}:{counter_name}"
  seq: number;
}

// ─── Provider ─────────────────────────────────────────────────────────────

export interface MongoStorageProviderOpts {
  db: Db;
  blobs: BlobBackend;
  events: EventBus;
}

export class MongoStorageProvider implements StorageProvider {
  private readonly db: Db;
  private readonly blobs: BlobBackend;
  private readonly events: EventBus;
  private readonly federation: FederationRegistry = makeFederationRegistry();

  private artifacts!: Collection<ArtifactDoc>;
  private versions!: Collection<VersionDoc>;
  private edges!: Collection<EdgeDoc>;
  private grants!: Collection<GrantDoc>;
  private actors!: Collection<ActorDoc>;
  private provenance!: Collection<ProvenanceDoc>;
  private folderMeta!: Collection<FolderMetadataDoc>;
  private idempotency!: Collection<IdempotencyDoc>;
  private invocations!: Collection<InvocationDoc>;
  private counters!: Collection<CounterDoc>;

  constructor(opts: MongoStorageProviderOpts) {
    this.db = opts.db;
    this.blobs = opts.blobs;
    this.events = opts.events;
  }

  // ─── Lifecycle ──────────────────────────────────────────────────────────
  async init(): Promise<void> {
    this.artifacts = this.db.collection<ArtifactDoc>("artifacts");
    this.versions = this.db.collection<VersionDoc>("versions");
    this.edges = this.db.collection<EdgeDoc>("edges");
    this.grants = this.db.collection<GrantDoc>("grants");
    this.actors = this.db.collection<ActorDoc>("actors");
    this.provenance = this.db.collection<ProvenanceDoc>("provenance");
    this.folderMeta = this.db.collection<FolderMetadataDoc>("folder_metadata");
    this.idempotency = this.db.collection<IdempotencyDoc>("idempotency_keys");
    this.invocations = this.db.collection<InvocationDoc>("agent_invocations");
    this.counters = this.db.collection<CounterDoc>("counters");

    await this.blobs.init?.();

    // ── Indexes — every compound index leads with workspace_id ────────────
    await Promise.all([
      // artifacts: unique (workspace_id, uri)
      this.artifacts.createIndex(
        { workspace_id: 1, uri: 1 },
        { unique: true, name: "ws_uri_unique" },
      ),
      this.artifacts.createIndex(
        { workspace_id: 1, deleted_at: 1, created_at: -1 },
        { name: "ws_deleted_created" },
      ),

      // versions: unique (workspace_id, uri, version)
      this.versions.createIndex(
        { workspace_id: 1, uri: 1, version: -1 },
        { unique: true, name: "ws_uri_version_unique" },
      ),
      this.versions.createIndex(
        { workspace_id: 1, author_id: 1, created_at: -1 },
        { name: "ws_author_created" },
      ),
      this.versions.createIndex(
        { workspace_id: 1, content_hash: 1 },
        { name: "ws_hash" },
      ),
      // text index for Mongo $text BM25 — used by the keyword side of hybrid search.
      // Weights match today's SQLite FTS5: name 4x, headline 3x, first_paragraph 2x.
      this.versions.createIndex(
        { name: "text", headline: "text", first_paragraph: "text", text_extract: "text" },
        {
          name: "fts_index",
          weights: { name: 4, headline: 3, first_paragraph: 2, text_extract: 1 },
          default_language: "english",
        },
      ),
      // USC Phase 1: tier + temporal indexes for cross-tier query (sparse — only
      // primitives with usc populated are indexed; legacy nulls skip). Sparse 2dsphere
      // on usc.spatial.s defers to Phase 3 when spatial queries land.
      this.versions.createIndex(
        { workspace_id: 1, "usc.tier": 1, "usc.temporal.t": -1 },
        { name: "ws_usc_tier_time", sparse: true },
      ),

      // edges: source and target lookups
      this.edges.createIndex(
        { workspace_id: 1, source_uri: 1, edge_type: 1 },
        { name: "ws_src_type" },
      ),
      this.edges.createIndex(
        { workspace_id: 1, target_uri: 1, edge_type: 1 },
        { name: "ws_tgt_type" },
      ),
      this.edges.createIndex(
        { workspace_id: 1, source_uri: 1, edge_type: 1, target_uri: 1 },
        { unique: true, name: "edge_unique" },
      ),

      // grants
      this.grants.createIndex(
        { workspace_id: 1, actor_id: 1 },
        { name: "ws_actor_grants" },
      ),
      this.grants.createIndex(
        { workspace_id: 1, agent_class: 1 },
        { name: "ws_class_grants", sparse: true },
      ),

      // actors
      this.actors.createIndex(
        { workspace_id: 1, actor_id: 1 },
        { unique: true, name: "ws_actor_unique" },
      ),

      // provenance — append-only, time-series-ish
      this.provenance.createIndex(
        { workspace_id: 1, artifact_uri: 1, created_at: -1 },
        { name: "ws_artifact_time" },
      ),
      this.provenance.createIndex(
        { workspace_id: 1, actor_id: 1, created_at: -1 },
        { name: "ws_actor_time" },
      ),

      // folder_metadata
      this.folderMeta.createIndex(
        { workspace_id: 1, folder_path: 1 },
        { unique: true, name: "ws_folder_unique" },
      ),

      // idempotency
      this.idempotency.createIndex(
        { workspace_id: 1, actor_id: 1, key: 1 },
        { unique: true, name: "ws_actor_key_unique" },
      ),
      this.idempotency.createIndex(
        { created_at: 1 },
        { name: "created_for_purge", expireAfterSeconds: 60 * 60 * 24 },
      ),

      // invocations
      this.invocations.createIndex(
        { workspace_id: 1, actor_id: 1, started_at: -1 },
        { name: "ws_actor_started" },
      ),
    ]);
  }

  async close(): Promise<void> {
    // The Mongo client is held by the factory; provider doesn't own it.
  }

  async healthCheck(): Promise<HealthStatus> {
    const t0 = Date.now();
    try {
      await this.db.command({ ping: 1 });
      const mongoOk = { ok: true, latency_ms: Date.now() - t0 };
      const blobOk = await this.blobs.health();
      return {
        ok: mongoOk.ok && blobOk.ok,
        deps: { mongo: mongoOk, blobs: blobOk },
      };
    } catch (e) {
      return {
        ok: false,
        deps: { mongo: { ok: false, error: (e as Error).message } },
      };
    }
  }

  // ─── Counter helper ─────────────────────────────────────────────────────
  private async nextSeq(workspaceId: string, name: string, session?: ClientSession): Promise<number> {
    const id = `${workspaceId}:${name}`;
    const r = await this.counters.findOneAndUpdate(
      { _id: id },
      { $inc: { seq: 1 } },
      { upsert: true, returnDocument: "after", session },
    );
    return r?.seq ?? 1;
  }

  // ─── Artifacts ──────────────────────────────────────────────────────────
  async getArtifact(workspaceId: string, uri: string): Promise<ArtifactRecord | null> {
    assertWorkspaceUri(workspaceId, uri);
    const doc = await this.artifacts.findOne({ workspace_id: workspaceId, uri });
    if (!doc) return null;
    ensureWorkspace(workspaceId, doc, "getArtifact");
    return {
      workspace_id: doc.workspace_id,
      uri: doc.uri,
      name: doc.name,
      content_type: doc.content_type,
      head_version: doc.head_version,
      created_at: doc.created_at,
      updated_at: doc.updated_at ?? doc.created_at,  // back-compat for pre-V7 docs
      deleted_at: doc.deleted_at,
    };
  }

  async listArtifacts(workspaceId: string, opts: ListArtifactsOpts): Promise<ArtifactRecord[]> {
    const filter: Record<string, unknown> = { workspace_id: workspaceId };
    if (!(opts.includeDeleted ?? false)) filter.deleted_at = null;
    if (opts.prefix) {
      if (!opts.prefix.startsWith(`ctx://${workspaceId}/`)) {
        throw new Error(`prefix must be scoped to workspace ${workspaceId}`);
      }
      filter.uri = { $regex: `^${escapeRegex(opts.prefix)}` };
    }
    // updated_at is the most natural sort for "recently active"; default to it.
    const sortField = opts.orderBy === "uri" ? "uri" : opts.orderBy === "created_at" ? "created_at" : "updated_at";
    const docs = await this.artifacts
      .find(filter)
      .sort({ [sortField]: -1 })
      .skip(opts.offset ?? 0)
      .limit(Math.max(1, Math.min(opts.limit ?? 100, 1000)))
      .toArray();
    ensureWorkspaceAll(workspaceId, docs, "listArtifacts");
    return docs.map((d) => ({
      workspace_id: d.workspace_id,
      uri: d.uri,
      name: d.name,
      content_type: d.content_type,
      head_version: d.head_version,
      created_at: d.created_at,
      updated_at: d.updated_at ?? d.created_at,
      deleted_at: d.deleted_at,
    }));
  }

  async commitWrite(workspaceId: string, write: WriteRequest): Promise<WriteResult> {
    assertWorkspaceUri(workspaceId, write.uri);

    // Blob write — outside the Mongo transaction. Content-addressed by SHA,
    // so an orphan from a failed Mongo commit is harmless (next write with
    // same content reuses it; periodic GC sweeps unreferenced blobs).
    const sha = createHash("sha256").update(write.content).digest("hex");
    const blobExisted = await this.blobs.exists(workspaceId, sha);
    if (!blobExisted) await this.blobs.write(workspaceId, sha, write.content);
    const bytes = write.content.length;

    // For text/* uploads, default text_extract to the raw content so $text
    // BM25 can index the body. Binary formats must pre-extract via mammoth /
    // pdf-parse upstream and pass the result via write.metadata.text_extract.
    const isText = write.contentType.startsWith("text/");
    const rawText = isText ? write.content.toString("utf8") : "";
    const fallback = extractMetadata(rawText, write.contentType, write.create?.name ?? "");
    const meta: VersionMetadataPatch = {
      text_extract: write.metadata?.text_extract ?? (isText ? rawText : null),
      headline: write.metadata?.headline ?? fallback.headline,
      first_paragraph: write.metadata?.first_paragraph ?? fallback.first_paragraph,
      word_count: write.metadata?.word_count ?? fallback.word_count,
      doc_kind: write.metadata?.doc_kind ?? fallback.doc_kind,
      embedding: write.metadata?.embedding ?? null,
      semantic_text: write.metadata?.semantic_text ?? null,
    };

    let newVersion = 0;
    let createdArtifact = false;
    const now = new Date().toISOString();

    const session = this.db.client?.startSession() ?? null;
    try {
      await (session
        ? session.withTransaction(async () => {
            ({ newVersion, createdArtifact } = await this.commitWriteInner(
              workspaceId, write, sha, bytes, meta, now, session,
            ));
          })
        : (async () => {
            // Standalone Mongo (rare — Atlas is always replica-set) — no transaction.
            ({ newVersion, createdArtifact } = await this.commitWriteInner(
              workspaceId, write, sha, bytes, meta, now, null,
            ));
          })());
    } finally {
      await session?.endSession();
    }

    const event: ChangeEvent = write.customEvent
      ? { ...write.customEvent, event_id: crypto.randomUUID(), created_at: now } as ChangeEvent
      : {
          event_id: crypto.randomUUID(),
          event_type: createdArtifact ? "artifact.created" : "artifact.updated",
          artifact_uri: write.uri,
          version: newVersion,
          author_id: write.authorId,
          created_at: now,
        };
    this.events.emit(event);

    return {
      uri: write.uri,
      version: newVersion,
      blob_sha: sha,
      blob_bytes: bytes,
      blob_deduped: blobExisted,
      created_artifact: createdArtifact,
    };
  }

  private async commitWriteInner(
    workspaceId: string,
    write: WriteRequest,
    sha: string,
    bytes: number,
    meta: VersionMetadataPatch,
    now: string,
    session: ClientSession | null,
  ): Promise<{ newVersion: number; createdArtifact: boolean }> {
    const existing = await this.artifacts.findOne(
      { workspace_id: workspaceId, uri: write.uri },
      { session: session ?? undefined },
    );

    let newVersion: number;
    let createdArtifact = false;
    if (!existing) {
      if (!write.create) {
        throw new Error(`artifact ${write.uri} does not exist (pass create.name to bootstrap)`);
      }
      await this.artifacts.insertOne(
        {
          workspace_id: workspaceId,
          uri: write.uri,
          name: write.create.name,
          content_type: write.contentType,
          head_version: 1,
          created_at: now,
          updated_at: now,
          deleted_at: null,
        },
        { session: session ?? undefined },
      );
      createdArtifact = true;
      newVersion = 1;
    } else {
      newVersion = existing.head_version + 1;
      await this.artifacts.updateOne(
        { workspace_id: workspaceId, uri: write.uri },
        { $set: { head_version: newVersion, deleted_at: null, updated_at: now } },
        { session: session ?? undefined },
      );
    }

    // USC primitive — caller-supplied or synthesized via resolveUsc.
    // The shared usc_defaults helper makes Sqlite + Mongo produce identical defaults.
    const usc = resolveUsc(write);

    await this.versions.insertOne(
      {
        workspace_id: workspaceId,
        uri: write.uri,
        version: newVersion,
        author_id: write.authorId,
        summary: "",
        content_hash: sha,
        content_bytes: bytes,
        created_at: now,
        text_extract: meta.text_extract ?? null,
        headline: meta.headline ?? null,
        first_paragraph: meta.first_paragraph ?? null,
        word_count: meta.word_count ?? null,
        doc_kind: meta.doc_kind ?? null,
        embedding: meta.embedding ?? null,
        semantic_text: meta.semantic_text ?? null,
        usc,
      },
      { session: session ?? undefined },
    );

    const provId = await this.nextSeq(workspaceId, "provenance", session ?? undefined);
    await this.provenance.insertOne(
      {
        workspace_id: workspaceId,
        prov_id: provId,
        actor_id: write.authorId,
        operation: "write",
        artifact_uri: write.uri,
        version: newVersion,
        downstream_uri: null,
        created_at: now,
      },
      { session: session ?? undefined },
    );

    return { newVersion, createdArtifact };
  }

  async softDelete(workspaceId: string, uri: string, actorId: string): Promise<void> {
    assertWorkspaceUri(workspaceId, uri);
    const now = new Date().toISOString();
    await this.artifacts.updateOne(
      { workspace_id: workspaceId, uri },
      { $set: { deleted_at: now, updated_at: now } },
    );
    const provId = await this.nextSeq(workspaceId, "provenance");
    await this.provenance.insertOne({
      workspace_id: workspaceId, prov_id: provId, actor_id: actorId, operation: "write",
      artifact_uri: uri, version: null, downstream_uri: null, created_at: now,
    });
    this.events.emit({
      event_id: crypto.randomUUID(),
      event_type: "artifact.deleted",
      artifact_uri: uri,
      author_id: actorId,
      created_at: now,
    });
  }

  async moveArtifact(workspaceId: string, fromUri: string, toUri: string, actorId: string): Promise<void> {
    assertWorkspaceUri(workspaceId, fromUri);
    assertWorkspaceUri(workspaceId, toUri);
    const session = this.db.client?.startSession() ?? null;
    try {
      const run = async () => {
        await this.artifacts.updateOne(
          { workspace_id: workspaceId, uri: fromUri },
          { $set: { uri: toUri, updated_at: new Date().toISOString() } },
          { session: session ?? undefined },
        );
        await this.versions.updateMany(
          { workspace_id: workspaceId, uri: fromUri },
          { $set: { uri: toUri } },
          { session: session ?? undefined },
        );
        await this.edges.updateMany(
          { workspace_id: workspaceId, source_uri: fromUri },
          { $set: { source_uri: toUri } },
          { session: session ?? undefined },
        );
        await this.edges.updateMany(
          { workspace_id: workspaceId, target_uri: fromUri },
          { $set: { target_uri: toUri } },
          { session: session ?? undefined },
        );
      };
      if (session) await session.withTransaction(run); else await run();
    } finally {
      await session?.endSession();
    }
    this.events.emit({
      event_id: crypto.randomUUID(),
      event_type: "artifact.moved",
      from_uri: fromUri,
      to_uri: toUri,
      author_id: actorId,
      created_at: new Date().toISOString(),
    });
  }

  async artifactExists(workspaceId: string, uri: string): Promise<boolean> {
    assertWorkspaceUri(workspaceId, uri);
    const c = await this.artifacts.countDocuments(
      { workspace_id: workspaceId, uri, deleted_at: null },
      { limit: 1 },
    );
    return c > 0;
  }

  // ─── Versions ───────────────────────────────────────────────────────────
  async getVersion(workspaceId: string, uri: string, version: number): Promise<VersionRecord | null> {
    assertWorkspaceUri(workspaceId, uri);
    const doc = await this.versions.findOne({ workspace_id: workspaceId, uri, version });
    if (!doc) return null;
    ensureWorkspace(workspaceId, doc, "getVersion");
    return normalizeVersionDoc(doc);
  }

  async getArtifactCreator(workspaceId: string, uri: string): Promise<string | null> {
    assertWorkspaceUri(workspaceId, uri);
    const doc = await this.versions.findOne({ workspace_id: workspaceId, uri, version: 1 });
    if (!doc) return null;
    ensureWorkspace(workspaceId, doc, "getArtifactCreator");
    return doc.author_id ?? null;
  }

  async listVersions(workspaceId: string, uri: string): Promise<VersionRecord[]> {
    assertWorkspaceUri(workspaceId, uri);
    const docs = await this.versions
      .find({ workspace_id: workspaceId, uri })
      .sort({ version: -1 })
      .toArray();
    ensureWorkspaceAll(workspaceId, docs, "listVersions");
    return docs.map(normalizeVersionDoc);
  }

  async updateVersionMetadata(
    workspaceId: string,
    uri: string,
    version: number,
    patch: VersionMetadataPatch,
  ): Promise<boolean> {
    assertWorkspaceUri(workspaceId, uri);
    const set: Record<string, unknown> = {};
    if (patch.text_extract !== undefined) set.text_extract = patch.text_extract;
    if (patch.headline !== undefined) set.headline = patch.headline;
    if (patch.first_paragraph !== undefined) set.first_paragraph = patch.first_paragraph;
    if (patch.word_count !== undefined) set.word_count = patch.word_count;
    if (patch.doc_kind !== undefined) set.doc_kind = patch.doc_kind;
    if (patch.embedding !== undefined) set.embedding = patch.embedding;
    if (patch.semantic_text !== undefined) set.semantic_text = patch.semantic_text;
    if (patch.usc !== undefined) set.usc = patch.usc;
    if (Object.keys(set).length === 0) return false;
    const r = await this.versions.updateOne(
      { workspace_id: workspaceId, uri, version },
      { $set: set },
    );
    return r.modifiedCount > 0;
  }

  // ─── Blobs ──────────────────────────────────────────────────────────────
  async readBlob(workspaceId: string, sha256: string): Promise<Buffer | null> {
    return this.blobs.read(workspaceId, sha256);
  }

  async blobExists(workspaceId: string, sha256: string): Promise<boolean> {
    return this.blobs.exists(workspaceId, sha256);
  }

  // ─── Edges ──────────────────────────────────────────────────────────────
  async getOutgoingEdges(workspaceId: string, sourceUri: string): Promise<Edge[]> {
    assertWorkspaceUri(workspaceId, sourceUri);
    const docs = await this.edges.find({ workspace_id: workspaceId, source_uri: sourceUri }).toArray();
    ensureWorkspaceAll(workspaceId, docs, "getOutgoingEdges");
    return docs.map(stripWs);
  }

  async getIncomingEdges(workspaceId: string, targetUri: string): Promise<Edge[]> {
    assertWorkspaceUri(workspaceId, targetUri);
    const docs = await this.edges.find({ workspace_id: workspaceId, target_uri: targetUri }).toArray();
    ensureWorkspaceAll(workspaceId, docs, "getIncomingEdges");
    return docs.map(stripWs);
  }

  async listAllEdges(workspaceId: string, opts: PageOpts): Promise<{ edges: Edge[]; nextCursor: string | null }> {
    const limit = Math.max(1, Math.min(opts.limit ?? 200, 1000));
    const filter: Record<string, unknown> = { workspace_id: workspaceId };
    if (opts.cursor) filter.created_at = { $gt: opts.cursor };
    const docs = await this.edges
      .find(filter)
      .sort({ created_at: 1 })
      .limit(limit)
      .toArray();
    ensureWorkspaceAll(workspaceId, docs, "listAllEdges");
    const nextCursor = docs.length === limit ? docs[docs.length - 1].created_at : null;
    return { edges: docs.map(stripWs), nextCursor };
  }

  async createEdge(workspaceId: string, edge: Edge): Promise<void> {
    assertWorkspaceUri(workspaceId, edge.source_uri);
    assertWorkspaceUri(workspaceId, edge.target_uri);
    try {
      await this.edges.insertOne({ ...edge, workspace_id: workspaceId });
    } catch (e) {
      const msg = (e as Error).message ?? "";
      if (!/duplicate key/i.test(msg)) throw e;
      // Duplicate edge: silent ignore, matches SQLite INSERT OR IGNORE
    }
    this.events.emit({
      event_id: crypto.randomUUID(),
      event_type: "edge.created",
      source_uri: edge.source_uri,
      target_uri: edge.target_uri,
      edge_type: edge.edge_type,
      author_id: edge.author_id,
      created_at: new Date().toISOString(),
    });
  }

  async deleteEdge(workspaceId: string, sourceUri: string, edgeType: string, targetUri: string): Promise<void> {
    assertWorkspaceUri(workspaceId, sourceUri);
    assertWorkspaceUri(workspaceId, targetUri);
    await this.edges.deleteOne({
      workspace_id: workspaceId,
      source_uri: sourceUri,
      edge_type: edgeType,
      target_uri: targetUri,
    });
    this.events.emit({
      event_id: crypto.randomUUID(),
      event_type: "edge.removed",
      source_uri: sourceUri,
      target_uri: targetUri,
      edge_type: edgeType,
      author_id: "system",
      created_at: new Date().toISOString(),
    });
  }

  // ─── Actors ─────────────────────────────────────────────────────────────
  async getActor(workspaceId: string, actorId: string): Promise<Actor | null> {
    const doc = await this.actors.findOne({ workspace_id: workspaceId, actor_id: actorId });
    if (!doc) return null;
    ensureWorkspace(workspaceId, doc, "getActor");
    return { actor_id: doc.actor_id, actor_type: doc.actor_type, name: doc.name, agent_class: doc.agent_class };
  }

  async listActors(workspaceId: string, filter?: ActorFilter): Promise<Actor[]> {
    const f: Record<string, unknown> = { workspace_id: workspaceId };
    if (filter?.actor_type) f.actor_type = filter.actor_type;
    if (filter?.agent_class) f.agent_class = filter.agent_class;
    const docs = await this.actors.find(f).toArray();
    ensureWorkspaceAll(workspaceId, docs, "listActors");
    return docs.map((d) => ({ actor_id: d.actor_id, actor_type: d.actor_type, name: d.name, agent_class: d.agent_class }));
  }

  async upsertActor(workspaceId: string, actor: Actor, heartbeat = false): Promise<void> {
    const now = new Date().toISOString();
    const update: Record<string, unknown> = {
      $set: { ...actor, workspace_id: workspaceId, ...(heartbeat ? { last_seen_at: now } : {}) },
      $setOnInsert: { created_at: now, description: null, watch_pattern: null, ...(heartbeat ? {} : { last_seen_at: null }) },
    };
    await this.actors.updateOne(
      { workspace_id: workspaceId, actor_id: actor.actor_id },
      update,
      { upsert: true },
    );
  }

  async heartbeatActor(workspaceId: string, actorId: string): Promise<void> {
    await this.actors.updateOne(
      { workspace_id: workspaceId, actor_id: actorId },
      { $set: { last_seen_at: new Date().toISOString() } },
    );
  }

  // ─── Permissions ────────────────────────────────────────────────────────
  async can(workspaceId: string, actorId: string, uri: string, op: Operation): Promise<CanResult> {
    assertWorkspaceUri(workspaceId, uri);
    const actor = await this.actors.findOne({ workspace_id: workspaceId, actor_id: actorId });
    if (!actor) return { allowed: false, reason: "actor not found" };
    const grants = await this.grants
      .find({
        workspace_id: workspaceId,
        $or: [{ actor_id: actorId }, { agent_class: actor.agent_class ?? null }],
      })
      .sort({ grant_id: 1 })
      .toArray();
    for (const g of grants) {
      if (!uriMatches(g.artifact_pattern, uri)) continue;
      const ops = g.operations.split(",").map((s) => s.trim());
      if (grantSatisfies(ops, op)) {
        return { allowed: true, reason: `matched grant ${g.grant_id}`, grant_id: g.grant_id };
      }
    }
    return { allowed: false, reason: "no matching grant" };
  }

  async ensureGrant(workspaceId: string, actorId: string, pattern: string, ops: Operation[]): Promise<void> {
    const opsStr = ops.join(",");
    const existing = await this.grants.findOne({
      workspace_id: workspaceId,
      actor_id: actorId,
      artifact_pattern: pattern,
      operations: opsStr,
    });
    if (existing) return;
    const id = await this.nextSeq(workspaceId, "grant");
    await this.grants.insertOne({
      workspace_id: workspaceId, grant_id: id, actor_id: actorId, agent_class: null,
      artifact_pattern: pattern, operations: opsStr, created_at: new Date().toISOString(),
    });
  }

  async replaceActorGrants(
    workspaceId: string,
    actorId: string,
    grants: Array<{ pattern: string; ops: Operation[] }>,
  ): Promise<void> {
    await this.grants.deleteMany({ workspace_id: workspaceId, actor_id: actorId });
    const now = new Date().toISOString();
    for (const g of grants) {
      if (g.ops.length === 0) continue;
      const id = await this.nextSeq(workspaceId, "grant");
      await this.grants.insertOne({
        workspace_id: workspaceId, grant_id: id, actor_id: actorId, agent_class: null,
        artifact_pattern: g.pattern, operations: g.ops.join(","), created_at: now,
      });
    }
  }

  async listGrants(workspaceId: string, filter?: GrantFilter): Promise<Grant[]> {
    const f: Record<string, unknown> = { workspace_id: workspaceId };
    if (filter?.actor_id) f.actor_id = filter.actor_id;
    if (filter?.agent_class) f.agent_class = filter.agent_class;
    const docs = await this.grants.find(f).sort({ grant_id: 1 }).toArray();
    return docs.map((d) => ({
      id: d.grant_id, actor_id: d.actor_id, agent_class: d.agent_class,
      artifact_pattern: d.artifact_pattern,
      operations: d.operations.split(",") as Operation[],
      created_at: d.created_at,
    }));
  }

  async createGrant(workspaceId: string, grant: Omit<Grant, "id" | "created_at">): Promise<Grant> {
    const id = await this.nextSeq(workspaceId, "grant");
    const now = new Date().toISOString();
    await this.grants.insertOne({
      workspace_id: workspaceId, grant_id: id, actor_id: grant.actor_id, agent_class: grant.agent_class,
      artifact_pattern: grant.artifact_pattern, operations: grant.operations.join(","), created_at: now,
    });
    return { ...grant, id, created_at: now };
  }

  async deleteGrant(workspaceId: string, grantId: number): Promise<void> {
    await this.grants.deleteOne({ workspace_id: workspaceId, grant_id: grantId });
  }

  // ─── Provenance ─────────────────────────────────────────────────────────
  async recordProvenance(workspaceId: string, entry: Omit<ProvenanceRow, "id" | "created_at">): Promise<void> {
    assertWorkspaceUri(workspaceId, entry.artifact_uri);
    const provId = await this.nextSeq(workspaceId, "provenance");
    await this.provenance.insertOne({
      workspace_id: workspaceId, prov_id: provId, actor_id: entry.actor_id, operation: entry.operation,
      artifact_uri: entry.artifact_uri, version: entry.version, downstream_uri: entry.downstream_uri,
      created_at: new Date().toISOString(),
    });
  }

  async listProvenance(workspaceId: string, opts: ProvenanceListOpts): Promise<ProvenanceRow[]> {
    const f: Record<string, unknown> = { workspace_id: workspaceId };
    if (opts.artifact_uri) f.artifact_uri = opts.artifact_uri;
    if (opts.actor_id) f.actor_id = opts.actor_id;
    if (opts.operation) f.operation = opts.operation;
    if (opts.since) f.created_at = { $gte: opts.since.toISOString() };
    const limit = Math.max(1, Math.min(opts.limit ?? 100, 500));
    const docs = await this.provenance.find(f).sort({ created_at: -1 }).limit(limit).toArray();
    ensureWorkspaceAll(workspaceId, docs, "listProvenance");
    return docs.map((d) => ({
      id: d.prov_id, actor_id: d.actor_id, operation: d.operation as Operation,
      artifact_uri: d.artifact_uri, version: d.version, downstream_uri: d.downstream_uri,
      created_at: d.created_at,
    }));
  }

  // ─── Search ─────────────────────────────────────────────────────────────
  async search(workspaceId: string, opts: SearchOpts): Promise<SearchHit[]> {
    // Imported lazily to avoid loading Nomic ONNX weights on cold start for
    // keyword-only workloads. See ./hybrid.ts for the algorithm.
    const { hybridSearch } = await import("./hybrid.js");
    return hybridSearch(
      this,
      this.versions as unknown as Parameters<typeof hybridSearch>[1],
      this.artifacts as unknown as Parameters<typeof hybridSearch>[2],
      workspaceId,
      opts,
    );
  }

  async uscQuery(workspaceId: string, query: UscQuery): Promise<UscHit[]> {
    const { uscQueryMongo } = await import("./usc_query.js");
    // Fan out to federated remotes (Cascade, future Spatial Memory) in parallel
    // with the local Mongo query. Empty remote list → local-only behaviour.
    const [local, remote] = await Promise.all([
      uscQueryMongo(this, this.versions as unknown as Parameters<typeof uscQueryMongo>[1], workspaceId, query),
      this.federation.shouldFanOut(query) ? this.federation.fanOut(workspaceId, query) : Promise.resolve([] as UscHit[]),
    ]);
    // Fusion per SPEC §7.4: dedupe by (workspace_id, uri); keep highest match_score;
    // global rank by match_score; limit.
    const seen = new Map<string, UscHit>();
    for (const h of [...local, ...remote]) {
      const key = `${h.primitive.workspace_id}::${h.primitive.uri}`;
      const existing = seen.get(key);
      if (!existing || h.match_score > existing.match_score) seen.set(key, h);
    }
    const merged = [...seen.values()].sort((a, b) => b.match_score - a.match_score);
    return merged.slice(0, Math.max(1, Math.min(query.limit ?? 10, 100)));
  }

  // ─── Catalog (Mongo-native, via shared aggregator) ──────────────────────
  async getWorkspaceCatalog(
    workspaceId: string,
    actorId: string,
    workspace: WorkspaceCatalogMeta,
  ): Promise<WorkspaceCatalog> {
    const [arts, edgesPage, foldersList] = await Promise.all([
      this.listArtifactCards(workspaceId, actorId),
      this.listAllEdges(workspaceId, { limit: 5000 }),
      this.listFolderMetadata(workspaceId),
    ]);
    const folderMeta = new Map(foldersList.map((f) => [
      f.folder_path,
      { description: f.description, owner_actor: f.owner_actor },
    ]));
    const { buildWorkspaceCatalogFromData } = await import("contextvault-daemon/storage/catalog_builder");
    return buildWorkspaceCatalogFromData(workspaceId, workspace, arts, edgesPage.edges, folderMeta);
  }

  async getDeptCatalog(workspaceId: string, actorId: string, dept: string): Promise<DeptCatalog> {
    const [arts, edgesPage, foldersList] = await Promise.all([
      this.listArtifactCards(workspaceId, actorId),
      this.listAllEdges(workspaceId, { limit: 5000 }),
      this.listFolderMetadata(workspaceId),
    ]);
    const folderMeta = new Map(foldersList.map((f) => [
      f.folder_path,
      { description: f.description, owner_actor: f.owner_actor },
    ]));
    const { buildDeptCatalogFromData } = await import("contextvault-daemon/storage/catalog_builder");
    return buildDeptCatalogFromData(workspaceId, dept, arts, edgesPage.edges, folderMeta);
  }

  async getFolderCatalog(workspaceId: string, actorId: string, path: string): Promise<FolderCatalog | null> {
    const [arts, edgesPage, foldersList] = await Promise.all([
      this.listArtifactCards(workspaceId, actorId),
      this.listAllEdges(workspaceId, { limit: 5000 }),
      this.listFolderMetadata(workspaceId),
    ]);
    const folderMeta = new Map(foldersList.map((f) => [
      f.folder_path,
      { description: f.description, owner_actor: f.owner_actor },
    ]));
    const { buildFolderCatalogFromData } = await import("contextvault-daemon/storage/catalog_builder");
    return buildFolderCatalogFromData(workspaceId, path, arts, edgesPage.edges, folderMeta);
  }

  async listArtifactCards(workspaceId: string, actorId: string): Promise<ArtifactCardData[]> {
    // $lookup the head version's metadata in one round-trip
    const docs = await this.artifacts
      .aggregate([
        { $match: { workspace_id: workspaceId, deleted_at: null } },
        {
          $lookup: {
            from: "versions",
            let: { uri: "$uri", v: "$head_version" },
            pipeline: [
              { $match: { $expr: { $and: [
                { $eq: ["$workspace_id", workspaceId] },
                { $eq: ["$uri", "$$uri"] },
                { $eq: ["$version", "$$v"] },
              ] } } },
              { $project: { _id: 0, created_at: 1, content_bytes: 1, headline: 1, first_paragraph: 1, word_count: 1, doc_kind: 1 } },
            ],
            as: "v",
          },
        },
        { $project: {
          _id: 0,
          uri: 1,
          name: 1,
          content_type: 1,
          head_version: 1,
          created_at: 1,
          v: { $arrayElemAt: ["$v", 0] },
        } },
        { $sort: { uri: 1 } },
      ])
      .toArray();

    const cards: ArtifactCardData[] = [];
    for (const d of docs as Array<{
      uri: string; name: string; content_type: string; head_version: number; created_at: string;
      v?: { created_at: string; content_bytes: number; headline: string | null; first_paragraph: string | null; word_count: number | null; doc_kind: string | null };
    }>) {
      const r = await this.can(workspaceId, actorId, d.uri, "read");
      if (!r.allowed) continue;
      cards.push({
        uri: d.uri,
        name: d.name,
        content_type: d.content_type,
        head_version: d.head_version,
        created_at: d.created_at,
        updated_version_created_at: d.v?.created_at ?? d.created_at,
        byte_count: d.v?.content_bytes ?? 0,
        headline: d.v?.headline ?? null,
        first_paragraph: d.v?.first_paragraph ?? null,
        word_count: d.v?.word_count ?? null,
        doc_kind: d.v?.doc_kind ?? null,
      });
    }
    return cards;
  }

  // ─── Folder metadata ────────────────────────────────────────────────────
  async getFolderMetadata(workspaceId: string, folderPath: string): Promise<FolderMetadata | null> {
    const doc = await this.folderMeta.findOne({ workspace_id: workspaceId, folder_path: folderPath });
    if (!doc) return null;
    ensureWorkspace(workspaceId, doc, "getFolderMetadata");
    return doc as FolderMetadata;
  }

  async listFolderMetadata(workspaceId: string): Promise<FolderMetadata[]> {
    const docs = await this.folderMeta.find({ workspace_id: workspaceId }).sort({ folder_path: 1 }).toArray();
    ensureWorkspaceAll(workspaceId, docs, "listFolderMetadata");
    return docs as FolderMetadata[];
  }

  async deleteFolderMetadata(workspaceId: string, folderPath: string): Promise<boolean> {
    const r = await this.folderMeta.deleteOne({ workspace_id: workspaceId, folder_path: folderPath });
    return (r.deletedCount ?? 0) > 0;
  }

  async upsertFolderMetadata(
    workspaceId: string,
    folderPath: string,
    patch: FolderMetadataPatch,
  ): Promise<FolderMetadata> {
    const now = new Date().toISOString();
    await this.folderMeta.updateOne(
      { workspace_id: workspaceId, folder_path: folderPath },
      {
        $set: { ...patch, updated_at: now },
        $setOnInsert: { workspace_id: workspaceId, folder_path: folderPath, created_at: now },
      },
      { upsert: true },
    );
    return (await this.getFolderMetadata(workspaceId, folderPath))!;
  }

  // ─── Idempotency ────────────────────────────────────────────────────────
  async getIdempotencyRecord(workspaceId: string, actorId: string, key: string): Promise<IdempotencyRecord | null> {
    const doc = await this.idempotency.findOne({ workspace_id: workspaceId, actor_id: actorId, key });
    if (!doc) return null;
    ensureWorkspace(workspaceId, doc, "getIdempotencyRecord");
    return doc as IdempotencyRecord;
  }

  async saveIdempotencyRecord(workspaceId: string, record: IdempotencyRecord): Promise<void> {
    await this.idempotency.updateOne(
      { workspace_id: workspaceId, actor_id: record.actor_id, key: record.key },
      { $set: { ...record, workspace_id: workspaceId } },
      { upsert: true },
    );
  }

  async purgeIdempotencyRecords(workspaceId: string, olderThan: Date): Promise<number> {
    const r = await this.idempotency.deleteMany({
      workspace_id: workspaceId,
      created_at: { $lt: olderThan.toISOString() },
    });
    return r.deletedCount ?? 0;
  }

  // ─── Agent invocations ──────────────────────────────────────────────────
  async recordInvocationStart(workspaceId: string, actorId: string, startedAt: Date): Promise<number> {
    const id = await this.nextSeq(workspaceId, "invocation");
    await this.invocations.insertOne({
      workspace_id: workspaceId, invocation_id: id, actor_id: actorId, started_at: startedAt.toISOString(),
      finished_at: null, latency_ms: null, ok: null, error: null,
    });
    return id;
  }

  async recordInvocationEnd(workspaceId: string, invocationId: number, end: InvocationEnd): Promise<void> {
    await this.invocations.updateOne(
      { workspace_id: workspaceId, invocation_id: invocationId },
      { $set: {
        finished_at: end.finishedAt.toISOString(),
        latency_ms: end.latencyMs, ok: end.ok, error: end.error ?? null,
      } },
    );
  }

  // ─── Internal helpers exposed to hybrid.ts ──────────────────────────────
  /** @internal — used by hybrid search to fetch a small set of doc fields after rank. */
  async hydrateHits(workspaceId: string, uris: string[]): Promise<Map<string, { name: string; doc_kind: string | null; headline: string | null; first_paragraph: string | null }>> {
    const docs = await this.artifacts
      .aggregate([
        { $match: { workspace_id: workspaceId, uri: { $in: uris }, deleted_at: null } },
        {
          $lookup: {
            from: "versions",
            let: { uri: "$uri", v: "$head_version" },
            pipeline: [
              { $match: { $expr: { $and: [
                { $eq: ["$workspace_id", workspaceId] },
                { $eq: ["$uri", "$$uri"] },
                { $eq: ["$version", "$$v"] },
              ] } } },
              { $project: { _id: 0, doc_kind: 1, headline: 1, first_paragraph: 1 } },
            ],
            as: "v",
          },
        },
        { $project: { _id: 0, uri: 1, name: 1, v: { $arrayElemAt: ["$v", 0] } } },
      ])
      .toArray();
    const out = new Map<string, { name: string; doc_kind: string | null; headline: string | null; first_paragraph: string | null }>();
    for (const d of docs as Array<{ uri: string; name: string; v?: { doc_kind: string | null; headline: string | null; first_paragraph: string | null } }>) {
      out.set(d.uri, {
        name: d.name,
        doc_kind: d.v?.doc_kind ?? null,
        headline: d.v?.headline ?? null,
        first_paragraph: d.v?.first_paragraph ?? null,
      });
    }
    return out;
  }
}

// ─── Local helpers ────────────────────────────────────────────────────────

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function uriMatches(pattern: string, uri: string): boolean {
  const p = pattern.replace(/^ctx:\/\//, "");
  const u = uri.replace(/^ctx:\/\//, "");
  return minimatch(u, p, { dot: true });
}

function stripWs(edge: EdgeDoc): Edge {
  const { workspace_id: _ws, ...rest } = edge;
  return rest;
}

/** Normalize a raw Mongo version doc into a VersionRecord. Legacy versions written
 *  before USC was wired in have `usc` absent; surface as null rather than undefined. */
function normalizeVersionDoc(doc: VersionDoc & { _id?: unknown }): VersionRecord {
  const { _id: _ignore, ...rest } = doc;
  void _ignore;
  return {
    ...rest,
    usc: rest.usc ?? null,
  };
}
