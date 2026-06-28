import { Router, type Request, type Response } from "express";
import type { Database } from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { BlobStore } from "../blobstore.js";
import type { EventBus } from "../events.js";
import { extractText, isExtractable } from "../extract.js";
import { extractMetadata } from "../extract_metadata.js";
import { uriBelongsToOrg } from "../middleware/org.js";
import {
  badRequest,
  conflict,
  errorResponse,
  forbidden,
  notFound,
  notImplemented,
  preconditionFailed,
} from "../lib/errors.js";

function rejectIfWrongOrg(req: Request, res: Response, ...uris: string[]): boolean {
  const orgId = req.org!.id;
  for (const uri of uris) {
    if (!uriBelongsToOrg(uri, orgId)) {
      errorResponse(res, {
        code: "uri_org_mismatch",
        message: `uri must start with ctx://${orgId}/ — got ${uri}`,
        status: 400,
        context: { org_id: orgId, uri },
      });
      return true;
    }
  }
  return false;
}

function requireActor(req: Request): string {
  return req.auth!.uid;
}

// db, blobs, bus retained in opts only because the router factory signature
// hasn't been bumped; the route handlers use req.storage + opts.bus exclusively.
export function artifactsRouter(opts: {
  db: Database;
  blobs: BlobStore;
  bus: EventBus;
}): Router {
  const { bus } = opts;
  const r = Router();

  r.post("/", async (req, res) => {
    const actorId = requireActor(req);
    const orgId = req.org!.id;
    const { uri, name, content_type, content, content_b64, summary } = req.body ?? {};
    if (!uri || !name || !content_type || (content == null && content_b64 == null)) {
      return badRequest(res, "uri, name, content_type, and content (or content_b64) required");
    }
    if (rejectIfWrongOrg(req, res, uri)) return;

    const decision = await req.storage.can(orgId, actorId, uri, "create");
    if (!decision.allowed) return forbidden(res, decision.reason);

    if (await req.storage.artifactExists(orgId, uri)) {
      return conflict(res, "artifact already exists", { uri });
    }

    const isBinaryUpload = content_b64 != null;
    const blobInput: Buffer = isBinaryUpload
      ? Buffer.from(String(content_b64), "base64")
      : Buffer.from(String(content), "utf8");

    // For binary formats, pre-extract text upstream so the provider gets it.
    let textExtract: string | null = null;
    if (isBinaryUpload && isExtractable(content_type)) {
      textExtract = await extractText(content_type, blobInput);
    }

    const meta = extractMetadata(textExtract ?? blobInput.toString("utf8"), content_type, name);

    const result = await req.storage.commitWrite(orgId, {
      uri,
      content: blobInput,
      contentType: content_type,
      authorId: actorId,
      create: { name },
      metadata: {
        text_extract: textExtract,
        headline: meta.headline,
        first_paragraph: meta.first_paragraph,
        word_count: meta.word_count,
        doc_kind: meta.doc_kind,
      },
    });
    void summary; // currently unused on the wire — flushqueue summarises elsewhere

    bus.emit({
      event_id: `evt_${randomUUID()}`,
      event_type: "artifact.metadata_extracted",
      artifact_uri: uri,
      version: result.version,
      author_id: actorId,
      created_at: new Date().toISOString(),
    });

    const art = await req.storage.getArtifact(orgId, uri);
    res.status(201).json({
      artifact: art,
      version: result.version,
      extracted: textExtract != null,
      metadata: meta,
    });
  });

  r.get("/", async (req, res) => {
    const actorId = requireActor(req);
    const orgId = req.org!.id;
    const uri = String(req.query.uri ?? "");
    const versionQ = req.query.version ? Number(req.query.version) : null;
    if (!uri) return badRequest(res, "uri required");
    if (rejectIfWrongOrg(req, res, uri)) return;

    const decision = await req.storage.can(orgId, actorId, uri, "read");
    if (!decision.allowed) return forbidden(res, decision.reason);

    const art = await req.storage.getArtifact(orgId, uri);
    if (!art) return notFound(res);

    const v = versionQ ?? art.head_version;
    const ver = await req.storage.getVersion(orgId, uri, v);
    if (!ver) return notFound(res, "version", { uri, version: v });

    // Lazy backfill of text_extract for binary-typed artifacts that pre-date V3
    // (or were ingested without extraction). Mutates the version + caches it.
    let textExtract = ver.text_extract;
    if (textExtract == null && isExtractable(art.content_type)) {
      try {
        const buf = await req.storage.readBlob(orgId, ver.content_hash);
        if (buf) {
          const extracted = await extractText(art.content_type, buf);
          if (extracted != null) {
            await req.storage.updateVersionMetadata(orgId, uri, v, { text_extract: extracted });
            textExtract = extracted;
          }
        }
      } catch (e) {
        console.warn(`[artifacts] lazy extract failed for ${uri}:`, (e as Error).message);
      }
    }

    // Lazy V4 metadata backfill — when headline / first_paragraph / doc_kind are null.
    let { headline, first_paragraph, word_count, doc_kind } = ver;
    if (headline == null && first_paragraph == null && doc_kind == null) {
      let textForMeta: string | null = textExtract;
      if (textForMeta == null && art.content_type.startsWith("text/")) {
        const buf = await req.storage.readBlob(orgId, ver.content_hash);
        if (buf) textForMeta = buf.toString("utf8");
      }
      try {
        const meta = extractMetadata(textForMeta, art.content_type, art.name);
        await req.storage.updateVersionMetadata(orgId, uri, v, {
          headline: meta.headline,
          first_paragraph: meta.first_paragraph,
          word_count: meta.word_count,
          doc_kind: meta.doc_kind,
        });
        headline = meta.headline;
        first_paragraph = meta.first_paragraph;
        word_count = meta.word_count;
        doc_kind = meta.doc_kind;
        bus.emit({
          event_id: `evt_${randomUUID()}`,
          event_type: "artifact.metadata_extracted",
          artifact_uri: uri,
          version: v,
          author_id: actorId,
          created_at: new Date().toISOString(),
        });
      } catch (e) {
        console.warn(`[artifacts] lazy metadata extract failed for ${uri}:`, (e as Error).message);
      }
    }

    // Surface content: prefer extracted text, fall back to raw blob.
    let content: string;
    let extracted = false;
    if (textExtract != null) {
      content = textExtract;
      extracted = isExtractable(art.content_type);
    } else {
      const buf = await req.storage.readBlob(orgId, ver.content_hash);
      content = buf ? buf.toString("utf8") : "";
    }

    await req.storage.recordProvenance(orgId, {
      actor_id: actorId, operation: "read", artifact_uri: uri, version: v, downstream_uri: null,
    });

    // Strip text_extract from the version object (redundant with `content`).
    const { text_extract: _ig, embedding: _eg, semantic_text: _ss, workspace_id: _ws, ...verPublic } = ver;
    void _ig; void _eg; void _ss; void _ws;
    res.json({
      artifact: art,
      version: { ...verPublic, headline, first_paragraph, word_count, doc_kind },
      content,
      extracted,
    });
  });

  r.put("/", async (req, res) => {
    const actorId = requireActor(req);
    const orgId = req.org!.id;
    const uri = String(req.query.uri ?? "");
    const { content, summary } = req.body ?? {};
    if (!uri) return badRequest(res, "uri required");
    if (content == null) return badRequest(res, "content required");
    if (rejectIfWrongOrg(req, res, uri)) return;

    // Update policy. "update_any" lets you revise any artifact; "update_own"
    // only artifacts you created. Humans hold a broad "write" grant (⊇ both);
    // external agents default to create + update_own, so they may revise only
    // their own work — never a human's (or another agent's) document.
    const canAny = (await req.storage.can(orgId, actorId, uri, "update_any")).allowed;
    const canOwn = canAny || (await req.storage.can(orgId, actorId, uri, "update_own")).allowed;
    if (!canAny && !canOwn) return forbidden(res, "no write grant for this artifact");

    const art = await req.storage.getArtifact(orgId, uri);
    if (!art) return notFound(res);
    if (art.deleted_at) return conflict(res, "artifact soft-deleted", { uri });

    if (!canAny) {
      // update_own only: the caller must be the artifact's creator (v1 author).
      const creator = await req.storage.getArtifactCreator(orgId, uri);
      if (creator !== actorId) {
        return forbidden(
          res,
          "you may only revise documents you created — agents cannot edit others' documents",
        );
      }
    }

    // Optimistic concurrency: If-Match: <head_version>.
    const ifMatch = req.header("if-match");
    if (ifMatch !== undefined) {
      const expected = Number(ifMatch);
      if (!Number.isInteger(expected) || expected < 1) {
        return badRequest(res, "If-Match must be a positive integer (the head_version you read)");
      }
      if (expected !== art.head_version) {
        return preconditionFailed(
          res,
          `If-Match ${expected} did not match current head_version ${art.head_version} — refetch and retry`,
          { head_version: art.head_version },
        );
      }
    }

    const buf = Buffer.from(String(content), "utf8");
    const meta = extractMetadata(String(content), art.content_type ?? "text/plain", art.name ?? uri);
    const prev = art.head_version;
    const result = await req.storage.commitWrite(orgId, {
      uri,
      content: buf,
      contentType: art.content_type ?? "text/plain",
      authorId: actorId,
      metadata: {
        text_extract: String(content),
        headline: meta.headline,
        first_paragraph: meta.first_paragraph,
        word_count: meta.word_count,
        doc_kind: meta.doc_kind,
      },
    });
    void summary;

    bus.emit({
      event_id: `evt_${randomUUID()}`,
      event_type: "artifact.metadata_extracted",
      artifact_uri: uri,
      version: result.version,
      author_id: actorId,
      created_at: new Date().toISOString(),
    });

    res.json({ uri, version: result.version, previous_version: prev, metadata: meta });
  });

  r.delete("/", async (req, res) => {
    const actorId = requireActor(req);
    const orgId = req.org!.id;
    const uri = String(req.query.uri ?? "");
    if (!uri) return badRequest(res, "uri required");
    if (rejectIfWrongOrg(req, res, uri)) return;

    const decision = await req.storage.can(orgId, actorId, uri, "delete");
    if (!decision.allowed) return forbidden(res, decision.reason);

    const art = await req.storage.getArtifact(orgId, uri);
    if (!art) return notFound(res);
    if (art.deleted_at) return res.json({ uri, deleted_at: art.deleted_at });

    await req.storage.softDelete(orgId, uri, actorId);
    res.json({ uri, deleted_at: new Date().toISOString() });
  });

  r.get("/history", async (req, res) => {
    const actorId = requireActor(req);
    const orgId = req.org!.id;
    const uri = String(req.query.uri ?? "");
    if (!uri) return badRequest(res, "uri required");
    if (rejectIfWrongOrg(req, res, uri)) return;
    const decision = await req.storage.can(orgId, actorId, uri, "read");
    if (!decision.allowed) return forbidden(res, decision.reason);
    const versions = await req.storage.listVersions(orgId, uri);
    res.json({
      uri,
      versions: versions.map((v) => ({
        version: v.version,
        author_id: v.author_id,
        summary: v.summary,
        content_hash: v.content_hash,
        content_bytes: v.content_bytes,
        created_at: v.created_at,
      })),
    });
  });

  r.get("/list", async (req, res) => {
    const actorId = requireActor(req);
    const orgId = req.org!.id;
    const domain = req.query.domain ? String(req.query.domain) : null;
    const limit = Math.min(Number(req.query.limit ?? 100), 1000);
    const prefix = domain ? `ctx://${orgId}/${domain}/` : `ctx://${orgId}/`;
    const arts = await req.storage.listArtifacts(orgId, { prefix, limit, includeDeleted: false });
    const visible: typeof arts = [];
    for (const a of arts) {
      const d = await req.storage.can(orgId, actorId, a.uri, "read");
      if (d.allowed) visible.push(a);
    }
    res.json({ artifacts: visible });
  });

  // GET /artifacts/neighborhood — BFS through typed edges, returns ArtifactCards
  r.get("/neighborhood", async (req, res) => {
    const actorId = requireActor(req);
    const orgId = req.org!.id;
    const origin = String(req.query.uri ?? "");
    if (!origin) return badRequest(res, "uri required");
    if (rejectIfWrongOrg(req, res, origin)) return;
    const start = await req.storage.can(orgId, actorId, origin, "read");
    if (!start.allowed) return forbidden(res, "no read on origin");

    const hops = Math.min(Math.max(1, Number(req.query.hops ?? 1)), 3);
    const direction = String(req.query.direction ?? "both") as "outbound" | "inbound" | "both";
    const edgeTypeFilter = req.query.edge_types
      ? String(req.query.edge_types).split(",").map((s) => s.trim()).filter(Boolean)
      : null;

    const MAX_NODES = 256;
    const nodes = new Map<string, { distance: number }>();
    nodes.set(origin, { distance: 0 });
    const collectedEdges: Array<{ source_uri: string; target_uri: string; type: string; distance_from_origin: number }> = [];
    let frontier = [origin];
    let truncated = false;

    for (let h = 0; h < hops && !truncated; h++) {
      const next: string[] = [];
      for (const u of frontier) {
        if (nodes.size >= MAX_NODES) { truncated = true; break; }
        const collect: Array<{ source_uri: string; target_uri: string; edge_type: string; pickOther: (e: { source_uri: string; target_uri: string }) => string }> = [];
        if (direction === "outbound" || direction === "both") {
          for (const e of await req.storage.getOutgoingEdges(orgId, u)) {
            collect.push({ ...e, pickOther: (x) => x.target_uri });
          }
        }
        if (direction === "inbound" || direction === "both") {
          for (const e of await req.storage.getIncomingEdges(orgId, u)) {
            collect.push({ ...e, pickOther: (x) => x.source_uri });
          }
        }
        for (const e of collect) {
          if (edgeTypeFilter && !edgeTypeFilter.includes(e.edge_type)) continue;
          const okS = await req.storage.can(orgId, actorId, e.source_uri, "read");
          if (!okS.allowed) continue;
          const okT = await req.storage.can(orgId, actorId, e.target_uri, "read");
          if (!okT.allowed) continue;
          const other = e.pickOther(e);
          collectedEdges.push({
            source_uri: e.source_uri, target_uri: e.target_uri,
            type: e.edge_type, distance_from_origin: h + 1,
          });
          if (!nodes.has(other)) {
            nodes.set(other, { distance: h + 1 });
            next.push(other);
            if (nodes.size >= MAX_NODES) { truncated = true; break; }
          }
        }
        if (truncated) break;
      }
      frontier = next;
    }

    // Hydrate cards (artifact + head version metadata)
    const cards: Array<{
      uri: string; name: string; headline: string | null; first_paragraph: string | null;
      doc_kind: string; word_count: number | null; content_type: string; head_version: number;
      byte_count: number; created_at: string; updated_at: string;
      edges: { outbound: Array<{ type: string; target_uri: string }>; inbound: Array<{ type: string; source_uri: string }> };
      distance_from_origin: number;
    }> = [];
    for (const uri of nodes.keys()) {
      const a = await req.storage.getArtifact(orgId, uri);
      if (!a || a.deleted_at) continue;
      const v = await req.storage.getVersion(orgId, uri, a.head_version);
      cards.push({
        uri: a.uri, name: a.name,
        headline: v?.headline ?? null, first_paragraph: v?.first_paragraph ?? null,
        doc_kind: v?.doc_kind ?? "document", word_count: v?.word_count ?? null,
        content_type: a.content_type, head_version: a.head_version,
        byte_count: v?.content_bytes ?? 0,
        created_at: a.created_at, updated_at: v?.created_at ?? a.created_at,
        edges: { outbound: [], inbound: [] },
        distance_from_origin: nodes.get(uri)?.distance ?? 0,
      });
    }
    // Wire edges into cards
    const cardByUri = new Map(cards.map((c) => [c.uri, c]));
    for (const e of collectedEdges) {
      cardByUri.get(e.source_uri)?.edges.outbound.push({ type: e.type, target_uri: e.target_uri });
      cardByUri.get(e.target_uri)?.edges.inbound.push({ type: e.type, source_uri: e.source_uri });
    }

    res.json({ origin_uri: origin, hops, nodes: cards, edges: collectedEdges, truncated });
  });

  // GET /artifacts/blob — raw bytes
  r.get("/blob", async (req, res) => {
    const actorId = requireActor(req);
    const orgId = req.org!.id;
    const uri = String(req.query.uri ?? "");
    const versionQ = req.query.version ? Number(req.query.version) : null;
    if (!uri) return badRequest(res, "uri required");
    if (rejectIfWrongOrg(req, res, uri)) return;

    const decision = await req.storage.can(orgId, actorId, uri, "read");
    if (!decision.allowed) return forbidden(res, decision.reason);

    const art = await req.storage.getArtifact(orgId, uri);
    if (!art) return notFound(res);

    const v = versionQ ?? art.head_version;
    const ver = await req.storage.getVersion(orgId, uri, v);
    if (!ver) return notFound(res, "version");

    const buf = await req.storage.readBlob(orgId, ver.content_hash);
    if (!buf) return notFound(res, "blob");

    await req.storage.recordProvenance(orgId, {
      actor_id: actorId, operation: "read", artifact_uri: uri, version: v, downstream_uri: null,
    });
    res.setHeader("Content-Type", art.content_type);
    res.setHeader("Content-Length", String(ver.content_bytes));
    res.setHeader("Content-Disposition", `inline; filename="${art.name.replace(/"/g, "")}"`);
    res.send(buf);
  });

  r.post("/move", async (req, res) => {
    const actorId = requireActor(req);
    const orgId = req.org!.id;
    const { from_uri, to_uri } = req.body ?? {};
    if (!from_uri || !to_uri) return badRequest(res, "from_uri and to_uri required");
    if (from_uri === to_uri) return badRequest(res, "from_uri == to_uri");
    if (rejectIfWrongOrg(req, res, from_uri, to_uri)) return;

    const dF = await req.storage.can(orgId, actorId, from_uri, "move");
    if (!dF.allowed) return forbidden(res, `from: ${dF.reason}`);
    const dT = await req.storage.can(orgId, actorId, to_uri, "move");
    if (!dT.allowed) return forbidden(res, `to: ${dT.reason}`);

    const src = await req.storage.getArtifact(orgId, from_uri);
    if (!src) return notFound(res, "from_uri");
    if (src.deleted_at) return conflict(res, "from_uri is soft-deleted");

    if (await req.storage.artifactExists(orgId, to_uri)) return conflict(res, "to_uri already exists");

    await req.storage.moveArtifact(orgId, from_uri, to_uri, actorId);
    await req.storage.recordProvenance(orgId, {
      actor_id: actorId, operation: "move_out", artifact_uri: from_uri,
      version: src.head_version, downstream_uri: to_uri,
    });
    await req.storage.recordProvenance(orgId, {
      actor_id: actorId, operation: "move_in", artifact_uri: to_uri,
      version: src.head_version, downstream_uri: from_uri,
    });

    res.json({ from_uri, to_uri, version: src.head_version, moved_at: new Date().toISOString() });
  });

  r.get("/diff", (_req, res) => notImplemented(res));

  return r;
}
