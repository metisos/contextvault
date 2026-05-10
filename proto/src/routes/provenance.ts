import { Router } from "express";
import type { Database } from "better-sqlite3";

export function provenanceRouter(opts: { db: Database }): Router {
  const { db } = opts;
  const r = Router();

  r.get("/", (req, res) => {
    const orgId = req.org!.id;
    const artifact = req.query.artifact ? String(req.query.artifact) : null;
    const actor = req.query.actor ? String(req.query.actor) : null;
    const limit = Math.min(Number(req.query.limit ?? 100), 1000);

    // Always scope to this org's URI namespace; the artifact/actor filters narrow further.
    const clauses: string[] = ["artifact_uri LIKE ?"];
    const params: any[] = [`ctx://${orgId}/%`];
    if (artifact) {
      if (!artifact.startsWith(`ctx://${orgId}/`)) {
        return res.status(400).json({ error: "uri_org_mismatch", reason: `artifact must start with ctx://${orgId}/` });
      }
      clauses.push("artifact_uri = ?");
      params.push(artifact);
    }
    if (actor) {
      clauses.push("actor_id = ?");
      params.push(actor);
    }
    const where = `WHERE ${clauses.join(" AND ")}`;
    const rows = db
      .prepare(`SELECT * FROM provenance ${where} ORDER BY id DESC LIMIT ?`)
      .all(...params, limit);
    res.json({ provenance: rows });
  });

  return r;
}
