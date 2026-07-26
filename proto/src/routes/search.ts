// /search — delegates to req.storage.search which picks the backend.
//
// SQLite path:  FTS5 BM25 only (keyword mode); vector/hybrid throw
//               UnsupportedModeError and the route degrades to keyword.
// Mongo path:   Atlas $text BM25 + in-process cosine + RRF (hybrid default).
//
// Query: ?q=...&mode=keyword|vector|hybrid&dept=...&doc_kind=...&limit=...

import { Router } from "express";
import type { Database } from "better-sqlite3";
import { badRequest } from "../lib/errors.js";
import type { SearchMode } from "../storage/types.js";
import { UnsupportedModeError } from "../storage/types.js";

export function searchRouter(_opts: { db: Database }): Router {
  const r = Router();

  r.get("/", async (req, res) => {
    const orgId = req.org!.id;
    const actorId = req.auth!.uid;
    const q = String(req.query.q ?? "").trim();
    if (!q) return badRequest(res, "q required");

    const limit = Math.min(Math.max(1, Number(req.query.limit ?? 10)), 50);
    const requestedMode = (req.query.mode as SearchMode | undefined) ?? undefined;
    const dept = req.query.dept ? String(req.query.dept) : undefined;
    const doc_kind = req.query.doc_kind ? String(req.query.doc_kind) : undefined;

    // Mongo defaults to hybrid; SQLite defaults to keyword (no cost surprise —
    // first hybrid query may lazy-load the embed model). Since V8 the SQLite
    // provider serves vector/hybrid itself and degrades to keyword internally
    // only when no embed backend is configured.
    let mode: SearchMode | undefined = requestedMode;
    if (req.storageKind === "mongo" && !mode) mode = "hybrid";
    // Keep the reported mode honest: if the provider can't run a vector lane
    // (no embed backend), degrade here so the response says what actually ran.
    const supportsVector = (req.storage as { supportsVector?: () => boolean }).supportsVector;
    if ((mode === "hybrid" || mode === "vector") && supportsVector && !supportsVector.call(req.storage)) {
      mode = "keyword";
    }

    try {
      const hits = await req.storage.search(orgId, {
        query: q,
        mode,
        actorId,
        dept,
        doc_kind,
        limit,
      });
      res.json({
        query: q,
        mode: mode ?? "keyword",
        total: hits.length,
        hits,
      });
    } catch (e) {
      if (e instanceof UnsupportedModeError) {
        return badRequest(res, e.message);
      }
      throw e;
    }
  });

  return r;
}
