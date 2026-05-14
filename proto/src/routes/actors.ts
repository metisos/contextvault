import { Router } from "express";
import type { Database } from "better-sqlite3";
import { badRequest, conflict, notFound } from "../lib/errors.js";

const ACTOR_TYPES = new Set(["human", "agent", "operator"]);
const ACTOR_COLUMNS = "actor_id, actor_type, name, agent_class, description, watch_pattern, last_seen_at, created_at";

export function actorsRouter(opts: { db: Database }): Router {
  const { db } = opts;
  const r = Router();

  r.post("/", (req, res) => {
    const { actor_id, actor_type, name, agent_class, description, watch_pattern } = req.body ?? {};
    if (!actor_id || !actor_type || !name) {
      return badRequest(res, "actor_id, actor_type, name required");
    }
    if (!ACTOR_TYPES.has(actor_type)) {
      return badRequest(res, "actor_type must be human, agent, or operator");
    }
    if (actor_type === "agent" && !agent_class) {
      return badRequest(res, "agent_class required for agent actors");
    }
    if (actor_type === "operator" && !watch_pattern) {
      return badRequest(res, "watch_pattern required for operator actors");
    }
    try {
      db.prepare(
        `INSERT INTO actors (actor_id, actor_type, name, agent_class, description, watch_pattern, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        actor_id,
        actor_type,
        name,
        agent_class ?? null,
        description ?? null,
        watch_pattern ?? null,
        new Date().toISOString(),
      );
    } catch (e: any) {
      if (String(e.message).includes("UNIQUE")) {
        return conflict(res, "actor already exists");
      }
      throw e;
    }
    res.status(201).json({
      actor_id,
      actor_type,
      name,
      agent_class: agent_class ?? null,
      description: description ?? null,
      watch_pattern: watch_pattern ?? null,
    });
  });

  r.get("/", (_req, res) => {
    const rows = db.prepare(`SELECT ${ACTOR_COLUMNS} FROM actors`).all();
    res.json({ actors: rows });
  });

  // Heartbeat: operators ping this on a 30s cadence so the dashboard can show online status.
  // Path is `/:actor_id/heartbeat` — Express matches the literal segment first,
  // so this won't be shadowed by `/:actor_id`.
  r.post("/:actor_id/heartbeat", (req, res) => {
    const id = req.params.actor_id;
    const actor = db.prepare(`SELECT actor_type FROM actors WHERE actor_id = ?`).get(id) as { actor_type: string } | undefined;
    if (!actor) return notFound(res);
    if (actor.actor_type !== "operator") {
      return badRequest(res, "heartbeat is only for operators");
    }
    const now = new Date().toISOString();
    db.prepare(`UPDATE actors SET last_seen_at = ? WHERE actor_id = ?`).run(now, id);
    res.json({ actor_id: id, last_seen_at: now });
  });

  r.get("/:actor_id", (req, res) => {
    const row = db.prepare(`SELECT ${ACTOR_COLUMNS} FROM actors WHERE actor_id = ?`).get(req.params.actor_id);
    if (!row) return notFound(res);
    res.json(row);
  });

  return r;
}
