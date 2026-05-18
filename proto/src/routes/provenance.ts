import { Router } from "express";
import type { Database } from "better-sqlite3";
import { errorResponse } from "../lib/errors.js";

// db kept in opts for backwards-compat; the route reads from req.storage.
export function provenanceRouter(_opts: { db: Database }): Router {
  const r = Router();

  r.get("/", async (req, res) => {
    const orgId = req.org!.id;
    const artifact = req.query.artifact ? String(req.query.artifact) : undefined;
    const actor = req.query.actor ? String(req.query.actor) : undefined;
    const limit = Math.min(Number(req.query.limit ?? 100), 1000);

    if (artifact && !artifact.startsWith(`ctx://${orgId}/`)) {
      return errorResponse(res, {
        code: "uri_org_mismatch",
        message: `artifact must start with ctx://${orgId}/`,
        status: 400,
        context: { org_id: orgId, artifact },
      });
    }

    const rows = await req.storage.listProvenance(orgId, {
      artifact_uri: artifact,
      actor_id: actor,
      limit,
    });
    res.json({ provenance: rows });
  });

  return r;
}
