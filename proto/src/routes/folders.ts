// Folder metadata CRUD. A "folder" here is any path under a workspace —
// single-segment paths are dept-level (e.g. "engineering"), multi-segment
// paths are folder-level ("engineering/auth-design"). One table, one model.
//
// All endpoints are auth + org-scoped. Writes are owner-only (workspace
// owner). Reads are visible to anyone with workspace membership.

import { Router } from "express";
import type { Database } from "better-sqlite3";
import { randomUUID } from "node:crypto";
import type { EventBus } from "../events.js";

interface FolderMetadataRow {
  org_id: string;
  folder_path: string;
  description: string | null;
  owner_actor: string | null;
  created_at: string;
  updated_at: string;
}

function isOwner(req: { auth?: { uid?: string }; org?: { userId?: string } }): boolean {
  const uid = req.auth?.uid;
  const ownerUid = req.org?.userId;
  return !!uid && !!ownerUid && uid === ownerUid;
}

function normalizePath(p: string): string {
  return p
    .split("/")
    .map((seg) => seg.trim())
    .filter(Boolean)
    .join("/")
    .toLowerCase();
}

export function foldersRouter(opts: { db: Database; bus: EventBus }): Router {
  const { db, bus } = opts;
  const r = Router();

  // GET /folders/metadata — list every folder metadata row for this org
  r.get("/metadata", (req, res) => {
    const orgId = req.org!.id;
    const rows = db
      .prepare(
        `SELECT org_id, folder_path, description, owner_actor, created_at, updated_at
         FROM folder_metadata
         WHERE org_id = ?
         ORDER BY folder_path ASC`,
      )
      .all(orgId) as FolderMetadataRow[];
    res.json({ folders: rows });
  });

  // GET /folders/metadata/:path — fetch one folder's metadata. The path
  // arrives as a single param via Express's wildcard (we mount the route
  // with a regex below).
  r.get("/metadata/:path(*)", (req, res) => {
    const orgId = req.org!.id;
    const path = normalizePath(String(req.params.path ?? ""));
    if (!path) return res.status(400).json({ error: "bad_request", reason: "path required" });
    const row = db
      .prepare(
        `SELECT org_id, folder_path, description, owner_actor, created_at, updated_at
         FROM folder_metadata WHERE org_id = ? AND folder_path = ?`,
      )
      .get(orgId, path) as FolderMetadataRow | undefined;
    if (!row) return res.status(404).json({ error: "not_found" });
    res.json({ folder: row });
  });

  // PUT /folders/metadata/:path — upsert. Owner-only.
  r.put("/metadata/:path(*)", (req, res) => {
    if (!isOwner(req)) {
      return res.status(403).json({ error: "forbidden", reason: "owner only" });
    }
    const orgId = req.org!.id;
    const path = normalizePath(String(req.params.path ?? ""));
    if (!path) return res.status(400).json({ error: "bad_request", reason: "path required" });

    const body = (req.body ?? {}) as { description?: string; owner_actor?: string | null };
    const description = typeof body.description === "string" ? body.description.trim() : null;
    const owner_actor = body.owner_actor === null
      ? null
      : typeof body.owner_actor === "string"
      ? body.owner_actor.trim() || null
      : undefined;

    const nowIso = new Date().toISOString();
    const existing = db
      .prepare(`SELECT folder_path FROM folder_metadata WHERE org_id = ? AND folder_path = ?`)
      .get(orgId, path);

    if (existing) {
      // Build dynamic update — only set fields the caller actually supplied
      const updates: string[] = ["updated_at = ?"];
      const params: unknown[] = [nowIso];
      if (description !== null) {
        updates.push("description = ?");
        params.push(description);
      }
      if (owner_actor !== undefined) {
        updates.push("owner_actor = ?");
        params.push(owner_actor);
      }
      params.push(orgId, path);
      db.prepare(
        `UPDATE folder_metadata SET ${updates.join(", ")}
         WHERE org_id = ? AND folder_path = ?`,
      ).run(...params);
    } else {
      db.prepare(
        `INSERT INTO folder_metadata
           (org_id, folder_path, description, owner_actor, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(orgId, path, description, owner_actor ?? null, nowIso, nowIso);
    }

    bus.emit({
      event_id: `evt_${randomUUID()}`,
      event_type: "folder.metadata_changed",
      folder_path: path,
      author_id: req.auth!.uid,
      created_at: nowIso,
    });

    const row = db
      .prepare(
        `SELECT org_id, folder_path, description, owner_actor, created_at, updated_at
         FROM folder_metadata WHERE org_id = ? AND folder_path = ?`,
      )
      .get(orgId, path) as FolderMetadataRow;
    res.json({ folder: row });
  });

  // DELETE /folders/metadata/:path — owner-only
  r.delete("/metadata/:path(*)", (req, res) => {
    if (!isOwner(req)) {
      return res.status(403).json({ error: "forbidden", reason: "owner only" });
    }
    const orgId = req.org!.id;
    const path = normalizePath(String(req.params.path ?? ""));
    if (!path) return res.status(400).json({ error: "bad_request", reason: "path required" });

    const info = db
      .prepare(`DELETE FROM folder_metadata WHERE org_id = ? AND folder_path = ?`)
      .run(orgId, path);
    if (info.changes === 0) return res.status(404).json({ error: "not_found" });

    bus.emit({
      event_id: `evt_${randomUUID()}`,
      event_type: "folder.metadata_changed",
      folder_path: path,
      author_id: req.auth!.uid,
      created_at: new Date().toISOString(),
    });

    res.json({ ok: true, removed_path: path });
  });

  return r;
}
