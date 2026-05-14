import { Router } from "express";
import type { Database } from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { BlobStore } from "../blobstore.js";
import { can } from "../permissions.js";
import type { EventBus } from "../events.js";
import type { ChangeEvent } from "../types.js";
import { uriBelongsToOrg } from "../middleware/org.js";
import { extractText, isExtractable } from "../extract.js";
import { extractMetadata } from "../extract_metadata.js";

function rejectIfWrongOrg(req: any, res: any, ...uris: string[]): boolean {
  for (const uri of uris) {
    if (!uriBelongsToOrg(uri, req.org.id)) {
      res.status(400).json({
        error: "uri_org_mismatch",
        reason: `uri must start with ctx://${req.org.id}/ — got ${uri}`,
      });
      return true;
    }
  }
  return false;
}

export function artifactsRouter(opts: {
  db: Database;
  blobs: BlobStore;
  bus: EventBus;
}): Router {
  const { db, blobs, bus } = opts;
  const r = Router();

  r.post("/", async (req, res) => {
    const actorId = requireActor(req);
    const { uri, name, content_type, content, content_b64, summary } = req.body ?? {};
    if (!uri || !name || !content_type || (content == null && content_b64 == null)) {
      return res.status(400).json({ error: "bad_request", reason: "uri, name, content_type, and content (or content_b64) required" });
    }
    if (rejectIfWrongOrg(req, res, uri)) return;

    const decision = can({ db }, actorId, uri, "write");
    if (!decision.allowed) return res.status(403).json({ error: "forbidden", reason: decision.reason });

    const existing = db.prepare("SELECT uri FROM artifacts WHERE uri = ?").get(uri);
    if (existing) return res.status(409).json({ error: "conflict", reason: "artifact already exists" });

    const isBinaryUpload = content_b64 != null;
    const blobInput: Buffer | string = isBinaryUpload ? Buffer.from(String(content_b64), "base64") : content;
    const { hash, bytes } = blobs.write(blobInput);
    const nowIso = new Date().toISOString();

    // Extract text from binary formats (docx, pdf, …) so the chat agent
    // and the DetailPanel see real content, not raw bytes. Errors are
    // non-fatal — the artifact is still saved with text_extract = null.
    let textExtract: string | null = null;
    if (isBinaryUpload && isExtractable(content_type)) {
      const buf = blobInput as Buffer;
      textExtract = await extractText(content_type, buf);
    } else if (!isBinaryUpload) {
      // Plain text/markdown uploads — the content IS the text.
      textExtract = String(content);
    }

    // Per-artifact metadata. Auto-derived from the extracted text + filename.
    // Cheap (<5ms), populates the catalog card every agent uses.
    const meta = extractMetadata(textExtract, content_type, name);

    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO artifacts (uri, name, content_type, head_version, created_at)
         VALUES (?, ?, ?, 1, ?)`,
      ).run(uri, name, content_type, nowIso);
      db.prepare(
        `INSERT INTO versions
           (uri, version, author_id, summary, content_hash, content_bytes,
            created_at, text_extract,
            headline, first_paragraph, word_count, doc_kind)
         VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        uri,
        actorId,
        summary ?? "",
        hash,
        bytes,
        nowIso,
        textExtract,
        meta.headline,
        meta.first_paragraph,
        meta.word_count,
        meta.doc_kind,
      );
      db.prepare(
        `INSERT INTO provenance (actor_id, operation, artifact_uri, version, created_at)
         VALUES (?, 'write', ?, 1, ?)`,
      ).run(actorId, uri, nowIso);
    });
    tx();

    const createdEvt: ChangeEvent = {
      event_id: `evt_${randomUUID()}`,
      event_type: "artifact.created",
      artifact_uri: uri,
      version: 1,
      author_id: actorId,
      summary: summary ?? "",
      created_at: nowIso,
    };
    bus.emit(createdEvt);

    // Always emit metadata_extracted so the catalog cache invalidates and
    // any subscribed agent re-fetches the affected folder catalog.
    bus.emit({
      event_id: `evt_${randomUUID()}`,
      event_type: "artifact.metadata_extracted",
      artifact_uri: uri,
      version: 1,
      author_id: actorId,
      created_at: nowIso,
    });

    res.status(201).json({
      artifact: { uri, name, content_type, head_version: 1, created_at: nowIso, deleted_at: null },
      version: 1,
      extracted: textExtract != null,
      metadata: meta,
    });
  });

  r.get("/", async (req, res) => {
    const actorId = requireActor(req);
    const uri = String(req.query.uri ?? "");
    const versionQ = req.query.version ? Number(req.query.version) : null;
    if (!uri) return res.status(400).json({ error: "bad_request", reason: "uri required" });
    if (rejectIfWrongOrg(req, res, uri)) return;

    const decision = can({ db }, actorId, uri, "read");
    if (!decision.allowed) return res.status(403).json({ error: "forbidden", reason: decision.reason });

    const art = db.prepare("SELECT * FROM artifacts WHERE uri = ?").get(uri) as
      | { uri: string; name: string; content_type: string; head_version: number; created_at: string; deleted_at: string | null }
      | undefined;
    if (!art) return res.status(404).json({ error: "not_found" });

    const v = versionQ ?? art.head_version;
    const ver = db
      .prepare("SELECT * FROM versions WHERE uri = ? AND version = ?")
      .get(uri, v) as
      | {
          content_hash: string;
          version: number;
          author_id: string;
          summary: string;
          content_bytes: number;
          created_at: string;
          text_extract: string | null;
          headline: string | null;
          first_paragraph: string | null;
          word_count: number | null;
          doc_kind: string | null;
        }
      | undefined;
    if (!ver) return res.status(404).json({ error: "not_found", reason: "version" });

    // Prefer the extracted text when available. For pre-V3 artifacts whose
    // text_extract is null but whose content_type is supported, lazily run
    // extraction now and cache it for next time.
    let textExtract = ver.text_extract;
    if (textExtract == null && isExtractable(art.content_type)) {
      try {
        const buf = blobs.read(ver.content_hash);
        const extracted = await extractText(art.content_type, buf);
        if (extracted != null) {
          db.prepare(
            `UPDATE versions SET text_extract = ? WHERE uri = ? AND version = ?`,
          ).run(extracted, uri, v);
          textExtract = extracted;
        }
      } catch (e) {
        console.warn(`[artifacts] lazy extract failed for ${uri}:`, (e as Error).message ?? e);
      }
    }

    // V4 lazy backfill: if any catalog metadata column is null and we now have
    // text (either fresh-extracted above OR the blob is text-typed), populate.
    if (
      ver.headline == null &&
      ver.first_paragraph == null &&
      ver.doc_kind == null
    ) {
      let textForMeta: string | null = textExtract;
      if (textForMeta == null && art.content_type.startsWith("text/")) {
        try {
          textForMeta = blobs.read(ver.content_hash).toString("utf8");
        } catch {
          textForMeta = null;
        }
      }
      try {
        const meta = extractMetadata(textForMeta, art.content_type, art.name);
        db.prepare(
          `UPDATE versions
             SET headline = ?, first_paragraph = ?, word_count = ?, doc_kind = ?
             WHERE uri = ? AND version = ?`,
        ).run(meta.headline, meta.first_paragraph, meta.word_count, meta.doc_kind, uri, v);
        ver.headline = meta.headline;
        ver.first_paragraph = meta.first_paragraph;
        ver.word_count = meta.word_count;
        ver.doc_kind = meta.doc_kind;
        bus.emit({
          event_id: `evt_${randomUUID()}`,
          event_type: "artifact.metadata_extracted",
          artifact_uri: uri,
          version: v,
          author_id: actorId,
          created_at: new Date().toISOString(),
        });
      } catch (e) {
        console.warn(`[artifacts] lazy metadata extract failed for ${uri}:`, (e as Error).message ?? e);
      }
    }

    // For text-typed artifacts, the blob *is* readable — return it directly.
    // For binary artifacts with extracted text, return the extracted text and
    // flag it so the UI can show an "extracted from .docx" badge.
    let content: string;
    let extracted = false;
    if (textExtract != null) {
      content = textExtract;
      extracted = isExtractable(art.content_type);
    } else {
      content = blobs.read(ver.content_hash).toString("utf8");
    }

    db.prepare(
      `INSERT INTO provenance (actor_id, operation, artifact_uri, version, created_at)
       VALUES (?, 'read', ?, ?, ?)`,
    ).run(actorId, uri, v, new Date().toISOString());

    // Strip text_extract from the version object before returning — it's
    // redundant with `content` and could be megabytes for large PDFs.
    const { text_extract: _ignore, ...verPublic } = ver;
    void _ignore;
    res.json({ artifact: art, version: verPublic, content, extracted });
  });

  r.put("/", (req, res) => {
    const actorId = requireActor(req);
    const uri = String(req.query.uri ?? "");
    const { content, summary } = req.body ?? {};
    if (!uri) return res.status(400).json({ error: "bad_request", reason: "uri required" });
    if (content == null) return res.status(400).json({ error: "bad_request", reason: "content required" });
    if (rejectIfWrongOrg(req, res, uri)) return;

    const decision = can({ db }, actorId, uri, "write");
    if (!decision.allowed) return res.status(403).json({ error: "forbidden", reason: decision.reason });

    const art = db.prepare("SELECT * FROM artifacts WHERE uri = ?").get(uri) as
      | { uri: string; name: string; content_type: string; head_version: number; deleted_at: string | null }
      | undefined;
    if (!art) return res.status(404).json({ error: "not_found" });
    if (art.deleted_at) return res.status(409).json({ error: "conflict", reason: "artifact soft-deleted" });

    // Optimistic concurrency: If-Match: <head_version>. Lets two agents
    // editing the same artifact avoid last-writer-wins. Without If-Match,
    // behavior is unchanged (last writer still wins). The client SDK's
    // update() sets this automatically by reading the current head first;
    // callers opt out with force: true.
    const ifMatch = req.header("if-match");
    if (ifMatch !== undefined) {
      const expected = Number(ifMatch);
      if (!Number.isInteger(expected) || expected < 1) {
        return res.status(400).json({
          error: "bad_request",
          reason: "If-Match must be a positive integer (the head_version you read)",
        });
      }
      if (expected !== art.head_version) {
        return res.status(412).json({
          error: "precondition_failed",
          reason: `If-Match ${expected} did not match current head_version ${art.head_version} — refetch and retry`,
          context: { head_version: art.head_version },
        });
      }
    }

    const { hash, bytes } = blobs.write(content);
    const nowIso = new Date().toISOString();
    const prev = art.head_version;
    const next = prev + 1;

    // Re-extract metadata for the new version. PUT bodies are always text.
    const meta = extractMetadata(String(content), art.content_type ?? "text/plain", art.name ?? uri);

    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO versions
           (uri, version, author_id, summary, content_hash, content_bytes,
            created_at, text_extract,
            headline, first_paragraph, word_count, doc_kind)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        uri,
        next,
        actorId,
        summary ?? "",
        hash,
        bytes,
        nowIso,
        String(content),
        meta.headline,
        meta.first_paragraph,
        meta.word_count,
        meta.doc_kind,
      );
      db.prepare("UPDATE artifacts SET head_version = ? WHERE uri = ?").run(next, uri);
      db.prepare(
        `INSERT INTO provenance (actor_id, operation, artifact_uri, version, created_at)
         VALUES (?, 'write', ?, ?, ?)`,
      ).run(actorId, uri, next, nowIso);
    });
    tx();

    bus.emit({
      event_id: `evt_${randomUUID()}`,
      event_type: "artifact.updated",
      artifact_uri: uri,
      version: next,
      previous_version: prev,
      author_id: actorId,
      summary: summary ?? "",
      created_at: nowIso,
    });
    bus.emit({
      event_id: `evt_${randomUUID()}`,
      event_type: "artifact.metadata_extracted",
      artifact_uri: uri,
      version: next,
      author_id: actorId,
      created_at: nowIso,
    });

    res.json({ uri, version: next, previous_version: prev, metadata: meta });
  });

  r.delete("/", (req, res) => {
    const actorId = requireActor(req);
    const uri = String(req.query.uri ?? "");
    if (!uri) return res.status(400).json({ error: "bad_request", reason: "uri required" });
    if (rejectIfWrongOrg(req, res, uri)) return;

    const decision = can({ db }, actorId, uri, "write");
    if (!decision.allowed) return res.status(403).json({ error: "forbidden", reason: decision.reason });

    const art = db.prepare("SELECT uri, deleted_at FROM artifacts WHERE uri = ?").get(uri) as
      | { uri: string; deleted_at: string | null }
      | undefined;
    if (!art) return res.status(404).json({ error: "not_found" });
    if (art.deleted_at) return res.json({ uri, deleted_at: art.deleted_at });

    const nowIso = new Date().toISOString();
    db.prepare("UPDATE artifacts SET deleted_at = ? WHERE uri = ?").run(nowIso, uri);
    db.prepare(
      `INSERT INTO provenance (actor_id, operation, artifact_uri, created_at)
       VALUES (?, 'write', ?, ?)`,
    ).run(actorId, uri, nowIso);

    bus.emit({
      event_id: `evt_${randomUUID()}`,
      event_type: "artifact.deleted",
      artifact_uri: uri,
      author_id: actorId,
      created_at: nowIso,
    });

    res.json({ uri, deleted_at: nowIso });
  });

  r.get("/history", (req, res) => {
    const actorId = requireActor(req);
    const uri = String(req.query.uri ?? "");
    if (!uri) return res.status(400).json({ error: "bad_request", reason: "uri required" });
    if (rejectIfWrongOrg(req, res, uri)) return;
    const decision = can({ db }, actorId, uri, "read");
    if (!decision.allowed) return res.status(403).json({ error: "forbidden", reason: decision.reason });
    const rows = db
      .prepare(
        `SELECT version, author_id, summary, content_hash, content_bytes, created_at
         FROM versions WHERE uri = ? ORDER BY version DESC`,
      )
      .all(uri);
    res.json({ uri, versions: rows });
  });

  r.get("/list", (req, res) => {
    const actorId = requireActor(req);
    const orgId = req.org!.id;
    const domain = req.query.domain ? String(req.query.domain) : null;
    const limit = Math.min(Number(req.query.limit ?? 100), 1000);
    const prefix = domain ? `ctx://${orgId}/${domain}/` : `ctx://${orgId}/`;
    const rows = db
      .prepare(
        `SELECT uri, name, content_type, head_version, created_at, deleted_at
         FROM artifacts WHERE uri LIKE ? AND deleted_at IS NULL ORDER BY uri LIMIT ?`,
      )
      .all(prefix + "%", limit) as Array<{ uri: string }>;
    const visible = rows.filter((a) => can({ db }, actorId, a.uri, "read").allowed);
    res.json({ artifacts: visible });
  });

  // GET /artifacts/neighborhood?uri=&hops=&edge_types=&direction=
  // BFS from `uri` through typed edges. Returns nodes (full ArtifactCards) and
  // a flat edge list with distance_from_origin annotations. Bounded at 256
  // nodes to keep responses small. Used by agents asking "what's connected
  // to this artifact" — the cheapest way to walk the typed-edge graph
  // without grepping the catalog.
  r.get("/neighborhood", (req, res) => {
    const actorId = requireActor(req);
    const orgId = req.org!.id;
    const origin = String(req.query.uri ?? "");
    if (!origin) return res.status(400).json({ error: "bad_request", reason: "uri required" });
    if (rejectIfWrongOrg(req, res, origin)) return;
    if (!can({ db }, actorId, origin, "read").allowed) {
      return res.status(403).json({ error: "forbidden", reason: "no read on origin" });
    }

    const hops = Math.min(Math.max(1, Number(req.query.hops ?? 1)), 3);
    const direction = (String(req.query.direction ?? "both") as "outbound" | "inbound" | "both");
    const edgeTypeFilter = req.query.edge_types
      ? String(req.query.edge_types)
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : null;

    const MAX_NODES = 256;
    const nodes = new Map<string, { distance: number }>();
    nodes.set(origin, { distance: 0 });
    const collectedEdges: Array<{
      source_uri: string;
      target_uri: string;
      type: string;
      distance_from_origin: number;
    }> = [];
    let frontier = [origin];
    let truncated = false;

    for (let h = 0; h < hops && !truncated; h++) {
      const next: string[] = [];
      for (const u of frontier) {
        if (nodes.size >= MAX_NODES) {
          truncated = true;
          break;
        }
        const queries: Array<{ sql: string; param: string; pickOther: (row: { source_uri: string; target_uri: string }) => string }> = [];
        if (direction === "outbound" || direction === "both") {
          queries.push({
            sql: `SELECT source_uri, target_uri, edge_type FROM edges WHERE source_uri = ?`,
            param: u,
            pickOther: (row) => row.target_uri,
          });
        }
        if (direction === "inbound" || direction === "both") {
          queries.push({
            sql: `SELECT source_uri, target_uri, edge_type FROM edges WHERE target_uri = ?`,
            param: u,
            pickOther: (row) => row.source_uri,
          });
        }
        for (const q of queries) {
          const rows = db.prepare(q.sql).all(q.param) as Array<{
            source_uri: string;
            target_uri: string;
            edge_type: string;
          }>;
          for (const e of rows) {
            if (edgeTypeFilter && !edgeTypeFilter.includes(e.edge_type)) continue;
            // Permissions: actor needs read on both endpoints
            if (!can({ db }, actorId, e.source_uri, "read").allowed) continue;
            if (!can({ db }, actorId, e.target_uri, "read").allowed) continue;
            const other = q.pickOther(e);
            collectedEdges.push({
              source_uri: e.source_uri,
              target_uri: e.target_uri,
              type: e.edge_type,
              distance_from_origin: h + 1,
            });
            if (!nodes.has(other)) {
              nodes.set(other, { distance: h + 1 });
              next.push(other);
              if (nodes.size >= MAX_NODES) {
                truncated = true;
                break;
              }
            }
          }
          if (truncated) break;
        }
      }
      frontier = next;
    }

    // Resolve every node URI to its ArtifactCard (uri + name + metadata + edges).
    const cardRows = db
      .prepare(
        `SELECT
           a.uri, a.name, a.content_type, a.head_version, a.created_at,
           v.created_at AS updated_at,
           v.content_bytes AS byte_count,
           v.headline, v.first_paragraph, v.word_count, v.doc_kind
         FROM artifacts a
         JOIN versions v ON v.uri = a.uri AND v.version = a.head_version
         WHERE a.deleted_at IS NULL AND a.uri IN (${Array.from(nodes.keys()).map(() => "?").join(",")})`,
      )
      .all(...Array.from(nodes.keys())) as Array<{
      uri: string;
      name: string;
      content_type: string;
      head_version: number;
      created_at: string;
      updated_at: string;
      byte_count: number;
      headline: string | null;
      first_paragraph: string | null;
      word_count: number | null;
      doc_kind: string | null;
    }>;

    // Build per-uri edge index from collectedEdges (same shape as ArtifactCard.edges)
    const edgeIndex = new Map<
      string,
      { outbound: Array<{ type: string; target_uri: string }>; inbound: Array<{ type: string; source_uri: string }> }
    >();
    function get(uri: string) {
      let entry = edgeIndex.get(uri);
      if (!entry) {
        entry = { outbound: [], inbound: [] };
        edgeIndex.set(uri, entry);
      }
      return entry;
    }
    for (const e of collectedEdges) {
      get(e.source_uri).outbound.push({ type: e.type, target_uri: e.target_uri });
      get(e.target_uri).inbound.push({ type: e.type, source_uri: e.source_uri });
    }

    res.json({
      origin_uri: origin,
      hops,
      nodes: cardRows.map((r) => ({
        uri: r.uri,
        name: r.name,
        headline: r.headline,
        first_paragraph: r.first_paragraph,
        doc_kind: r.doc_kind ?? "document",
        word_count: r.word_count,
        content_type: r.content_type,
        head_version: r.head_version,
        byte_count: r.byte_count,
        created_at: r.created_at,
        updated_at: r.updated_at,
        edges: edgeIndex.get(r.uri) ?? { outbound: [], inbound: [] },
        distance_from_origin: nodes.get(r.uri)?.distance ?? 0,
      })),
      edges: collectedEdges,
      truncated,
    });
  });

  // GET /artifacts/blob?uri=&version= — return the raw bytes with the
  // artifact's Content-Type. Used by the viewer to show images and PDFs
  // directly. Auth + permission checks mirror GET /artifacts.
  r.get("/blob", (req, res) => {
    const actorId = requireActor(req);
    const uri = String(req.query.uri ?? "");
    const versionQ = req.query.version ? Number(req.query.version) : null;
    if (!uri) return res.status(400).json({ error: "bad_request", reason: "uri required" });
    if (rejectIfWrongOrg(req, res, uri)) return;

    const decision = can({ db }, actorId, uri, "read");
    if (!decision.allowed)
      return res.status(403).json({ error: "forbidden", reason: decision.reason });

    const art = db.prepare("SELECT * FROM artifacts WHERE uri = ?").get(uri) as
      | {
          uri: string;
          name: string;
          content_type: string;
          head_version: number;
          created_at: string;
          deleted_at: string | null;
        }
      | undefined;
    if (!art) return res.status(404).json({ error: "not_found" });

    const v = versionQ ?? art.head_version;
    const ver = db
      .prepare("SELECT content_hash, content_bytes FROM versions WHERE uri = ? AND version = ?")
      .get(uri, v) as { content_hash: string; content_bytes: number } | undefined;
    if (!ver) return res.status(404).json({ error: "not_found", reason: "version" });

    const buf = blobs.read(ver.content_hash);

    db.prepare(
      `INSERT INTO provenance (actor_id, operation, artifact_uri, version, created_at)
       VALUES (?, 'read', ?, ?, ?)`,
    ).run(actorId, uri, v, new Date().toISOString());

    res.setHeader("Content-Type", art.content_type);
    res.setHeader("Content-Length", String(ver.content_bytes));
    res.setHeader(
      "Content-Disposition",
      `inline; filename="${art.name.replace(/"/g, "")}"`,
    );
    res.send(buf);
  });

  // POST /artifacts/move — atomically rewrite a URI everywhere it's referenced
  // (artifacts, versions, edges) and append `move_out` + `move_in` provenance
  // rows so the audit trail covers the move from both URIs. The blob is content-
  // addressed and unaffected. Existing provenance rows on the OLD uri stay as-is
  // (provenance is append-only) — the move_out row delineates the boundary.
  r.post("/move", (req, res) => {
    const actorId = requireActor(req);
    const { from_uri, to_uri } = req.body ?? {};
    if (!from_uri || !to_uri) {
      return res.status(400).json({
        error: "bad_request",
        reason: "from_uri and to_uri required",
      });
    }
    if (from_uri === to_uri) {
      return res.status(400).json({ error: "bad_request", reason: "from_uri == to_uri" });
    }
    if (rejectIfWrongOrg(req, res, from_uri, to_uri)) return;

    // Permission: actor must be able to write both old and new URIs.
    const dFrom = can({ db }, actorId, from_uri, "write");
    if (!dFrom.allowed)
      return res.status(403).json({ error: "forbidden", reason: `from: ${dFrom.reason}` });
    const dTo = can({ db }, actorId, to_uri, "write");
    if (!dTo.allowed)
      return res.status(403).json({ error: "forbidden", reason: `to: ${dTo.reason}` });

    const src = db.prepare("SELECT uri, deleted_at, head_version FROM artifacts WHERE uri = ?").get(from_uri) as
      | { uri: string; deleted_at: string | null; head_version: number }
      | undefined;
    if (!src) return res.status(404).json({ error: "not_found", reason: "from_uri" });
    if (src.deleted_at)
      return res.status(409).json({ error: "conflict", reason: "from_uri is soft-deleted" });

    const collision = db.prepare("SELECT uri FROM artifacts WHERE uri = ?").get(to_uri);
    if (collision)
      return res.status(409).json({ error: "conflict", reason: "to_uri already exists" });

    const nowIso = new Date().toISOString();
    const tx = db.transaction(() => {
      // Rewrite the URI in every table that references it.
      db.prepare("UPDATE artifacts SET uri = ? WHERE uri = ?").run(to_uri, from_uri);
      db.prepare("UPDATE versions SET uri = ? WHERE uri = ?").run(to_uri, from_uri);
      db.prepare("UPDATE edges SET source_uri = ? WHERE source_uri = ?").run(to_uri, from_uri);
      db.prepare("UPDATE edges SET target_uri = ? WHERE target_uri = ?").run(to_uri, from_uri);

      // Two provenance rows so both URIs remain queryable in the audit trail.
      // The version field on each is the artifact's head at the time of move.
      const provInsert = db.prepare(
        `INSERT INTO provenance (actor_id, operation, artifact_uri, version, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      );
      provInsert.run(actorId, "move_out", from_uri, src.head_version, nowIso);
      provInsert.run(actorId, "move_in", to_uri, src.head_version, nowIso);
    });
    tx();

    const evt: ChangeEvent = {
      event_id: `evt_${randomUUID()}`,
      event_type: "artifact.moved",
      artifact_uri: to_uri,
      from_uri,
      to_uri,
      author_id: actorId,
      created_at: nowIso,
    };
    bus.emit(evt);

    res.json({ from_uri, to_uri, version: src.head_version, moved_at: nowIso });
  });

  r.get("/diff", (_req, res) => res.status(501).json({ error: "not_implemented" }));

  return r;
}

function requireActor(req: any): string {
  return req.auth!.uid;
}
