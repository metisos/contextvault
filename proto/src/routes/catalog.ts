// Catalog HTTP endpoints — workspace, dept, folder. Each org-scoped and
// permission-filtered (via the catalog synthesizers' use of `can()`).
// Cache-backed: every response is keyed on (org_id, actor_id, level, path).

import { Router } from "express";
import type { Database } from "better-sqlite3";
import type { EventBus } from "../events.js";
import {
  buildWorkspaceCatalog,
  buildDeptCatalog,
  buildFolderCatalog,
  CatalogCache,
} from "../catalog.js";

export function catalogRouter(opts: { db: Database; bus: EventBus; cache: CatalogCache }): Router {
  const { db, bus, cache } = opts;
  const r = Router();

  // Listen to the bus and invalidate cache entries for the affected org.
  // Coarse-grained — invalidates ALL of an org's catalog levels — but with
  // a 5-min TTL ceiling this is bulletproof against missed invalidations.
  // Refining to per-level + per-path invalidation is a future optimization.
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
      // Derive org_id from the URI on the event
      const uri = evt.artifact_uri ?? evt.source_uri ?? evt.target_uri ?? evt.from_uri;
      if (uri) {
        const m = uri.match(/^ctx:\/\/([^/]+)\//);
        if (m) cache.invalidateOrg(m[1]);
      } else if (evt.event_type === "folder.metadata_changed") {
        // folder.metadata_changed doesn't carry a URI; we can't pinpoint the
        // org without joining against folder_metadata. Conservative: clear
        // every cache entry. Acceptable since folder writes are rare.
        // (Cleanup: emit folder events with org_id baked in.)
        const allOrgs = new Set<string>();
        for (const k of (cache as unknown as { cache: Map<string, unknown> }).cache?.keys?.() ?? []) {
          const orgId = String(k).split("|")[0];
          if (orgId) allOrgs.add(orgId);
        }
        for (const o of allOrgs) cache.invalidateOrg(o);
      }
    }
  });

  // GET /catalog — workspace level
  r.get("/", (req, res) => {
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
    const result = buildWorkspaceCatalog(db, orgId, actorId, workspace);
    cache.set(orgId, actorId, "workspace", "", result);
    res.setHeader("X-Catalog-Cache", "miss");
    res.json(result);
  });

  // GET /catalog/stats — lightweight health-check / drift detector
  r.get("/stats", (req, res) => {
    const orgId = req.org!.id;
    const actorId = req.auth!.uid;
    // Use the workspace catalog (cached when fresh) to derive counts.
    let cat = cache.get<ReturnType<typeof buildWorkspaceCatalog>>(orgId, actorId, "workspace", "");
    if (!cat) {
      const workspace = {
        name: req.org!.name ?? orgId,
        description: req.org!.description,
      };
      cat = buildWorkspaceCatalog(db, orgId, actorId, workspace);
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

  // GET /catalog/dept/:dept — department level
  r.get("/dept/:dept", (req, res) => {
    const orgId = req.org!.id;
    const actorId = req.auth!.uid;
    const dept = String(req.params.dept ?? "").trim();
    if (!dept) return res.status(400).json({ error: "bad_request", reason: "dept required" });
    const cached = cache.get(orgId, actorId, "dept", dept);
    if (cached) {
      res.setHeader("X-Catalog-Cache", "hit");
      return res.json(cached);
    }
    const result = buildDeptCatalog(db, orgId, actorId, dept);
    cache.set(orgId, actorId, "dept", dept, result);
    res.setHeader("X-Catalog-Cache", "miss");
    res.json(result);
  });

  // GET /catalog/folder/*folderPath — folder level (multi-segment path)
  r.get("/folder/:path(*)", (req, res) => {
    const orgId = req.org!.id;
    const actorId = req.auth!.uid;
    const folderPath = String(req.params.path ?? "").trim();
    if (!folderPath) return res.status(400).json({ error: "bad_request", reason: "path required" });
    const cached = cache.get(orgId, actorId, "folder", folderPath);
    if (cached) {
      res.setHeader("X-Catalog-Cache", "hit");
      return res.json(cached);
    }
    const result = buildFolderCatalog(db, orgId, actorId, folderPath);
    if (!result) return res.status(404).json({ error: "not_found" });
    cache.set(orgId, actorId, "folder", folderPath, result);
    res.setHeader("X-Catalog-Cache", "miss");
    res.json(result);
  });

  return r;
}
