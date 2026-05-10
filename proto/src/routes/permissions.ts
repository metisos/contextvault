import { Router } from "express";
import type { Database } from "better-sqlite3";
import { can } from "../permissions.js";
import type { Operation } from "../types.js";

interface GrantRow {
  id: number;
  actor_id: string | null;
  agent_class: string | null;
  artifact_pattern: string;
  operations: string;
  created_at: string;
}

export function permissionsRouter(opts: { db: Database }): Router {
  const { db } = opts;
  const r = Router();

  // Create a grant. Either actor_id or agent_class must be supplied.
  // org_id (optional) — if supplied, validates that artifact_pattern is scoped
  // to that org's URI prefix; prevents the admin UI from accidentally creating
  // a grant that leaks into another workspace.
  r.post("/", (req, res) => {
    const { actor_id, agent_class, artifact_pattern, operations, org_id } = req.body ?? {};
    if (!artifact_pattern || !operations) {
      return res
        .status(400)
        .json({ error: "bad_request", reason: "artifact_pattern and operations required" });
    }
    if (!actor_id && !agent_class) {
      return res
        .status(400)
        .json({ error: "bad_request", reason: "actor_id or agent_class required" });
    }
    if (org_id && !String(artifact_pattern).startsWith(`ctx://${org_id}/`)) {
      return res.status(400).json({
        error: "uri_org_mismatch",
        reason: `artifact_pattern must start with ctx://${org_id}/`,
      });
    }
    const ops = (Array.isArray(operations) ? operations : [operations]).join(",");
    const info = db
      .prepare(
        `INSERT INTO grants (actor_id, agent_class, artifact_pattern, operations, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(
        actor_id ?? null,
        agent_class ?? null,
        artifact_pattern,
        ops,
        new Date().toISOString(),
      );
    res.status(201).json({ grant_id: info.lastInsertRowid });
  });

  // List grants. Optional filters:
  //   ?org_id= — restrict to grants whose artifact_pattern starts with ctx://{org}/
  //   ?actor_id= — exact match
  //   ?agent_class= — exact match
  //   ?pattern_prefix= — startsWith match on artifact_pattern (after ctx:// stripped)
  r.get("/", (req, res) => {
    const orgId = req.query.org_id ? String(req.query.org_id) : null;
    const actorId = req.query.actor_id ? String(req.query.actor_id) : null;
    const agentClass = req.query.agent_class ? String(req.query.agent_class) : null;
    const patternPrefix = req.query.pattern_prefix ? String(req.query.pattern_prefix) : null;

    const wheres: string[] = [];
    const params: unknown[] = [];
    if (orgId) {
      wheres.push("artifact_pattern LIKE ?");
      params.push(`ctx://${orgId}/%`);
    }
    if (actorId) {
      wheres.push("actor_id = ?");
      params.push(actorId);
    }
    if (agentClass) {
      wheres.push("agent_class = ?");
      params.push(agentClass);
    }
    if (patternPrefix) {
      wheres.push("artifact_pattern LIKE ?");
      params.push(`${patternPrefix}%`);
    }
    const sql = `SELECT id, actor_id, agent_class, artifact_pattern, operations, created_at
                 FROM grants
                 ${wheres.length ? "WHERE " + wheres.join(" AND ") : ""}
                 ORDER BY id DESC`;
    const rows = db.prepare(sql).all(...params) as GrantRow[];
    res.json({
      grants: rows.map((g) => ({
        ...g,
        operations: g.operations.split(",").map((s) => s.trim()),
      })),
    });
  });

  // Revoke a grant. Returns 404 if it doesn't exist; 409 if removing it would
  // lock the workspace owner out of their own workspace (defensive guard).
  r.delete("/:id", (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) {
      return res.status(400).json({ error: "bad_request", reason: "id must be a number" });
    }
    const grant = db
      .prepare(
        `SELECT id, actor_id, agent_class, artifact_pattern, operations
         FROM grants WHERE id = ?`,
      )
      .get(id) as GrantRow | undefined;
    if (!grant) return res.status(404).json({ error: "not_found" });

    // Owner-lockout guard: if this grant is keyed on a uid AND the pattern is
    // ctx://{ws}/** AND that uid IS the owner of {ws}, refuse. Without their
    // master grant they'd be unable to access their own workspace until the
    // org middleware ran a (re-provision) round-trip. Easier to refuse.
    const ownerLockoutMatch = grant.artifact_pattern.match(/^ctx:\/\/([^/]+)\/\*\*$/);
    if (ownerLockoutMatch && grant.actor_id) {
      // We can't easily call OrgProvider here without piping it in, so we use a
      // softer heuristic: refuse to delete any uid-keyed `ctx://{ws}/**` grant.
      // The admin can revoke by re-granting a narrower pattern instead.
      return res.status(409).json({
        error: "owner_grant_protected",
        reason:
          "refusing to revoke a workspace-wide grant via this endpoint — narrow the grant first or rotate the actor.",
      });
    }

    db.prepare(`DELETE FROM grants WHERE id = ?`).run(id);
    res.json({ ok: true, removed_id: id });
  });

  // Compute the artifacts an actor can {read|write} in the given org. Walks
  // every artifact and runs `can()`; cheap on a workspace of any reasonable
  // size, and avoids shipping a glob library to the browser.
  r.get("/effective", (req, res) => {
    const actorId = String(req.query.actor_id ?? "");
    const orgId = String(req.query.org_id ?? "");
    const opQ = req.query.op ? String(req.query.op) : "read";
    const op = (opQ === "write" ? "write" : "read") as Operation;
    if (!actorId || !orgId) {
      return res
        .status(400)
        .json({ error: "bad_request", reason: "actor_id and org_id required" });
    }
    const limit = Math.min(Math.max(1, Number(req.query.limit ?? 200)), 1000);
    const prefix = `ctx://${orgId}/`;
    const rows = db
      .prepare(
        `SELECT uri, name FROM artifacts
         WHERE deleted_at IS NULL AND uri LIKE ?
         ORDER BY uri`,
      )
      .all(prefix + "%") as Array<{ uri: string; name: string }>;
    const matched = rows.filter((row) => can({ db }, actorId, row.uri, op).allowed);
    res.json({
      actor_id: actorId,
      org_id: orgId,
      op,
      total_artifacts: rows.length,
      matched: matched.length,
      sample: matched.slice(0, limit).map((r) => ({ uri: r.uri, name: r.name })),
    });
  });

  // Pre-existing — kept for debugging / programmatic access.
  r.get("/explain", (req, res) => {
    const actor_id = String(req.query.actor_id ?? "");
    const uri = String(req.query.uri ?? "");
    const op = String(req.query.op ?? "");
    if (!actor_id || !uri || !op) {
      return res
        .status(400)
        .json({ error: "bad_request", reason: "actor_id, uri, op required" });
    }
    const decision = can({ db }, actor_id, uri, op as Operation);
    res.json({
      allowed: decision.allowed,
      reason: decision.reason,
      grant_id: decision.grant_id ?? null,
    });
  });

  return r;
}
