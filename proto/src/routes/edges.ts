// §6 draft: typed edges as first-class records.
// Spec: drafts/spec_edges_addition.md
import { Router } from "express";
import type { Database } from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { can } from "../permissions.js";
import type { EventBus } from "../events.js";
import { uriBelongsToOrg } from "../middleware/org.js";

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

interface EdgeRow {
  source_uri: string;
  target_uri: string;
  edge_type: string;
  author_id: string;
  summary: string | null;
  created_at: string;
}

export function edgesRouter(opts: { db: Database; bus: EventBus }): Router {
  const { db, bus } = opts;
  const r = Router();

  r.post("/", (req, res) => {
    const actorId = req.auth!.uid;
    const { source_uri, target_uri, edge_type, summary } = req.body ?? {};
    if (!source_uri || !target_uri || !edge_type) {
      return res.status(400).json({ error: "bad_request", reason: "source_uri, target_uri, edge_type required" });
    }
    if (rejectIfWrongOrg(req, res, source_uri, target_uri)) return;
    const d = can({ db }, actorId, source_uri, "write");
    if (!d.allowed) return res.status(403).json({ error: "forbidden", reason: d.reason });

    const nowIso = new Date().toISOString();
    db.prepare(
      `INSERT OR IGNORE INTO edges (source_uri, edge_type, target_uri, author_id, summary, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(source_uri, edge_type, target_uri, actorId, summary ?? null, nowIso);
    db.prepare(
      `INSERT INTO provenance (actor_id, operation, artifact_uri, created_at)
       VALUES (?, 'edge_write', ?, ?)`,
    ).run(actorId, source_uri, nowIso);

    bus.emit({
      event_id: `evt_${randomUUID()}`,
      event_type: "edge.created",
      source_uri,
      target_uri,
      edge_type,
      author_id: actorId,
      created_at: nowIso,
    });

    res.status(201).json({
      edge: { source_uri, target_uri, edge_type, author_id: actorId, summary: summary ?? null, created_at: nowIso },
    });
  });

  r.delete("/", (req, res) => {
    const actorId = req.auth!.uid;
    const source = String(req.query.source ?? "");
    const target = String(req.query.target ?? "");
    const type = String(req.query.type ?? "");
    if (!source || !target || !type) {
      return res.status(400).json({ error: "bad_request", reason: "source, target, type required" });
    }
    if (rejectIfWrongOrg(req, res, source, target)) return;
    const d = can({ db }, actorId, source, "write");
    if (!d.allowed) return res.status(403).json({ error: "forbidden", reason: d.reason });

    const info = db
      .prepare(`DELETE FROM edges WHERE source_uri = ? AND edge_type = ? AND target_uri = ?`)
      .run(source, type, target);
    if (info.changes === 0) return res.status(404).json({ error: "not_found" });

    const nowIso = new Date().toISOString();
    db.prepare(
      `INSERT INTO provenance (actor_id, operation, artifact_uri, created_at)
       VALUES (?, 'edge_write', ?, ?)`,
    ).run(actorId, source, nowIso);

    bus.emit({
      event_id: `evt_${randomUUID()}`,
      event_type: "edge.removed",
      source_uri: source,
      target_uri: target,
      edge_type: type,
      author_id: actorId,
      created_at: nowIso,
    });

    res.json({ removed: true });
  });

  // GET /edges?source= or ?target= (optional &type= filter)
  r.get("/", (req, res) => {
    const actorId = req.auth!.uid;
    const source = req.query.source ? String(req.query.source) : null;
    const target = req.query.target ? String(req.query.target) : null;
    const type = req.query.type ? String(req.query.type) : null;
    if (!source && !target) {
      return res.status(400).json({ error: "bad_request", reason: "source or target required" });
    }
    if (source && rejectIfWrongOrg(req, res, source)) return;
    if (target && rejectIfWrongOrg(req, res, target)) return;

    let rows: EdgeRow[];
    if (source) {
      // Outbound: actor needs read on source
      const d = can({ db }, actorId, source, "read");
      if (!d.allowed) return res.status(403).json({ error: "forbidden", reason: d.reason });
      rows = type
        ? (db.prepare(`SELECT * FROM edges WHERE source_uri = ? AND edge_type = ?`).all(source, type) as EdgeRow[])
        : (db.prepare(`SELECT * FROM edges WHERE source_uri = ?`).all(source) as EdgeRow[]);
      // Filter out rows where actor can't read target (spec §6.3)
      rows = rows.filter((e) => can({ db }, actorId, e.target_uri, "read").allowed);
    } else {
      // Inbound: actor needs read on target
      const d = can({ db }, actorId, target!, "read");
      if (!d.allowed) return res.status(403).json({ error: "forbidden", reason: d.reason });
      rows = type
        ? (db.prepare(`SELECT * FROM edges WHERE target_uri = ? AND edge_type = ?`).all(target, type) as EdgeRow[])
        : (db.prepare(`SELECT * FROM edges WHERE target_uri = ?`).all(target) as EdgeRow[]);
      rows = rows.filter((e) => can({ db }, actorId, e.source_uri, "read").allowed);
    }

    res.json({ edges: rows });
  });

  // GET /edges/all — every edge in this org the actor can read on both endpoints.
  // Pagination: ?limit (default 200, max 1000) + ?cursor (rowid).
  r.get("/all", (req, res) => {
    const actorId = req.auth!.uid;
    const orgId = req.org!.id;
    const limit = Math.min(Math.max(1, Number(req.query.limit ?? 200)), 1000);
    const cursor = req.query.cursor != null ? Number(req.query.cursor) : 0;
    const prefix = `ctx://${orgId}/`;
    // SELECT one extra row to detect "has more" without a separate count.
    const rows = db
      .prepare(
        `SELECT rowid, source_uri, target_uri, edge_type, author_id, summary, created_at
         FROM edges
         WHERE rowid > ? AND source_uri LIKE ? AND target_uri LIKE ?
         ORDER BY rowid ASC
         LIMIT ?`,
      )
      .all(cursor, prefix + "%", prefix + "%", limit + 1) as Array<EdgeRow & { rowid: number }>;
    const visible = rows
      .slice(0, limit)
      .filter(
        (e) =>
          can({ db }, actorId, e.source_uri, "read").allowed &&
          can({ db }, actorId, e.target_uri, "read").allowed,
      );
    const nextCursor = rows.length > limit ? rows[limit - 1].rowid : null;
    res.json({
      edges: visible.map(({ rowid: _r, ...e }) => e),
      next_cursor: nextCursor,
    });
  });

  // GET /edges/neighbors?uri=&hops=
  r.get("/neighbors", (req, res) => {
    const actorId = req.auth!.uid;
    const uri = String(req.query.uri ?? "");
    const hops = Math.min(Math.max(1, Number(req.query.hops ?? 1)), 3);
    if (!uri) return res.status(400).json({ error: "bad_request", reason: "uri required" });
    if (rejectIfWrongOrg(req, res, uri)) return;
    if (!can({ db }, actorId, uri, "read").allowed) {
      return res.status(403).json({ error: "forbidden", reason: "no read on start uri" });
    }

    const visited = new Set<string>([uri]);
    let frontier = [uri];
    const collected: EdgeRow[] = [];
    const cap = 256;

    for (let h = 0; h < hops && collected.length < cap; h++) {
      const next: string[] = [];
      for (const u of frontier) {
        const outs = db.prepare(`SELECT * FROM edges WHERE source_uri = ?`).all(u) as EdgeRow[];
        const ins = db.prepare(`SELECT * FROM edges WHERE target_uri = ?`).all(u) as EdgeRow[];
        for (const e of [...outs, ...ins]) {
          if (collected.length >= cap) break;
          if (
            !can({ db }, actorId, e.source_uri, "read").allowed ||
            !can({ db }, actorId, e.target_uri, "read").allowed
          )
            continue;
          collected.push(e);
          const other = e.source_uri === u ? e.target_uri : e.source_uri;
          if (!visited.has(other)) {
            visited.add(other);
            next.push(other);
          }
        }
      }
      frontier = next;
    }

    res.json({ uri, hops, edges: collected, truncated: collected.length >= cap });
  });

  return r;
}
