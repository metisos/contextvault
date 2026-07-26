// SqliteStorageProvider — wraps the existing SQLite + filesystem blob store
// behind the StorageProvider interface. This is a delegating wrapper, not a
// reimplementation — db.ts / blobstore.ts / permissions.ts / catalog.ts /
// extract_metadata.ts remain canonical. The provider's job is the cross-cutting
// concerns: async surface, workspace_id validation, and shape adaptation.
//
// Notes:
//   - Single SQLite file per daemon; workspace_id is derived from the URI prefix
//     and validated at every method boundary (defense in depth).
//   - Vector search is not supported in the SQLite path in v1. The mode falls
//     back to keyword (FTS5 BM25) and a warning is logged. sqlite-vec hybrid
//     is a future enhancement (Phase 5.4 in the plan).

import type { Database } from "better-sqlite3";
import { createHash } from "node:crypto";
import { BlobStore } from "../../blobstore.js";
import { can as canSqlite } from "../../permissions.js";
import { extractMetadata } from "../../extract_metadata.js";
import { EventBus } from "../../events.js";
import { parseUri, type ChangeEvent } from "../../types.js";
import { resolveUsc } from "../usc_defaults.js";
import type { UscPrimitiveBlock } from "../types.js";
import {
  buildWorkspaceCatalog,
  buildDeptCatalog,
  buildFolderCatalog,
} from "../../catalog.js";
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
} from "../types.js";
import { UnsupportedModeError } from "../types.js";
import { cosine, type EmbedProvider } from "../../embed/types.js";
import { EmbedQueue, blobToVec } from "./semantic.js";
import { rrfFuse } from "../rrf.js";
import type {
  Edge,
  Grant,
  Actor,
  ProvenanceRow,
  Operation,
} from "../../types.js";

function assertWorkspaceUri(workspaceId: string, uri: string): void {
  const parsed = parseUri(uri);
  if (parsed.org !== workspaceId) {
    throw new Error(`workspace_id mismatch: expected ${workspaceId}, got ${parsed.org} (uri=${uri})`);
  }
}

function nowIso(): string {
  return new Date().toISOString();
}

// Raw row shape returned by the USC-aware SELECTs.
interface UscVersionRow {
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
  usc_spatial_s: string | null;
  usc_spatial_frame: string | null;
  usc_spatial_sigma: number | null;
  usc_temporal_t: string | null;
  usc_temporal_sigma: number | null;
  usc_provenance: string | null;
  usc_tier: string | null;
}

function hydrateVersionRow(row: UscVersionRow, workspaceId: string): VersionRecord {
  let usc: UscPrimitiveBlock | null = null;
  if (row.usc_tier && row.usc_temporal_t != null && row.usc_provenance) {
    try {
      const provenance = JSON.parse(row.usc_provenance);
      const spatial_s = row.usc_spatial_s ? (JSON.parse(row.usc_spatial_s) as [number, number, number]) : null;
      usc = {
        spatial: spatial_s && row.usc_spatial_frame
          ? { s: spatial_s, frame: row.usc_spatial_frame, σs: row.usc_spatial_sigma ?? 0 }
          : null,
        temporal: { t: row.usc_temporal_t, σt: row.usc_temporal_sigma ?? 1 },
        provenance,
        tier: row.usc_tier as UscPrimitiveBlock["tier"],
      };
    } catch {
      // Corrupt USC blob — surface as null rather than throw. Backfill will repair.
      usc = null;
    }
  }
  return {
    uri: row.uri,
    version: row.version,
    author_id: row.author_id,
    summary: row.summary,
    content_hash: row.content_hash,
    content_bytes: row.content_bytes,
    created_at: row.created_at,
    workspace_id: workspaceId,
    text_extract: row.text_extract,
    headline: row.headline,
    first_paragraph: row.first_paragraph,
    word_count: row.word_count,
    doc_kind: row.doc_kind,
    embedding: null,
    semantic_text: null,
    usc,
  };
}

export interface SqliteStorageProviderOpts {
  db: Database;
  blobs: BlobStore;
  events: EventBus;
  /** Optional semantic layer (V8). Omit (or pass the noop backend's output as
   *  null) and the provider is keyword-only — vector/hybrid degrade to FTS5. */
  embedder?: EmbedProvider | null;
}

export class SqliteStorageProvider implements StorageProvider {
  private readonly db: Database;
  private readonly blobs: BlobStore;
  private readonly events: EventBus;
  private readonly embedder: EmbedProvider | null;
  private readonly embedQueue: EmbedQueue | null;
  private warnedVectorFallback = false;

  constructor(opts: SqliteStorageProviderOpts) {
    this.db = opts.db;
    this.blobs = opts.blobs;
    this.events = opts.events;
    // The noop backend emits zero vectors — persisting those would poison the
    // vector lane (every cosine 0), so treat it the same as "no embedder".
    this.embedder = opts.embedder && opts.embedder.model_id !== "noop" ? opts.embedder : null;
    this.embedQueue = this.embedder ? new EmbedQueue(this.db, this.embedder) : null;
  }

  /** On-boot backfill hook (see index.ts) — embeds every version that predates
   *  V8 or was written while embedding was disabled. Resolves when done. */
  async embedBackfillMissing(opts?: { log?: boolean }): Promise<number> {
    if (!this.embedQueue) return 0;
    return this.embedQueue.backfillMissing({ log: opts?.log });
  }

  /** Stop background embedding (daemon shutdown). */
  stopEmbedding(): void {
    this.embedQueue?.stop();
  }

