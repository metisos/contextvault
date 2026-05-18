// Folder metadata CRUD via the StorageProvider.
//
// All endpoints are auth + org-scoped. Writes are owner-only; reads are visible
// to any workspace member.

import { Router } from "express";
import type { Database } from "better-sqlite3";
import { randomUUID } from "node:crypto";
import type { EventBus } from "../events.js";
import { badRequest, forbidden, notFound } from "../lib/errors.js";

function isOwner(req: { auth?: { uid?: string }; org?: { userId?: string } }): boolean {
  const uid = req.auth?.uid;
  const ownerUid = req.org?.userId;
  return !!uid && !!ownerUid && uid === ownerUid;
}

function normalizePath(p: string): string {
  return p.split("/").map((seg) => seg.trim()).filter(Boolean).join("/").toLowerCase();
}

export function foldersRouter(opts: { db: Database; bus: EventBus }): Router {
  const { bus } = opts;
  const r = Router();

  r.get("/metadata", async (req, res) => {
    const orgId = req.org!.id;
    const folders = await req.storage.listFolderMetadata(orgId);
    res.json({ folders });
  });

  r.get("/metadata/:path(*)", async (req, res) => {
    const orgId = req.org!.id;
    const path = normalizePath(String(req.params.path ?? ""));
    if (!path) return badRequest(res, "path required");
    const folder = await req.storage.getFolderMetadata(orgId, path);
    if (!folder) return notFound(res);
    res.json({ folder });
  });

  r.put("/metadata/:path(*)", async (req, res) => {
    if (!isOwner(req)) return forbidden(res, "owner only");
    const orgId = req.org!.id;
    const path = normalizePath(String(req.params.path ?? ""));
    if (!path) return badRequest(res, "path required");

    const body = (req.body ?? {}) as { description?: string; owner_actor?: string | null };
    const description = typeof body.description === "string" ? body.description.trim() : undefined;
    const owner_actor = body.owner_actor === null
      ? null
      : typeof body.owner_actor === "string"
      ? body.owner_actor.trim() || null
      : undefined;

    const folder = await req.storage.upsertFolderMetadata(orgId, path, {
      ...(description !== undefined ? { description } : {}),
      ...(owner_actor !== undefined ? { owner_actor } : {}),
    });
    bus.emit({
      event_id: `evt_${randomUUID()}`,
      event_type: "folder.metadata_changed",
      folder_path: path,
      author_id: req.auth!.uid,
      created_at: new Date().toISOString(),
    });
    res.json({ folder });
  });

  r.delete("/metadata/:path(*)", async (req, res) => {
    if (!isOwner(req)) return forbidden(res, "owner only");
    const orgId = req.org!.id;
    const path = normalizePath(String(req.params.path ?? ""));
    if (!path) return badRequest(res, "path required");

    const removed = await req.storage.deleteFolderMetadata(orgId, path);
    if (!removed) return notFound(res);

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
