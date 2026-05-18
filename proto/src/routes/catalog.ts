// Catalog HTTP endpoints — workspace, dept, folder. Backed by req.storage so
// they work against any backend (SQLite for self-host, Mongo for cloud).
// In-memory cache with 5-min TTL + bus-driven invalidation.

import { Router } from "express";
import type { Database } from "better-sqlite3";
import type { EventBus } from "../events.js";
import { CatalogCache } from "../catalog.js";
import { badRequest, notFound } from "../lib/errors.js";
import type { WorkspaceCatalog } from "../storage/types.js";

export function catalogRouter(opts: { db: Database; bus: EventBus; cache: CatalogCache }): Router {
  const { bus, cache } = opts;
  const r = Router();

  bus.onChange((evt) => {
    if (
      evt.event_type === "artifact.created" ||
      evt.event_type === "artifact.updated" ||
      evt.event_type === "artifact.deleted" ||
      evt.event_type === "artifact.moved" ||
      evt.event_type === "artifact.metadata_extracted" ||
      evt.event_type === "edge.created" ||
      evt.event_type === "edge.removed" ||
      evt.event_type === "folder.metadata_changed"
    ) {
      const uri = evt.artifact_uri ?? evt.source_uri ?? evt.target_uri ?? evt.from_uri;
      if (uri) {
        const m = uri.match(/^ctx:\/\/([^/]+)\//);
        if (m) cache.invalidateOrg(m[1]);
      }
    }
  });

  r.get("/", async (req, res) => {
    const orgId = req.org!.id;
    const actorId = req.auth!.uid;
    const cached = cache.get(orgId, actorId, "workspace", "");
    if (cached) {
      res.setHeader("X-Catalog-Cache", "hit");
      return res.json(cached);
    }
    const workspace = {
      name: req.org!.name ?? orgId,
      description: req.org!.description,
      aboutMission: req.org!.aboutMission,
      voiceConventions: req.org!.voiceConventions,
      glossary: req.org!.glossary,
      extraMarkdown: req.org!.extraMarkdown,
    };
    const result = await req.storage.getWorkspaceCatalog(orgId, actorId, workspace);
    cache.set(orgId, actorId, "workspace", "", result);
    res.setHeader("X-Catalog-Cache", "miss");
    res.json(result);
  });

  r.get("/stats", async (req, res) => {
    const orgId = req.org!.id;
    const actorId = req.auth!.uid;
    let cat = cache.get<WorkspaceCatalog>(orgId, actorId, "workspace", "");
    if (!cat) {
      const workspace = { name: req.org!.name ?? orgId, description: req.org!.description };
      cat = await req.storage.getWorkspaceCatalog(orgId, actorId, workspace);
      cache.set(orgId, actorId, "workspace", "", cat);
    }
    res.json({
      org_id: orgId,
      artifact_count: cat.artifact_count,
      edge_count: cat.edge_count,
      department_count: cat.departments.length,
      generated_at: cat.generated_at,
    });
  });

  r.get("/dept/:dept", async (req, res) => {
    const orgId = req.org!.id;
    const actorId = req.auth!.uid;
    const dept = String(req.params.dept ?? "").trim();
    if (!dept) return badRequest(res, "dept required");
    const cached = cache.get(orgId, actorId, "dept", dept);
    if (cached) {
      res.setHeader("X-Catalog-Cache", "hit");
      return res.json(cached);
    }
    const result = await req.storage.getDeptCatalog(orgId, actorId, dept);
    cache.set(orgId, actorId, "dept", dept, result);
    res.setHeader("X-Catalog-Cache", "miss");
    res.json(result);
  });

  r.get("/folder/:path(*)", async (req, res) => {
    const orgId = req.org!.id;
    const actorId = req.auth!.uid;
    const folderPath = String(req.params.path ?? "").trim();
    if (!folderPath) return badRequest(res, "path required");
    const cached = cache.get(orgId, actorId, "folder", folderPath);
    if (cached) {
      res.setHeader("X-Catalog-Cache", "hit");
      return res.json(cached);
    }
    const result = await req.storage.getFolderCatalog(orgId, actorId, folderPath);
    if (!result) return notFound(res);
    cache.set(orgId, actorId, "folder", folderPath, result);
    res.setHeader("X-Catalog-Cache", "miss");
    res.json(result);
  });

  return r;
}