  /** True when a vector lane can actually run (routes/search.ts consults this
   *  so the response's `mode` reflects what really executed). */
  supportsVector(): boolean {
    return this.embedder !== null;
  }

  // ─── Lifecycle ──────────────────────────────────────────────────────────
  async init(): Promise<void> {
    // db.ts already ran migrations during openDb(); nothing else to do.
  }

  async close(): Promise<void> {
    this.db.close();
  }

  async healthCheck(): Promise<HealthStatus> {
    const t0 = Date.now();
    try {
      this.db.prepare("SELECT 1").get();
      return {
        ok: true,
        deps: { sqlite: { ok: true, latency_ms: Date.now() - t0 } },
      };
    } catch (e) {
      return {
        ok: false,
        deps: { sqlite: { ok: false, error: (e as Error).message } },
      };
    }
  }

  // ─── Artifacts ──────────────────────────────────────────────────────────
  async getArtifact(workspaceId: string, uri: string): Promise<ArtifactRecord | null> {
    assertWorkspaceUri(workspaceId, uri);
    const row = this.db
      .prepare(
        `SELECT uri, name, content_type, head_version, created_at, updated_at, deleted_at
         FROM artifacts WHERE uri = ?`,
      )
      .get(uri) as ArtifactRecord | undefined;
    if (!row) return null;
    return { ...row, workspace_id: workspaceId };
  }

  async listArtifacts(workspaceId: string, opts: ListArtifactsOpts): Promise<ArtifactRecord[]> {
    const prefix = opts.prefix ?? `ctx://${workspaceId}/`;
    if (!prefix.startsWith(`ctx://${workspaceId}/`)) {
      throw new Error(`prefix must be scoped to workspace ${workspaceId}, got ${prefix}`);
    }
    const includeDeleted = opts.includeDeleted ?? false;
    const orderBy = opts.orderBy ?? "created_at";
    const orderCol = orderBy === "uri" ? "uri" : orderBy === "updated_at" ? "created_at" : "created_at";
    const limit = Math.max(1, Math.min(opts.limit ?? 100, 1000));
    const offset = Math.max(0, opts.offset ?? 0);

    const rows = this.db
      .prepare(
        `SELECT uri, name, content_type, head_version, created_at, updated_at, deleted_at
         FROM artifacts
         WHERE uri LIKE ?
           ${includeDeleted ? "" : "AND deleted_at IS NULL"}
         ORDER BY ${orderCol} DESC
         LIMIT ? OFFSET ?`,
      )
      .all(prefix + "%", limit, offset) as ArtifactRecord[];
    return rows.map((r) => ({ ...r, workspace_id: workspaceId }));
  }

