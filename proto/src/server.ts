import express, { type Router } from "express";
import type { Database } from "better-sqlite3";
import { BlobStore } from "./blobstore.js";
import { EventBus } from "./events.js";
import type { AuthProvider } from "./auth/types.js";
import type { OrgProvider } from "./org/types.js";
import type { StorageProvider } from "./storage/types.js";
import { authMiddleware } from "./middleware/auth.js";
import { orgMiddleware } from "./middleware/org.js";
import { idempotencyMiddleware, startIdempotencySweeper } from "./middleware/idempotency.js";
import { storageMiddleware } from "./middleware/storage.js";
import { artifactsRouter } from "./routes/artifacts.js";
import { actorsRouter } from "./routes/actors.js";
import { permissionsRouter } from "./routes/permissions.js";
import { subscriptionsRouter } from "./routes/subscriptions.js";
import { provenanceRouter } from "./routes/provenance.js";
import { edgesRouter } from "./routes/edges.js";
import { workersRouter } from "./routes/workers.js";
import { agentPermissionsRouter } from "./routes/agent_permissions.js";
import { localKeysRouter } from "./routes/local_keys.js";
import { foldersRouter } from "./routes/folders.js";
import { catalogRouter } from "./routes/catalog.js";
import { searchRouter } from "./routes/search.js";
import { uscRouter } from "./routes/usc.js";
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
  storage: StorageProvider;
  storageKind: "sqlite" | "mongo";
  db: Database | null; // SQLite-only legacy handle for idempotency middleware + legacy UI; null in Mongo mode
  blobs: BlobStore | null; // SQLite-only legacy handle for FUSE/peer; null in Mongo mode
  bus: EventBus;
  auth: AuthProvider;
  org: OrgProvider;
  orgConfig?: ServerOrgConfig;
  ui?: ServerUIConfig;
  /** Optional /chat router — supplied by the cloud plugin (Vertex). Omitted in
   *  the OSS daemon, where agents use MCP instead of a built-in chat route. */
  chatRouter?: Router;
}) {
  const app = express();
  app.use(express.json({ limit: "16mb" }));

  // storage middleware runs before everything so even /health can call it.
  app.use(storageMiddleware({ provider: opts.storage, kind: opts.storageKind }));

  app.get("/health", async (req, res) => {
    const h = await req.storage.healthCheck();
    res.status(h.ok ? 200 : 503).json({
      ok: h.ok,
      version: "0.1.0",
      spec: "ctx-v0.3-draft",
      storage: { kind: opts.storageKind, ...h },
    });
  });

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

  // Auth + org middleware use req.storage for actor + grant bootstrap.
  // In local mode, cv_ agent tokens verify against the SQLite api_keys table.
  const auth = authMiddleware({
    provider: opts.auth,
    localApiKeys: (process.env.AUTH_PROVIDER ?? "").toLowerCase() === "local",
  });
  const org = orgMiddleware({
    provider: opts.org,
    defaultOrgId: opts.orgConfig?.defaultOrgId,
    demoCuratorUid: opts.orgConfig?.demoCuratorUid,
  });
  // Idempotency + idempotency sweeper are SQLite-only for now (Mongo path has
  // TTL index on idempotency_keys so the sweeper isn't needed; middleware
  // refactor to provider is a follow-up).
  const idempotency = opts.db
    ? idempotencyMiddleware({ db: opts.db })
    : ((_req: express.Request, _res: express.Response, next: express.NextFunction) => next());
  if (opts.db) startIdempotencySweeper(opts.db);

  // Routes. After Phase 1.3-1.5 refactor each router pulls state from
  // req.storage (back-end-agnostic). The db/blobs in routerOpts are legacy
  // pass-through for routes mid-migration; routes that have moved over ignore
  // them, and in Mongo mode they're null (which would crash any not-yet-
  // refactored route — that's a TODO).
  const routerOpts = {
    db: opts.db as Database,
    blobs: opts.blobs as BlobStore,
    bus: opts.bus,
    auth: opts.auth,
    org: opts.org,
    orgConfig: opts.orgConfig,
    ui: opts.ui,
  };
  app.use("/artifacts", auth, org, idempotency, artifactsRouter(routerOpts));
  app.use("/edges", auth, org, idempotency, edgesRouter(routerOpts));
  app.use("/subscriptions", auth, org, subscriptionsRouter(routerOpts));
  app.use("/provenance", auth, org, provenanceRouter(routerOpts));
  if (opts.chatRouter) app.use("/chat", auth, org, opts.chatRouter);
  app.use("/folders", auth, org, idempotency, foldersRouter({ db: routerOpts.db, bus: opts.bus }));
  app.use("/agent-permissions", auth, org, agentPermissionsRouter());
  app.use("/local-keys", auth, org, localKeysRouter());

  const catalogCache = new CatalogCache();
  app.use("/catalog", auth, org, catalogRouter({ db: routerOpts.db, bus: opts.bus, cache: catalogCache }));
  app.use("/search", auth, org, searchRouter({ db: routerOpts.db }));
  // USC protocol endpoints (Phase 3 of PLAN_usc_as_cv_substrate.md, per SPEC §6)
  app.use("/usc", auth, org, uscRouter({ db: routerOpts.db }));

  // Global / admin: not scoped to a single org. Auth-only.
  app.use("/actors", auth, idempotency, actorsRouter(routerOpts));
  app.use("/permissions", auth, idempotency, permissionsRouter(routerOpts));
  app.use("/", auth, workersRouter(routerOpts));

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
