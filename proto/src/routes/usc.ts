// /usc/query — cross-tier USC query (Phase 3, SPEC §6.1)
// /usc/info  — platform capability declaration (SPEC §6.4)
//
// These are the protocol's two L1-conformance endpoints. Federating platforms
// call them; the operator runtime calls them via the usc_query tool.

import { Router } from "express";
import type { Database } from "better-sqlite3";
import { badRequest, errorResponse } from "../lib/errors.js";
import type { UscQuery } from "../storage/types.js";
import { UnsupportedModeError } from "../storage/types.js";

export function uscRouter(_opts: { db: Database }): Router {
  const r = Router();

  // ── POST /usc/query ──────────────────────────────────────────────────
  r.post("/query", async (req, res) => {
    const orgId = req.org!.id;
    const actorId = req.auth!.uid;
    const body = (req.body ?? {}) as Partial<UscQuery>;

    // Build the query, copying over only known fields (defense against extra/typo'd keys).
    const query: UscQuery = {
      actorId,
      ...(body.spatial ? { spatial: body.spatial } : {}),
      ...(body.temporal ? { temporal: body.temporal } : {}),
      ...(body.tier !== undefined ? { tier: body.tier } : {}),
      ...(body.semantic_text ? { semantic_text: String(body.semantic_text) } : {}),
      ...(body.source_type !== undefined ? { source_type: body.source_type } : {}),
      ...(body.limit !== undefined ? { limit: Number(body.limit) } : {}),
      ...(body.threshold !== undefined ? { threshold: Number(body.threshold) } : {}),
      ...(body.include_aspatial !== undefined ? { include_aspatial: Boolean(body.include_aspatial) } : {}),
      ...(body.include_projected !== undefined ? { include_projected: Boolean(body.include_projected) } : {}),
    };

    try {
      const hits = await req.storage.uscQuery(orgId, query);
      res.json({
        hits,
        total: hits.length,
        platform: "contextvault",
      });
    } catch (e) {
      if (e instanceof UnsupportedModeError) {
        return errorResponse(res, { code: "unsupported", message: e.message, status: 400 });
      }
      throw e;
    }
  });

  // ── GET /usc/info ────────────────────────────────────────────────────
  r.get("/info", async (req, res) => {
    res.json({
      platform: "contextvault",
      protocol_version: "1.0.0",
      conformance_level: req.storageKind === "mongo" ? "L2" : "L1",
      tiers: ["cognitive", "agent"],
      source_types: {
        cognitive: ["manual_upload", "slack_decision", "email_contract", "zoom_call", "drive_doc", "legacy"],
        agent: ["agent_write"],
        temporal: [],
        spatial: [],
      },
      embeddings: {
        model_id: "nomic-ai/nomic-embed-text-v1.5",
        dimensions: 768,
        tiers: ["cognitive", "agent"],
      },
      supports_projection: false,
      spatial: { supported: false },
    });
  });

  r.use((_req, res) => badRequest(res, "unknown /usc subpath"));

  return r;
}
