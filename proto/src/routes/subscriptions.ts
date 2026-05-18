import { Router } from "express";
import type { Database } from "better-sqlite3";
import { minimatch } from "minimatch";
import type { EventBus } from "../events.js";
import type { ChangeEvent } from "../types.js";
import { errorResponse, notImplemented } from "../lib/errors.js";

// subscriptions only consumes the in-process EventBus; storage backend is irrelevant.
export function subscriptionsRouter(opts: { db: Database; bus: EventBus }): Router {
  const { bus } = opts;
  void opts.db; // legacy param, unused
  const r = Router();

  // Ephemeral one-shot stream. Persistent subscriptions = follow-on phase.
  r.get("/stream", (req, res) => {
    const orgId = req.org!.id;
    const rawPattern = req.query.pattern ? String(req.query.pattern) : null;
    // Pattern is always org-scoped. Empty → ctx://{org}/**. Explicit ctx://
    // URI → must match this org. Relative → prefixed with ctx://{org}/.
    let pattern: string;
    if (!rawPattern) {
      pattern = `ctx://${orgId}/**`;
    } else if (rawPattern.startsWith("ctx://")) {
      if (!rawPattern.startsWith(`ctx://${orgId}/`)) {
        errorResponse(res, {
          code: "pattern_org_mismatch",
          message: `pattern must be under ctx://${orgId}/`,
          status: 400,
          context: { org_id: orgId },
        });
        return;
      }
      pattern = rawPattern;
    } else {
      pattern = `ctx://${orgId}/${rawPattern.replace(/^\/+/, "")}`;
    }
    // Note: browser EventSource can't set Authorization headers; the dashboard
    // (Phase 4) will need a polyfill, an auth cookie, or a short-lived
    // token-in-querystring scheme. For now, callers must use a fetch-based SSE
    // client that supports headers (the daemon's existing examples do).
    const actorId = req.auth!.uid;

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    const send = (evt: ChangeEvent) => {
      // Loop-detection: events applied by the sync path are tagged with
      // event_id `evt_replicated:<original>`. They are already known to
      // every peer upstream, so we must not broadcast them back out
      // — doing so would cause bidirectional peers to ping-pong.
      if (evt.event_id.startsWith("evt_replicated:")) return;
      const uri = evt.artifact_uri ?? evt.source_uri ?? "";
      const u = uri.replace(/^ctx:\/\//, "");
      const p = pattern.replace(/^ctx:\/\//, "");
      if (!minimatch(u, p, { dot: true })) return;
      res.write(`event: ${evt.event_type}\n`);
      res.write(`id: ${evt.event_id}\n`);
      res.write(`data: ${JSON.stringify(evt)}\n\n`);
    };

    const off = bus.onChange(send);
    const hb = setInterval(() => res.write(`: heartbeat\n\n`), 15000);

    req.on("close", () => {
      off();
      clearInterval(hb);
    });
  });

  r.post("/", (_req, res) => notImplemented(res));
  r.get("/:sub_id/feed", (_req, res) => notImplemented(res));

  return r;
}
