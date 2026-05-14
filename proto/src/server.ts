import express from "express";
import type { Database } from "better-sqlite3";
import { BlobStore } from "./blobstore.js";
import { EventBus } from "./events.js";
import type { AuthProvider } from "./auth/types.js";
import type { OrgProvider } from "./org/types.js";
import { authMiddleware } from "./middleware/auth.js";
import { orgMiddleware } from "./middleware/org.js";
import { idempotencyMiddleware, startIdempotencySweeper } from "./middleware/idempotency.js";
import { artifactsRouter } from "./routes/artifacts.js";
import { actorsRouter } from "./routes/actors.js";
import { permissionsRouter } from "./routes/permissions.js";
import { subscriptionsRouter } from "./routes/subscriptions.js";
import { provenanceRouter } from "./routes/provenance.js";
import { edgesRouter } from "./routes/edges.js";
import { chatRouter } from "./routes/chat.js";
import { workersRouter } from "./routes/workers.js";
import { foldersRouter } from "./routes/folders.js";
import { catalogRouter } from "./routes/catalog.js";
import { searchRouter } from "./routes/search.js";
import { CatalogCache } from "./catalog.js";
import { UI_HTML } from "./ui.js";
import { getOpenApiSpec } from "contextvault-client/openapi";

export interface ServerUIConfig {
  label?: string;
  port?: number;
  peerUrl?: string;
  org?: string;
  actor?: string;
}

export interface ServerOrgConfig {
  defaultOrgId?: string;
  demoCuratorUid?: string;
}

export function makeServer(opts: {
  db: Database;
  blobs: BlobStore;
  bus: EventBus;
  auth: AuthProvider;
  org: OrgProvider;
  orgConfig?: ServerOrgConfig;
  ui?: ServerUIConfig;
}) {
  const app = express();
  app.use(express.json({ limit: "16mb" }));

  app.get("/health", (_req, res) => res.json({ ok: true, version: "0.1.0", spec: "ctx-v0.3-draft" }));

  // OpenAPI 3.1 spec — derived at boot from the same Zod schemas the
  // contextvault-client SDK uses. Single source of truth for the wire
  // contract; clients in any language can codegen against it.
  const openApiSpec = getOpenApiSpec({
    servers: [
      { url: "https://contextvault.metisos.co/api/cv", description: "Production (via Next.js proxy)" },
      { url: `http://localhost:${opts.ui?.port ?? 7787}`, description: "Local daemon" },
    ],
  });
  app.get("/openapi.json", (_req, res) => res.json(openApiSpec));

  const auth = authMiddleware({ provider: opts.auth, db: opts.db });
  const org = orgMiddleware({
    provider: opts.org,
    db: opts.db,
    defaultOrgId: opts.orgConfig?.defaultOrgId,
    demoCuratorUid: opts.orgConfig?.demoCuratorUid,
  });
  const idempotency = idempotencyMiddleware({ db: opts.db });
  startIdempotencySweeper(opts.db);

  // Org-scoped: every request operates inside a single org's URI namespace.
  // idempotency middleware sits after auth+org so it has req.auth.uid for
  // keying the cache; it's a no-op on GET and on requests without an
  // Idempotency-Key header, so safe to mount everywhere.
  app.use("/artifacts", auth, org, idempotency, artifactsRouter(opts));
  app.use("/edges", auth, org, idempotency, edgesRouter(opts));
  app.use("/subscriptions", auth, org, subscriptionsRouter(opts));
  app.use("/provenance", auth, org, provenanceRouter(opts));
  app.use("/chat", auth, org, chatRouter({ db: opts.db, blobs: opts.blobs, bus: opts.bus }));
  app.use("/folders", auth, org, idempotency, foldersRouter({ db: opts.db, bus: opts.bus }));

  const catalogCache = new CatalogCache();
  app.use("/catalog", auth, org, catalogRouter({ db: opts.db, bus: opts.bus, cache: catalogCache }));
  app.use("/search", auth, org, searchRouter({ db: opts.db }));

  // Global / admin: not scoped to a single org. Auth-only.
  app.use("/actors", auth, idempotency, actorsRouter(opts));
  app.use("/permissions", auth, idempotency, permissionsRouter(opts));
  // Workers (humans + agents + operators) are global; mounted at root so
  // GET /operators, GET /agents, GET /workers match exactly per the dashboard plan.
  app.use("/", auth, workersRouter(opts));

  // Desktop UI
  app.get("/", (_req, res) => {
    const cfg = {
      label: opts.ui?.label ?? "MetisOS — Context Vault",
      port: opts.ui?.port,
      peerUrl: opts.ui?.peerUrl,
      org: opts.ui?.org ?? "acme",
      actor: opts.ui?.actor ?? "ui-viewer",
    };
    res.type("html").send(
      UI_HTML.replace(
        "</head>",
        `<script>window.__RCOM_CONFIG__ = ${JSON.stringify(cfg)};</script></head>`,
      ),
    );
  });

  return app;
}
