// Direct-write sync path. Called by the peer client when applying a remote
// change event locally. Bypasses HTTP + permission layer (the peer has already
// been authenticated as a trusted replicator) so that authorship, version
// numbers, and content hashes from the remote event are preserved verbatim.
//
// Loop-detection lives here too: we tag every locally-applied remote event
// with its origin_event_id in the provenance row, so bidirectional peer
// configurations can skip re-emission.

import type { Database } from "better-sqlite3";
import { BlobStore } from "./blobstore.js";
import type { EventBus } from "./events.js";
import type { ChangeEvent } from "./types.js";

export interface SyncContext {
  db: Database;
  blobs: BlobStore;
  bus: EventBus;
}

export interface RemoteFetcher {
  fetchContent(uri: string, version: number): Promise<{ content: string; name: string; content_type: string } | null>;
}

export async function applyRemoteEvent(
  ctx: SyncContext,
  evt: ChangeEvent,
  fetcher: RemoteFetcher,
): Promise<"applied" | "skipped" | "error"> {
  const { db, blobs, bus } = ctx;

  switch (evt.event_type) {
    case "artifact.created":
    case "artifact.updated": {
      const uri = evt.artifact_uri!;
      const version = evt.version!;
      // Skip if we already have this version
      const have = db
        .prepare("SELECT 1 FROM versions WHERE uri = ? AND version = ?")
        .get(uri, version);
      if (have) return "skipped";

      const fetched = await fetcher.fetchContent(uri, version);
      if (!fetched) return "error";
      const { hash, bytes } = blobs.write(fetched.content);

      const tx = db.transaction(() => {
        const art = db.prepare("SELECT uri, head_version FROM artifacts WHERE uri = ?").get(uri) as
          | { uri: string; head_version: number }
          | undefined;
        if (!art) {
          db.prepare(
            `INSERT INTO artifacts (uri, name, content_type, head_version, created_at)
             VALUES (?, ?, ?, ?, ?)`,
          ).run(uri, fetched.name, fetched.content_type, version, evt.created_at);
        } else if (version > art.head_version) {
          db.prepare("UPDATE artifacts SET head_version = ? WHERE uri = ?").run(version, uri);
        }
        db.prepare(
          `INSERT OR IGNORE INTO versions (uri, version, author_id, summary, content_hash, content_bytes, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ).run(uri, version, evt.author_id, evt.summary ?? "", hash, bytes, evt.created_at);
        db.prepare(
          `INSERT INTO provenance (actor_id, operation, artifact_uri, version, downstream_uri, created_at)
           VALUES (?, 'write', ?, ?, ?, ?)`,
        ).run(evt.author_id, uri, version, `origin:${evt.event_id}`, evt.created_at);
      });
      tx();

      bus.emit({ ...evt, event_id: `evt_replicated:${evt.event_id}` });
      return "applied";
    }

    case "artifact.deleted": {
      const uri = evt.artifact_uri!;
      db.prepare("UPDATE artifacts SET deleted_at = ? WHERE uri = ? AND deleted_at IS NULL")
        .run(evt.created_at, uri);
      db.prepare(
        `INSERT INTO provenance (actor_id, operation, artifact_uri, downstream_uri, created_at)
         VALUES (?, 'write', ?, ?, ?)`,
      ).run(evt.author_id, uri, `origin:${evt.event_id}`, evt.created_at);
      bus.emit({ ...evt, event_id: `evt_replicated:${evt.event_id}` });
      return "applied";
    }

    case "edge.created": {
      db.prepare(
        `INSERT OR IGNORE INTO edges (source_uri, edge_type, target_uri, author_id, summary, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(evt.source_uri!, evt.edge_type!, evt.target_uri!, evt.author_id, null, evt.created_at);
      db.prepare(
        `INSERT INTO provenance (actor_id, operation, artifact_uri, downstream_uri, created_at)
         VALUES (?, 'edge_write', ?, ?, ?)`,
      ).run(evt.author_id, evt.source_uri!, `origin:${evt.event_id}`, evt.created_at);
      bus.emit({ ...evt, event_id: `evt_replicated:${evt.event_id}` });
      return "applied";
    }

    case "edge.removed": {
      const info = db
        .prepare(`DELETE FROM edges WHERE source_uri = ? AND edge_type = ? AND target_uri = ?`)
        .run(evt.source_uri!, evt.edge_type!, evt.target_uri!);
      if (info.changes === 0) return "skipped";
      db.prepare(
        `INSERT INTO provenance (actor_id, operation, artifact_uri, downstream_uri, created_at)
         VALUES (?, 'edge_write', ?, ?, ?)`,
      ).run(evt.author_id, evt.source_uri!, `origin:${evt.event_id}`, evt.created_at);
      bus.emit({ ...evt, event_id: `evt_replicated:${evt.event_id}` });
      return "applied";
    }
  }
  return "skipped";
}
