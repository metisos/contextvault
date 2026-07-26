// Semantic layer for the SQLite path (schema V8).
//
// Three concerns, one file:
//   1. BLOB codec — 768-dim L2-normalized vectors stored as little-endian
//      Float32 bytes in versions.embedding.
//   2. The doc-text recipe — MUST stay in lockstep with the Mongo backfill
//      ("embed name + headline + first_paragraph"), or the two backends
//      rank differently for the same corpus.
//   3. EmbedQueue — async post-commit embedding. Writes never wait on the
//      model; a failed embed leaves embedding NULL and the doc just sits out
//      the vector lane. Also drives the on-boot backfill for pre-V8 vaults.

import type { Database } from "better-sqlite3";
import type { EmbedProvider } from "../../embed/types.js";

export function vecToBlob(v: number[]): Buffer {
  const f = new Float32Array(v);
  return Buffer.from(f.buffer, f.byteOffset, f.byteLength);
}

export function blobToVec(b: Buffer): number[] {
  // Copy — Buffer views into SQLite's arena must not outlive the statement.
  const f = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  return Array.from(f);
}

/** Same recipe as the Mongo backfill: name + headline + first_paragraph. */
export function semanticTextFor(
  name: string | null,
  headline: string | null,
  first_paragraph: string | null,
): string {
  return [name, headline, first_paragraph].filter(Boolean).join("\n");
}

interface PendingDoc {
  uri: string;
  version: number;
}

interface EmbedRow {
  uri: string;
  version: number;
  name: string | null;
  headline: string | null;
  first_paragraph: string | null;
  semantic_text: string | null;
}

/** Consecutive-failure ceiling — past this the queue disables itself so a
 *  broken model install degrades to keyword search instead of log-spamming. */
const MAX_CONSECUTIVE_FAILURES = 3;

export class EmbedQueue {
  private readonly db: Database;
  private readonly embedder: EmbedProvider;
  private readonly pending: PendingDoc[] = [];
  private running = false;
  private stopped = false;
  private disabled = false;
  private consecutiveFailures = 0;

  constructor(db: Database, embedder: EmbedProvider) {
    this.db = db;
    this.embedder = embedder;
  }

  /** Queue a freshly-committed version for embedding. Fire-and-forget. */
  enqueue(uri: string, version: number): void {
    if (this.disabled || this.stopped) return;
    this.pending.push({ uri, version });
    void this.drain();
  }

  /** Graceful shutdown — in-flight batch finishes, queue drops the rest. */
  stop(): void {
    this.stopped = true;
  }

  /**
   * Backfill every version missing an embedding (or whose semantic_text went
   * stale). Used on boot for vaults migrated from pre-V8 schemas. Throttled:
   * batches of `batchSize` with a pause between, so a large vault embeds
   * itself in the background without starving the request path.
   */
  async backfillMissing(opts?: { batchSize?: number; pauseMs?: number; log?: boolean }): Promise<number> {
    const batchSize = opts?.batchSize ?? 16;
    const pauseMs = opts?.pauseMs ?? 250;
    let done = 0;
    for (;;) {
      if (this.stopped || this.disabled) return done;
      const rows = this.db
        .prepare(
          `SELECT v.uri, v.version, a.name, v.headline, v.first_paragraph, v.semantic_text
             FROM versions v
             JOIN artifacts a ON a.uri = v.uri AND a.head_version = v.version
            WHERE a.deleted_at IS NULL AND v.embedding IS NULL
            LIMIT ?`,
        )
        .all(batchSize) as EmbedRow[];
      if (rows.length === 0) return done;
      const embedded = await this.embedBatch(rows);
      if (embedded === 0) {
        // Every row in the batch was empty-text or the embedder failed —
        // either way, looping again would spin on the same rows.
        return done;
      }
      done += embedded;
      if (opts?.log) console.log(`[embed] backfill: ${done} embedded so far`);
      await new Promise((r) => setTimeout(r, pauseMs));
    }
  }

  private async drain(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      while (this.pending.length > 0 && !this.stopped && !this.disabled) {
        const batch = this.pending.splice(0, 16);
        const rows: EmbedRow[] = [];
        for (const p of batch) {
          const row = this.db
            .prepare(
              `SELECT v.uri, v.version, a.name, v.headline, v.first_paragraph, v.semantic_text
                 FROM versions v JOIN artifacts a ON a.uri = v.uri
                WHERE v.uri = ? AND v.version = ?`,
            )
            .get(p.uri, p.version) as EmbedRow | undefined;
          if (row) rows.push(row);
        }
        await this.embedBatch(rows);
      }
    } finally {
      this.running = false;
    }
  }

  /** Embed a batch and persist. Returns how many rows were actually written. */
  private async embedBatch(rows: EmbedRow[]): Promise<number> {
    const work = rows
      .map((r) => ({ ...r, text: semanticTextFor(r.name, r.headline, r.first_paragraph) }))
      .filter((r) => r.text.trim().length > 0 && r.text !== r.semantic_text);
    // Rows with no embeddable text: stamp semantic_text="" so the backfill
    // NULL-scan doesn't revisit them forever. embedding stays NULL — they
    // just don't participate in the vector lane.
    for (const r of rows) {
      const text = semanticTextFor(r.name, r.headline, r.first_paragraph);
      if (!text.trim()) {
        this.db
          .prepare(`UPDATE versions SET semantic_text = '' WHERE uri = ? AND version = ? AND embedding IS NULL`)
          .run(r.uri, r.version);
      }
    }
    if (work.length === 0) return 0;
    try {
      const vectors = await this.embedder.embed(work.map((w) => w.text), "document");
      const stmt = this.db.prepare(
        `UPDATE versions SET embedding = ?, semantic_text = ? WHERE uri = ? AND version = ?`,
      );
      for (let i = 0; i < work.length; i++) {
        stmt.run(vecToBlob(vectors[i]), work[i].text, work[i].uri, work[i].version);
      }
      this.consecutiveFailures = 0;
      return work.length;
    } catch (e) {
      this.consecutiveFailures++;
      console.warn(
        `[embed] batch failed (${this.consecutiveFailures}/${MAX_CONSECUTIVE_FAILURES}): ${(e as Error).message}`,
      );
      if (this.consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
        this.disabled = true;
        console.warn(
          `[embed] disabling embedding for this run — search degrades to keyword. ` +
            `Check the ${this.embedder.model_id} install (EMBED_BACKEND=noop silences this).`,
        );
      }
      return 0;
    }
  }
}
