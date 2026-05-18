// §6: typed edges as first-class records. Backed by req.storage.
import { Router } from "express";
import type { Database } from "better-sqlite3";
import type { EventBus } from "../events.js";
import { uriBelongsToOrg } from "../middleware/org.js";
import { badRequest, errorResponse, forbidden, notFound } from "../lib/errors.js";
import type { Edge } from "../types.js";
import type { Request, Response } from "express";

function rejectIfWrongOrg(req: Request, res: Response, ...uris: string[]): boolean {
  const orgId = req.org!.id;
  for (const uri of uris) {
    if (!uriBelongsToOrg(uri, orgId)) {
      errorResponse(res, {
        code: "uri_org_mismatch",
        message: `uri must start with ctx://${orgId}/ — got ${uri}`,
        status: 400,
        context: { org_id: orgId, uri },
      });
      return true;
    }
  }
  return false;
}

export function edgesRouter(_opts: { db: Database; bus: EventBus }): Router {
  const r = Router();

  r.post("/", async (req, res) => {
    const actorId = req.auth!.uid;
    const orgId = req.org!.id;
    const { source_uri, target_uri, edge_type, summary } = req.body ?? {};
    if (!source_uri || !target_uri || !edge_type) {
      return badRequest(res, "source_uri, target_uri, edge_type required");
    }
    if (rejectIfWrongOrg(req, res, source_uri, target_uri)) return;

    const d = await req.storage.can(orgId, actorId, source_uri, "write");
    if (!d.allowed) return forbidden(res, d.reason);

    const now = new Date().toISOString();
    const edge: Edge = {
      source_uri, target_uri, edge_type,
      author_id: actorId, summary: summary ?? null, created_at: now,
    };
    await req.storage.createEdge(orgId, edge);
    await req.storage.recordProvenance(orgId, {
      actor_id: actorId, operation: "edge_write", artifact_uri: source_uri, version: null, downstream_uri: null,
    });
    res.status(201).json({ edge });
  });

  r.delete("/", async (req, res) => {
    const actorId = req.auth!.uid;
    const orgId = req.org!.id;
    const source = String(req.query.source ?? "");
    const target = String(req.query.target ?? "");
    const type = String(req.query.type ?? "");
    if (!source || !target || !type) return badRequest(res, "source, target, type required");
    if (rejectIfWrongOrg(req, res, source, target)) return;

    const d = await req.storage.can(orgId, actorId, source, "write");
    if (!d.allowed) return forbidden(res, d.reason);

    await req.storage.deleteEdge(orgId, source, type, target);
    await req.storage.recordProvenance(orgId, {
      actor_id: actorId, operation: "edge_write", artifact_uri: source, version: null, downstream_uri: null,
    });
    res.json({ removed: true });
  });

  // GET /edges/all — every edge in this org the actor can read on both endpoints.
  // Define BEFORE GET / so the literal "/all" path matches first.
  r.get("/all", async (req, res) => {
    const actorId = req.auth!.uid;
    const orgId = req.org!.id;
    const limit = Math.min(Math.max(1, Number(req.query.limit ?? 200)), 1000);
    const cursor = req.query.cursor != null ? String(req.query.cursor) : null;
    const { edges, nextCursor } = await req.storage.listAllEdges(orgId, { limit: limit + 1, cursor });

    const visible: Edge[] = [];
    for (const e of edges.slice(0, limit)) {
      const okS = await req.storage.can(orgId, actorId, e.source_uri, "read");
      if (!okS.allowed) continue;
      const okT = await req.storage.can(orgId, actorId, e.target_uri, "read");
      if (!okT.allowed) continue;
      visible.push(e);
    }
    res.json({ edges: visible, next_cursor: nextCursor });
  });

  // GET /edges/neighbors?uri=&hops=
  r.get("/neighbors", async (req, res) => {
    const actorId = req.auth!.uid;
    const orgId = req.org!.id;
    const uri = String(req.query.uri ?? "");
    const hops = Math.min(Math.max(1, Number(req.query.hops ?? 1)), 3);
    if (!uri) return badRequest(res, "uri required");
    if (rejectIfWrongOrg(req, res, uri)) return;
    const start = await req.storage.can(orgId, actorId, uri, "read");
    if (!start.allowed) return forbidden(res, "no read on start uri");

    const visited = new Set<string>([uri]);
    let frontier = [uri];
    const collected: Edge[] = [];
    const cap = 256;

    for (let h = 0; h < hops && collected.length < cap; h++) {
      const next: string[] = [];
      for (const u of frontier) {
        const outs = await req.storage.getOutgoingEdges(orgId, u);
        const ins = await req.storage.getIncomingEdges(orgId, u);
        for (const e of [...outs, ...ins]) {
          if (collected.length >= cap) break;
          const okS = await req.storage.can(orgId, actorId, e.source_uri, "read");
          if (!okS.allowed) continue;
          const okT = await req.storage.can(orgId, actorId, e.target_uri, "read");
          if (!okT.allowed) continue;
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

  // GET /edges?source= or ?target=  (optional &type=)
  r.get("/", async (req, res) => {
    const actorId = req.auth!.uid;
    const orgId = req.org!.id;
    const source = req.query.source ? String(req.query.source) : null;
    const target = req.query.target ? String(req.query.target) : null;
    const type = req.query.type ? String(req.query.type) : null;
    if (!source && !target) return badRequest(res, "source or target required");
    if (source && rejectIfWrongOrg(req, res, source)) return;
    if (target && rejectIfWrongOrg(req, res, target)) return;

    let rows: Edge[];
    if (source) {
      const d = await req.storage.can(orgId, actorId, source, "read");
      if (!d.allowed) return forbidden(res, d.reason);
      rows = await req.storage.getOutgoingEdges(orgId, source);
      if (type) rows = rows.filter((e) => e.edge_type === type);
      // Filter out rows where actor can't read target (spec §6.3)
      const filtered: Edge[] = [];
      for (const e of rows) {
        const ok = await req.storage.can(orgId, actorId, e.target_uri, "read");
        if (ok.allowed) filtered.push(e);
      }
      rows = filtered;
    } else {
      const d = await req.storage.can(orgId, actorId, target!, "read");
      if (!d.allowed) return forbidden(res, d.reason);
      rows = await req.storage.getIncomingEdges(orgId, target!);
      if (type) rows = rows.filter((e) => e.edge_type === type);
      const filtered: Edge[] = [];
      for (const e of rows) {
        const ok = await req.storage.can(orgId, actorId, e.source_uri, "read");
        if (ok.allowed) filtered.push(e);
      }
      rows = filtered;
    }
    // notFound semantics: if there are zero edges but the endpoint exists,
    // return empty array (not 404 — that's only for resource-not-found).
    void notFound;
    res.json({ edges: rows });
  });

  return r;
}