  async commitWrite(workspaceId: string, write: WriteRequest): Promise<WriteResult> {
    assertWorkspaceUri(workspaceId, write.uri);

    const sha = createHash("sha256").update(write.content).digest("hex");
    const blobExisted = this.blobs.has(sha);
    if (!blobExisted) this.blobs.write(write.content);
    const bytes = write.content.length;

    let createdArtifact = false;
    let newVersion = 0;

    const tx = this.db.transaction(() => {
      const existing = this.db
        .prepare("SELECT head_version, deleted_at FROM artifacts WHERE uri = ?")
        .get(write.uri) as { head_version: number; deleted_at: string | null } | undefined;

      const now = nowIso();
      if (!existing) {
        if (!write.create) {
          throw new Error(`artifact ${write.uri} does not exist (pass create.name to bootstrap)`);
        }
        this.db
          .prepare(
            `INSERT INTO artifacts (uri, name, content_type, head_version, created_at, updated_at)
             VALUES (?, ?, ?, 1, ?, ?)`,
          )
          .run(write.uri, write.create.name, write.contentType, now, now);
        createdArtifact = true;
        newVersion = 1;
      } else {
        newVersion = existing.head_version + 1;
        this.db
          .prepare(`UPDATE artifacts SET head_version = ?, deleted_at = NULL, updated_at = ? WHERE uri = ?`)
          .run(newVersion, now, write.uri);
      }

      // Extract metadata (or use caller-provided patch). extractMetadata only
      // produces headline/first_paragraph/word_count/doc_kind — text_extract
      // comes from extract.ts (mammoth/pdf-parse) which the caller runs
      // upstream and passes via write.metadata.
      // For text/* uploads, default text_extract to the raw content so
      // keyword search can index the body. Binary uploads must pre-extract
      // (mammoth/pdf-parse) and pass via metadata.
      const isText = write.contentType.startsWith("text/");
      const rawText = isText ? write.content.toString("utf8") : "";
      const fallback = extractMetadata(rawText, write.contentType, write.create?.name ?? "");
      const meta: VersionMetadataPatch = {
        text_extract: write.metadata?.text_extract ?? (isText ? rawText : null),
        headline: write.metadata?.headline ?? fallback.headline,
        first_paragraph: write.metadata?.first_paragraph ?? fallback.first_paragraph,
        word_count: write.metadata?.word_count ?? fallback.word_count,
        doc_kind: write.metadata?.doc_kind ?? fallback.doc_kind,
      };

      // USC primitive — caller-supplied or synthesized via resolveUsc
      const usc = resolveUsc(write);

      this.db
        .prepare(
          `INSERT INTO versions
            (uri, version, author_id, summary, content_hash, content_bytes, created_at,
             text_extract, headline, first_paragraph, word_count, doc_kind,
             usc_spatial_s, usc_spatial_frame, usc_spatial_sigma,
             usc_temporal_t, usc_temporal_sigma, usc_provenance, usc_tier)
           VALUES (?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?,  ?, ?, ?,  ?, ?, ?, ?)`,
        )
        .run(
          write.uri,
          newVersion,
          write.authorId,
          sha,
          bytes,
          now,
          meta.text_extract ?? null,
          meta.headline ?? null,
          meta.first_paragraph ?? null,
          meta.word_count ?? null,
          meta.doc_kind ?? null,
          usc.spatial ? JSON.stringify(usc.spatial.s) : null,
          usc.spatial?.frame ?? null,
          usc.spatial?.σs ?? null,
          usc.temporal.t,
          usc.temporal.σt,
          JSON.stringify(usc.provenance),
          usc.tier,
        );

      this.db
        .prepare(
          `INSERT INTO provenance (actor_id, operation, artifact_uri, version, created_at)
           VALUES (?, 'write', ?, ?, ?)`,
        )
        .run(write.authorId, write.uri, newVersion, now);
    });

    tx();

    // Semantic layer: embed AFTER the transaction, off the write path. A
    // failed/slow model never blocks or fails a write.
    this.embedQueue?.enqueue(write.uri, newVersion);

    // Emit event AFTER the transaction
    const event: ChangeEvent = write.customEvent
      ? { ...write.customEvent, event_id: crypto.randomUUID(), created_at: nowIso() } as ChangeEvent
      : {
          event_id: crypto.randomUUID(),
          event_type: createdArtifact ? "artifact.created" : "artifact.updated",
          artifact_uri: write.uri,
          version: newVersion,
          author_id: write.authorId,
          created_at: nowIso(),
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

  async softDelete(workspaceId: string, uri: string, actorId: string): Promise<void> {
    assertWorkspaceUri(workspaceId, uri);
    const now = nowIso();
    this.db.prepare("UPDATE artifacts SET deleted_at = ?, updated_at = ? WHERE uri = ?").run(now, now, uri);
    this.db
      .prepare(
        `INSERT INTO provenance (actor_id, operation, artifact_uri, created_at) VALUES (?, 'write', ?, ?)`,
      )
      .run(actorId, uri, now);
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
    const tx = this.db.transaction(() => {
      this.db.prepare("UPDATE artifacts SET uri = ?, updated_at = ? WHERE uri = ?").run(toUri, nowIso(), fromUri);
      this.db.prepare("UPDATE versions SET uri = ? WHERE uri = ?").run(toUri, fromUri);
      this.db.prepare("UPDATE edges SET source_uri = ? WHERE source_uri = ?").run(toUri, fromUri);
      this.db.prepare("UPDATE edges SET target_uri = ? WHERE target_uri = ?").run(toUri, fromUri);
    });
    tx();
    this.events.emit({
      event_id: crypto.randomUUID(),
      event_type: "artifact.moved",
      from_uri: fromUri,
      to_uri: toUri,
      author_id: actorId,
      created_at: nowIso(),
    });
  }

  async artifactExists(workspaceId: string, uri: string): Promise<boolean> {
    assertWorkspaceUri(workspaceId, uri);
    const row = this.db
      .prepare("SELECT 1 FROM artifacts WHERE uri = ? AND deleted_at IS NULL")
      .get(uri);
    return Boolean(row);
  }

  // ─── Versions ───────────────────────────────────────────────────────────
  async getVersion(workspaceId: string, uri: string, version: number): Promise<VersionRecord | null> {
    assertWorkspaceUri(workspaceId, uri);
    const row = this.db
      .prepare(
        `SELECT uri, version, author_id, summary, content_hash, content_bytes, created_at,
                text_extract, headline, first_paragraph, word_count, doc_kind,
                usc_spatial_s, usc_spatial_frame, usc_spatial_sigma,
                usc_temporal_t, usc_temporal_sigma, usc_provenance, usc_tier
         FROM versions WHERE uri = ? AND version = ?`,
      )
      .get(uri, version) as UscVersionRow | undefined;
    if (!row) return null;
    return hydrateVersionRow(row, workspaceId);
  }

  async getArtifactCreator(workspaceId: string, uri: string): Promise<string | null> {
    assertWorkspaceUri(workspaceId, uri);
    const row = this.db
      .prepare("SELECT author_id FROM versions WHERE uri = ? AND version = 1")
      .get(uri) as { author_id: string } | undefined;
    return row?.author_id ?? null;
  }

  async listVersions(workspaceId: string, uri: string): Promise<VersionRecord[]> {
    assertWorkspaceUri(workspaceId, uri);
    const rows = this.db
      .prepare(
        `SELECT uri, version, author_id, summary, content_hash, content_bytes, created_at,
                text_extract, headline, first_paragraph, word_count, doc_kind,
                usc_spatial_s, usc_spatial_frame, usc_spatial_sigma,
                usc_temporal_t, usc_temporal_sigma, usc_provenance, usc_tier
         FROM versions WHERE uri = ? ORDER BY version DESC`,
      )
      .all(uri) as UscVersionRow[];
    return rows.map((r) => hydrateVersionRow(r, workspaceId));
  }

  async updateVersionMetadata(
    workspaceId: string,
    uri: string,
    version: number,
    patch: VersionMetadataPatch,
  ): Promise<boolean> {
    assertWorkspaceUri(workspaceId, uri);
    const fields: string[] = [];
    const values: unknown[] = [];
    if (patch.text_extract !== undefined) { fields.push("text_extract = ?"); values.push(patch.text_extract); }
    if (patch.headline !== undefined) { fields.push("headline = ?"); values.push(patch.headline); }
    if (patch.first_paragraph !== undefined) { fields.push("first_paragraph = ?"); values.push(patch.first_paragraph); }
    if (patch.word_count !== undefined) { fields.push("word_count = ?"); values.push(patch.word_count); }
    if (patch.doc_kind !== undefined) { fields.push("doc_kind = ?"); values.push(patch.doc_kind); }
    // Note: embedding and semantic_text are not persisted in SQLite v1 — there's
    // no column for them. The Mongo provider stores both. Silently dropped here.
    // USC fields persist via V7 columns when patch carries them.
    if (patch.usc !== undefined) {
      if (patch.usc === null) {
        fields.push("usc_spatial_s = ?", "usc_spatial_frame = ?", "usc_spatial_sigma = ?",
                    "usc_temporal_t = ?", "usc_temporal_sigma = ?", "usc_provenance = ?", "usc_tier = ?");
        values.push(null, null, null, null, null, null, null);
      } else {
        fields.push("usc_spatial_s = ?", "usc_spatial_frame = ?", "usc_spatial_sigma = ?",
                    "usc_temporal_t = ?", "usc_temporal_sigma = ?", "usc_provenance = ?", "usc_tier = ?");
        values.push(
          patch.usc.spatial ? JSON.stringify(patch.usc.spatial.s) : null,
          patch.usc.spatial?.frame ?? null,
          patch.usc.spatial?.σs ?? null,
          patch.usc.temporal.t,
          patch.usc.temporal.σt,
          JSON.stringify(patch.usc.provenance),
          patch.usc.tier,
        );
      }
    }
    if (fields.length === 0) return false;
    values.push(uri, version);
    const r = this.db
      .prepare(`UPDATE versions SET ${fields.join(", ")} WHERE uri = ? AND version = ?`)
      .run(...(values as never[]));
    return r.changes > 0;
  }

  // ─── Blobs ──────────────────────────────────────────────────────────────
  async readBlob(_workspaceId: string, sha256: string): Promise<Buffer | null> {
    if (!this.blobs.has(sha256)) return null;
    return this.blobs.read(sha256);
  }

  async blobExists(_workspaceId: string, sha256: string): Promise<boolean> {
    return this.blobs.has(sha256);
  }

  // ─── Edges ──────────────────────────────────────────────────────────────
  async getOutgoingEdges(workspaceId: string, sourceUri: string): Promise<Edge[]> {
    assertWorkspaceUri(workspaceId, sourceUri);
    return this.db
      .prepare(
        `SELECT source_uri, target_uri, edge_type, author_id, summary, created_at
         FROM edges WHERE source_uri = ?`,
      )
      .all(sourceUri) as Edge[];
  }

  async getIncomingEdges(workspaceId: string, targetUri: string): Promise<Edge[]> {
    assertWorkspaceUri(workspaceId, targetUri);
    return this.db
      .prepare(
        `SELECT source_uri, target_uri, edge_type, author_id, summary, created_at
         FROM edges WHERE target_uri = ?`,
      )
      .all(targetUri) as Edge[];
  }

  async listAllEdges(workspaceId: string, opts: PageOpts): Promise<{ edges: Edge[]; nextCursor: string | null }> {
    const limit = Math.max(1, Math.min(opts.limit ?? 200, 1000));
    const cursor = opts.cursor ? parseInt(opts.cursor, 10) : 0;
    const prefix = `ctx://${workspaceId}/`;
    const rows = this.db
      .prepare(
        `SELECT rowid, source_uri, target_uri, edge_type, author_id, summary, created_at
         FROM edges
         WHERE (source_uri LIKE ? OR target_uri LIKE ?)
           AND rowid > ?
         ORDER BY rowid ASC
         LIMIT ?`,
      )
      .all(prefix + "%", prefix + "%", cursor, limit) as Array<Edge & { rowid: number }>;
    const nextCursor = rows.length === limit ? String(rows[rows.length - 1].rowid) : null;
    return { edges: rows.map(({ rowid: _r, ...e }) => e), nextCursor };
  }

  async createEdge(workspaceId: string, edge: Edge): Promise<void> {
    assertWorkspaceUri(workspaceId, edge.source_uri);
    assertWorkspaceUri(workspaceId, edge.target_uri);
    this.db
      .prepare(
        `INSERT OR IGNORE INTO edges (source_uri, edge_type, target_uri, author_id, summary, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(edge.source_uri, edge.edge_type, edge.target_uri, edge.author_id, edge.summary, edge.created_at);
    this.events.emit({
      event_id: crypto.randomUUID(),
      event_type: "edge.created",
      source_uri: edge.source_uri,
      target_uri: edge.target_uri,
      edge_type: edge.edge_type,
      author_id: edge.author_id,
      created_at: nowIso(),
    });
  }

  async deleteEdge(workspaceId: string, sourceUri: string, edgeType: string, targetUri: string): Promise<void> {
    assertWorkspaceUri(workspaceId, sourceUri);
    assertWorkspaceUri(workspaceId, targetUri);
    this.db
      .prepare(`DELETE FROM edges WHERE source_uri = ? AND edge_type = ? AND target_uri = ?`)
      .run(sourceUri, edgeType, targetUri);
    this.events.emit({
      event_id: crypto.randomUUID(),
      event_type: "edge.removed",
      source_uri: sourceUri,
      target_uri: targetUri,
      edge_type: edgeType,
      author_id: "system",
      created_at: nowIso(),
    });
  }

  // ─── Actors ─────────────────────────────────────────────────────────────
  async getActor(_workspaceId: string, actorId: string): Promise<Actor | null> {
    const row = this.db
      .prepare("SELECT actor_id, actor_type, name, agent_class FROM actors WHERE actor_id = ?")
      .get(actorId) as Actor | undefined;
    return row ?? null;
  }

  async listActors(_workspaceId: string, filter?: ActorFilter): Promise<Actor[]> {
    const where: string[] = [];
    const args: unknown[] = [];
    if (filter?.actor_type) { where.push("actor_type = ?"); args.push(filter.actor_type); }
    if (filter?.agent_class) { where.push("agent_class = ?"); args.push(filter.agent_class); }
    const sql = `SELECT actor_id, actor_type, name, agent_class FROM actors ${where.length ? "WHERE " + where.join(" AND ") : ""}`;
    return this.db.prepare(sql).all(...(args as never[])) as Actor[];
  }

  async upsertActor(_workspaceId: string, actor: Actor, heartbeat = false): Promise<void> {
    const now = nowIso();
    if (heartbeat) {
      this.db
        .prepare(
          `INSERT INTO actors (actor_id, actor_type, name, agent_class, last_seen_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(actor_id) DO UPDATE SET last_seen_at = excluded.last_seen_at`,
        )
        .run(actor.actor_id, actor.actor_type, actor.name, actor.agent_class, now, now);
    } else {
      this.db
        .prepare(
          `INSERT OR IGNORE INTO actors (actor_id, actor_type, name, agent_class, created_at)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run(actor.actor_id, actor.actor_type, actor.name, actor.agent_class, now);
    }
  }

  async heartbeatActor(_workspaceId: string, actorId: string): Promise<void> {
    this.db.prepare("UPDATE actors SET last_seen_at = ? WHERE actor_id = ?").run(nowIso(), actorId);
  }

  // ─── Permissions ────────────────────────────────────────────────────────
  async can(workspaceId: string, actorId: string, uri: string, op: Operation): Promise<CanResult> {
    assertWorkspaceUri(workspaceId, uri);
    return canSqlite({ db: this.db }, actorId, uri, op);
  }

  async ensureGrant(_workspaceId: string, actorId: string, pattern: string, ops: Operation[]): Promise<void> {
    const existing = this.db
      .prepare(
        `SELECT id FROM grants WHERE actor_id = ? AND artifact_pattern = ? AND operations = ?`,
      )
      .get(actorId, pattern, ops.join(",")) as { id: number } | undefined;
    if (existing) return;
    this.db
      .prepare(
        `INSERT INTO grants (actor_id, artifact_pattern, operations, created_at)
         VALUES (?, ?, ?, ?)`,
      )
      .run(actorId, pattern, ops.join(","), nowIso());
  }

  async replaceActorGrants(
    _workspaceId: string,
    actorId: string,
    grants: Array<{ pattern: string; ops: Operation[] }>,
  ): Promise<void> {
    const now = nowIso();
    const del = this.db.prepare("DELETE FROM grants WHERE actor_id = ?");
    const ins = this.db.prepare(
      `INSERT INTO grants (actor_id, artifact_pattern, operations, created_at) VALUES (?, ?, ?, ?)`,
    );
    const tx = this.db.transaction(() => {
      del.run(actorId);
      for (const g of grants) {
        if (g.ops.length === 0) continue;
        ins.run(actorId, g.pattern, g.ops.join(","), now);
      }
    });
    tx();
  }

  async listGrants(_workspaceId: string, filter?: GrantFilter): Promise<Grant[]> {
    const where: string[] = [];
    const args: unknown[] = [];
    if (filter?.actor_id) { where.push("actor_id = ?"); args.push(filter.actor_id); }
    if (filter?.agent_class) { where.push("agent_class = ?"); args.push(filter.agent_class); }
    const rows = this.db
      .prepare(
        `SELECT id, actor_id, agent_class, artifact_pattern, operations, created_at
         FROM grants ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY id ASC`,
      )
      .all(...(args as never[])) as Array<Omit<Grant, "operations"> & { operations: string }>;
    return rows.map((r) => ({ ...r, operations: r.operations.split(",") as Operation[] }));
  }

  async createGrant(_workspaceId: string, grant: Omit<Grant, "id" | "created_at">): Promise<Grant> {
    const now = nowIso();
    const r = this.db
      .prepare(
        `INSERT INTO grants (actor_id, agent_class, artifact_pattern, operations, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(
        grant.actor_id,
        grant.agent_class,
        grant.artifact_pattern,
        grant.operations.join(","),
        now,
      );
    return { ...grant, id: Number(r.lastInsertRowid), created_at: now };
  }

  async deleteGrant(_workspaceId: string, grantId: number): Promise<void> {
    this.db.prepare("DELETE FROM grants WHERE id = ?").run(grantId);
  }

  // ─── Provenance ─────────────────────────────────────────────────────────
  async recordProvenance(
    workspaceId: string,
    entry: Omit<ProvenanceRow, "id" | "created_at">,
  ): Promise<void> {
    assertWorkspaceUri(workspaceId, entry.artifact_uri);
    this.db
      .prepare(
        `INSERT INTO provenance (actor_id, operation, artifact_uri, version, downstream_uri, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(entry.actor_id, entry.operation, entry.artifact_uri, entry.version, entry.downstream_uri, nowIso());
  }

  async listProvenance(workspaceId: string, opts: ProvenanceListOpts): Promise<ProvenanceRow[]> {
    const prefix = `ctx://${workspaceId}/`;
    const where: string[] = ["artifact_uri LIKE ?"];
    const args: unknown[] = [prefix + "%"];
    if (opts.artifact_uri) { where.push("artifact_uri = ?"); args.push(opts.artifact_uri); }
    if (opts.actor_id) { where.push("actor_id = ?"); args.push(opts.actor_id); }
    if (opts.operation) { where.push("operation = ?"); args.push(opts.operation); }
    if (opts.since) { where.push("created_at >= ?"); args.push(opts.since.toISOString()); }
    const limit = Math.max(1, Math.min(opts.limit ?? 100, 500));
    return this.db
      .prepare(
        `SELECT id, actor_id, operation, artifact_uri, version, downstream_uri, created_at
         FROM provenance WHERE ${where.join(" AND ")}
         ORDER BY created_at DESC LIMIT ?`,
      )
      .all(...(args as never[]), limit) as ProvenanceRow[];
  }

  // ─── Search ─────────────────────────────────────────────────────────────
  //
  // Three modes since V8 (mirrors the Mongo path's retrieval model):
  //   keyword — FTS5 BM25 (unchanged, the default)
  //   vector  — query embedding vs in-process cosine over versions.embedding
  //   hybrid  — RRF (k=60) fusion of both lanes
  // Permission filter is applied AFTER lane ranking/fusion, same as Mongo.
  // No embedder configured → vector/hybrid degrade to keyword with one warn.
  async search(workspaceId: string, opts: SearchOpts): Promise<SearchHit[]> {
    let mode = opts.mode ?? "keyword";
    if ((mode === "vector" || mode === "hybrid") && !this.embedder) {
      if (!this.warnedVectorFallback) {
        this.warnedVectorFallback = true;
        console.warn(
          `[search] '${mode}' requested but no embed backend is configured — falling back to keyword (set EMBED_BACKEND=nomic to enable)`,
        );
      }
      mode = "keyword";
    }

    const limit = Math.max(1, Math.min(opts.limit ?? 10, 50));
    // Over-fetch per lane: the post-fusion permission/dept/doc_kind filters
    // can only shrink the list.
    const laneLimit = limit * 3;

    const keywordLane = mode !== "vector" ? this.runKeywordLane(workspaceId, opts.query, laneLimit) : [];
    const vectorLane = mode !== "keyword" ? await this.runVectorLane(workspaceId, opts.query, laneLimit) : [];

    let ranked: Array<{ uri: string; score: number }>;
    if (mode === "keyword") {
      ranked = keywordLane;
    } else if (mode === "vector") {
      ranked = vectorLane;
    } else {
      ranked = rrfFuse([keywordLane.map((h) => h.uri), vectorLane.map((h) => h.uri)]).map(
        ([uri, score]) => ({ uri, score }),
      );
    }

    const keywordByUri = new Map(keywordLane.map((h) => [h.uri, h]));
    const vectorUris = new Set(vectorLane.map((h) => h.uri));

    const out: SearchHit[] = [];
    for (const h of ranked) {
      const okRes = await this.can(workspaceId, opts.actorId, h.uri, "read");
      if (!okRes.allowed) continue;
      const parsed = parseUri(h.uri);
      if (opts.dept && parsed.domain !== opts.dept) continue;
      const meta = this.db
        .prepare(
          `SELECT a.name, v.doc_kind, v.headline, v.first_paragraph FROM versions v
           JOIN artifacts a ON a.uri = v.uri AND a.head_version = v.version
           WHERE a.uri = ?`,
        )
        .get(h.uri) as
        | { name: string; doc_kind: string | null; headline: string | null; first_paragraph: string | null }
        | undefined;
      if (!meta) continue;
      if (opts.doc_kind && meta.doc_kind !== opts.doc_kind) continue;
      const kw = keywordByUri.get(h.uri);
      const matched_in: string[] = [];
      if (kw) matched_in.push("content");
      if (vectorUris.has(h.uri)) matched_in.push("semantic");
      out.push({
        uri: h.uri,
        name: meta.name,
        snippet: (kw?.snippet || meta.first_paragraph || meta.headline || meta.name).slice(0, 200),
        score: h.score,
        matched_in,
        doc_kind: meta.doc_kind,
      });
      if (out.length >= limit) break;
    }
    return out;
  }

  /** FTS5 BM25 lane. Returns best-first {uri, score, snippet}. */
  private runKeywordLane(
    workspaceId: string,
    query: string,
    laneLimit: number,
  ): Array<{ uri: string; score: number; snippet: string }> {
    const orgPrefix = `ctx://${workspaceId}/`;
    const terms = query.split(/\s+/).filter(Boolean).map((t) => `"${t.replace(/"/g, '""')}"`);
    if (terms.length === 0) return [];
    const ftsQuery = terms.join(" AND ");
    const rows = this.db
      .prepare(
        `SELECT uri, name, headline, first_paragraph, content,
                -bm25(artifacts_fts, 0.0, 4.0, 3.0, 2.0, 1.0) AS score
         FROM artifacts_fts
         WHERE artifacts_fts MATCH ? AND uri LIKE ?
         ORDER BY score DESC
         LIMIT ?`,
      )
      .all(ftsQuery, orgPrefix + "%", laneLimit) as Array<{
        uri: string; name: string; headline: string; first_paragraph: string; content: string; score: number;
      }>;
    return rows.map((h) => ({
      uri: h.uri,
      score: h.score,
      snippet: (h.content || h.first_paragraph || h.headline || h.name).slice(0, 200),
    }));
  }

  /** In-process cosine lane over head-version embeddings. Best-first {uri, score}. */
  private async runVectorLane(
    workspaceId: string,
    query: string,
    laneLimit: number,
  ): Promise<Array<{ uri: string; score: number }>> {
    if (!this.embedder) return [];
    let queryEmb: number[];
    try {
      [queryEmb] = await this.embedder.embed([query], "query");
    } catch (e) {
      console.warn(`[search] query embed failed — vector lane skipped: ${(e as Error).message}`);
      return [];
    }
    const orgPrefix = `ctx://${workspaceId}/`;
    // Head versions only, deleted excluded, workspace-scoped. Linear scan is
    // the deliberate design (same as the Mongo path): sub-100ms to ~100k docs.
    const rows = this.db
      .prepare(
        `SELECT v.uri, v.embedding FROM versions v
         JOIN artifacts a ON a.uri = v.uri AND a.head_version = v.version
         WHERE a.deleted_at IS NULL AND v.embedding IS NOT NULL AND v.uri LIKE ?`,
      )
      .all(orgPrefix + "%") as Array<{ uri: string; embedding: Buffer }>;
    const scored = rows.map((r) => ({ uri: r.uri, score: cosine(queryEmb, blobToVec(r.embedding)) }));
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, laneLimit);
  }

  async uscQuery(workspaceId: string, q: UscQuery): Promise<UscHit[]> {
    // Spatial queries not supported in v1 SQLite path (no spatial index;
    // the Mongo provider is the production target). Fail loudly.
    if (q.spatial) throw new UnsupportedModeError("usc:spatial", "SqliteStorageProvider");

    const limit = Math.max(1, Math.min(q.limit ?? 10, 100));
    const threshold = q.threshold ?? 0.05;
    const orgPrefix = `ctx://${workspaceId}/`;

    // Pre-filter by workspace + tier; pull rows that have USC populated.
    const tiers = q.tier ? (Array.isArray(q.tier) ? q.tier : [q.tier]) : null;
    const tierClause = tiers ? `AND usc_tier IN (${tiers.map(() => "?").join(",")})` : "";
    const args: unknown[] = [orgPrefix + "%"];
    if (tiers) args.push(...tiers);

    const rows = this.db
      .prepare(
        `SELECT v.uri, v.usc_temporal_t, v.usc_temporal_sigma, v.usc_provenance, v.usc_tier,
                a.name
         FROM versions v
         JOIN artifacts a ON a.uri = v.uri AND a.head_version = v.version
         WHERE v.uri LIKE ? AND v.usc_tier IS NOT NULL AND a.deleted_at IS NULL ${tierClause}
         LIMIT 5000`,
      )
      .all(...(args as never[])) as Array<{
        uri: string;
        usc_temporal_t: string;
        usc_temporal_sigma: number;
        usc_provenance: string;
        usc_tier: string;
        name: string;
      }>;

    // SQLite path doesn't store embeddings; semantic_text → 0 factor when asked.
    const hits: UscHit[] = [];
    for (const r of rows) {
      let temporalFactor: number | null = null;
      let dt_s: number | null = null;
      if (q.temporal) {
        const t_q = new Date(q.temporal.t_q).getTime();
        const t_p = new Date(r.usc_temporal_t).getTime();
        dt_s = Math.abs(t_q - t_p) / 1000;
        const sigma2 = r.usc_temporal_sigma * r.usc_temporal_sigma + q.temporal.r_t * q.temporal.r_t;
        temporalFactor = Math.exp(-(dt_s * dt_s) / (2 * sigma2));
      }
      const semanticFactor = q.semantic_text ? 0 : null;  // no embeddings in SQLite v1
      const score = (temporalFactor ?? 1.0) * (q.semantic_text ? 0 : 1.0);
      if (score < threshold) continue;
      const okRes = await this.can(workspaceId, q.actorId, r.uri, "read");
      if (!okRes.allowed) continue;
      const provenance = JSON.parse(r.usc_provenance);
      hits.push({
        primitive: {
          workspace_id: workspaceId,
          uri: r.uri,
          name: r.name,
          tier: r.usc_tier as UscHit["primitive"]["tier"],
          temporal: { t: r.usc_temporal_t, σt: r.usc_temporal_sigma },
          spatial: null,
          provenance,
        },
        match_score: score,
        scoring: { spatial: null, temporal: temporalFactor, semantic: semanticFactor },
        distances: { spatial_m: null, temporal_s: dt_s },
      });
    }
    hits.sort((a, b) => b.match_score - a.match_score);
    void cosine; // future: pre-load model + use here if SQLite ever adds embeddings
    return hits.slice(0, limit);
  }

  // ─── Catalog ────────────────────────────────────────────────────────────
  async getWorkspaceCatalog(
    workspaceId: string,
    actorId: string,
    workspace: WorkspaceCatalogMeta,
  ): Promise<WorkspaceCatalog> {
    return buildWorkspaceCatalog(this.db, workspaceId, actorId, workspace);
  }

  async getDeptCatalog(workspaceId: string, actorId: string, dept: string): Promise<DeptCatalog> {
    return buildDeptCatalog(this.db, workspaceId, actorId, dept);
  }

  async getFolderCatalog(workspaceId: string, actorId: string, path: string): Promise<FolderCatalog | null> {
    return buildFolderCatalog(this.db, workspaceId, actorId, path);
  }

  async listArtifactCards(workspaceId: string, actorId: string): Promise<ArtifactCardData[]> {
    const prefix = `ctx://${workspaceId}/`;
    const rows = this.db
      .prepare(
        `SELECT a.uri, a.name, a.content_type, a.head_version, a.created_at,
                v.created_at AS updated_version_created_at,
                v.content_bytes AS byte_count,
                v.headline, v.first_paragraph, v.word_count, v.doc_kind
         FROM artifacts a
         JOIN versions v ON v.uri = a.uri AND v.version = a.head_version
         WHERE a.deleted_at IS NULL AND a.uri LIKE ?
         ORDER BY a.uri ASC`,
      )
      .all(prefix + "%") as ArtifactCardData[];
    const visible: ArtifactCardData[] = [];
    for (const row of rows) {
      const d = canSqlite({ db: this.db }, actorId, row.uri, "read");
      if (d.allowed) visible.push(row);
    }
    return visible;
  }

  // ─── Folder metadata ────────────────────────────────────────────────────
  async getFolderMetadata(workspaceId: string, folderPath: string): Promise<FolderMetadata | null> {
    const row = this.db
      .prepare(
        `SELECT org_id, folder_path, description, owner_actor, created_at, updated_at
         FROM folder_metadata WHERE org_id = ? AND folder_path = ?`,
      )
      .get(workspaceId, folderPath) as
      | { org_id: string; folder_path: string; description: string | null; owner_actor: string | null; created_at: string; updated_at: string }
      | undefined;
    if (!row) return null;
    return {
      workspace_id: row.org_id,
      folder_path: row.folder_path,
      description: row.description,
      owner_actor: row.owner_actor,
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
  }

  async listFolderMetadata(workspaceId: string): Promise<FolderMetadata[]> {
    const rows = this.db
      .prepare(
        `SELECT org_id, folder_path, description, owner_actor, created_at, updated_at
         FROM folder_metadata WHERE org_id = ? ORDER BY folder_path ASC`,
      )
      .all(workspaceId) as Array<{ org_id: string; folder_path: string; description: string | null; owner_actor: string | null; created_at: string; updated_at: string }>;
    return rows.map((row) => ({
      workspace_id: row.org_id, folder_path: row.folder_path,
      description: row.description, owner_actor: row.owner_actor,
      created_at: row.created_at, updated_at: row.updated_at,
    }));
  }

  async deleteFolderMetadata(workspaceId: string, folderPath: string): Promise<boolean> {
    const r = this.db
      .prepare(`DELETE FROM folder_metadata WHERE org_id = ? AND folder_path = ?`)
      .run(workspaceId, folderPath);
    return r.changes > 0;
  }

  async upsertFolderMetadata(
    workspaceId: string,
    folderPath: string,
    patch: FolderMetadataPatch,
  ): Promise<FolderMetadata> {
    const now = nowIso();
    this.db
      .prepare(
        `INSERT INTO folder_metadata (org_id, folder_path, description, owner_actor, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(org_id, folder_path) DO UPDATE SET
           description = COALESCE(excluded.description, folder_metadata.description),
           owner_actor = COALESCE(excluded.owner_actor, folder_metadata.owner_actor),
           updated_at = excluded.updated_at`,
      )
      .run(workspaceId, folderPath, patch.description ?? null, patch.owner_actor ?? null, now, now);
    return (await this.getFolderMetadata(workspaceId, folderPath))!;
  }

  // ─── Idempotency ────────────────────────────────────────────────────────
  async getIdempotencyRecord(_workspaceId: string, actorId: string, key: string): Promise<IdempotencyRecord | null> {
    const row = this.db
      .prepare(
        `SELECT actor_id, key, method, path, response_status, response_body, created_at
         FROM idempotency_keys WHERE actor_id = ? AND key = ?`,
      )
      .get(actorId, key) as Omit<IdempotencyRecord, "workspace_id"> | undefined;
    if (!row) return null;
    return { ...row, workspace_id: _workspaceId };
  }

  async saveIdempotencyRecord(_workspaceId: string, record: IdempotencyRecord): Promise<void> {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO idempotency_keys
          (actor_id, key, method, path, response_status, response_body, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(record.actor_id, record.key, record.method, record.path, record.response_status, record.response_body, record.created_at);
  }

  async purgeIdempotencyRecords(_workspaceId: string, olderThan: Date): Promise<number> {
    const r = this.db
      .prepare("DELETE FROM idempotency_keys WHERE created_at < ?")
      .run(olderThan.toISOString());
    return r.changes;
  }

  // ─── Agent invocations ──────────────────────────────────────────────────
  async recordInvocationStart(_workspaceId: string, actorId: string, startedAt: Date): Promise<number> {
    const r = this.db
      .prepare(`INSERT INTO agent_invocations (actor_id, started_at) VALUES (?, ?)`)
      .run(actorId, startedAt.toISOString());
    return Number(r.lastInsertRowid);
  }

  async recordInvocationEnd(_workspaceId: string, invocationId: number, end: InvocationEnd): Promise<void> {
    this.db
      .prepare(
        `UPDATE agent_invocations SET finished_at = ?, latency_ms = ?, ok = ?, error = ? WHERE id = ?`,
      )
      .run(end.finishedAt.toISOString(), end.latencyMs, end.ok ? 1 : 0, end.error ?? null, invocationId);
  }
}
