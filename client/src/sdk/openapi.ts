// OpenAPI 3.1 spec for the Context Vault HTTP surface. Generated at
// runtime from the same Zod schemas the SDK uses for validation — single
// source of truth.
//
// Consumed by the daemon at `GET /openapi.json`. Also useful for:
//   - Codegen clients in other languages (`openapi-generator-cli generate -g ...`)
//   - Schema validators in CI to catch breaking wire changes
//   - Auto-rendered docs (Swagger UI, Redoc, Scalar)
//
//   import { getOpenApiSpec } from "contextvault-client/openapi";
//   const spec = getOpenApiSpec({ servers: [{ url: "https://contextvault.metisos.co/api/cv" }] });
//
// Coverage: every public daemon endpoint. The full surface is registered
// path-by-path below so the spec is exhaustive, not a sample.

import {
  OpenAPIRegistry,
  OpenApiGeneratorV31,
  extendZodWithOpenApi,
} from "@asteasolutions/zod-to-openapi";
import { z } from "zod";
import * as s from "./schemas.js";

extendZodWithOpenApi(z);

// ─── Spec generator ────────────────────────────────────────────────────────

export interface GetOpenApiSpecOptions {
  /** Override OpenAPI server entries — useful when serving the spec from a
   *  proxy URL like https://contextvault.metisos.co/api/cv. */
  servers?: Array<{ url: string; description?: string }>;
  /** Override the title/version/description block. */
  info?: { title?: string; version?: string; description?: string };
}

export function getOpenApiSpec(opts: GetOpenApiSpecOptions = {}) {
  const registry = new OpenAPIRegistry();
  registerSchemas(registry);
  registerSecurity(registry);
  registerPaths(registry);
  const generator = new OpenApiGeneratorV31(registry.definitions);
  return generator.generateDocument({
    openapi: "3.1.0",
    info: {
      title: opts.info?.title ?? "Context Vault",
      version: opts.info?.version ?? "0.1.0",
      description:
        opts.info?.description ??
        "The HTTP API of the Context Vault daemon — typed-graph context store for agents and humans.",
    },
    servers: opts.servers ?? [
      { url: "https://contextvault.metisos.co/api/cv", description: "Production (via Next.js proxy)" },
      { url: "http://localhost:7787", description: "Local daemon" },
    ],
  });
}

// ─── Schema registry ───────────────────────────────────────────────────────
//
// Every schema referenced by routes is registered with a stable name so the
// OpenAPI document uses `$ref` instead of inlining duplicates.

function registerSchemas(r: OpenAPIRegistry): void {
  r.register("ErrorEnvelope", s.ErrorEnvelopeSchema);

  // Artifacts
  r.register("Artifact", s.ArtifactSchema);
  r.register("Version", s.VersionSchema);
  r.register("VersionMinimal", s.VersionMinimalSchema);
  r.register("Metadata", s.MetadataSchema);
  r.register("CreateArtifactRequest", s.CreateArtifactRequestSchema);
  r.register("CreateArtifactResponse", s.CreateArtifactResponseSchema);
  r.register("GetArtifactResponse", s.GetArtifactResponseSchema);
  r.register("UpdateArtifactRequest", s.UpdateArtifactRequestSchema);
  r.register("UpdateArtifactResponse", s.UpdateArtifactResponseSchema);
  r.register("DeleteArtifactResponse", s.DeleteArtifactResponseSchema);
  r.register("ArtifactHistoryResponse", s.ArtifactHistoryResponseSchema);
  r.register("ArtifactListResponse", s.ArtifactListResponseSchema);
  r.register("MoveArtifactRequest", s.MoveArtifactRequestSchema);
  r.register("MoveArtifactResponse", s.MoveArtifactResponseSchema);
  r.register("NeighborhoodResponse", s.NeighborhoodResponseSchema);

  // Search
  r.register("SearchResponse", s.SearchResponseSchema);

  // Catalog
  r.register("WorkspaceCatalogResponse", s.WorkspaceCatalogResponseSchema);
  r.register("CatalogStatsResponse", s.CatalogStatsResponseSchema);
  r.register("DeptCatalogResponse", s.DeptCatalogResponseSchema);
  r.register("FolderCatalogResponse", s.FolderCatalogResponseSchema);

  // Edges
  r.register("Edge", s.EdgeSchema);
  r.register("CreateEdgeRequest", s.CreateEdgeRequestSchema);
  r.register("CreateEdgeResponse", s.CreateEdgeResponseSchema);
  r.register("EdgeListResponse", s.EdgeListResponseSchema);
  r.register("EdgeListAllResponse", s.EdgeListAllResponseSchema);
  r.register("EdgeNeighborsResponse", s.EdgeNeighborsResponseSchema);

  // Workers / Actors
  r.register("Actor", s.ActorSchema);
  r.register("Worker", s.WorkerSchema);
  r.register("AgentWorker", s.AgentWorkerSchema);
  r.register("WorkersListResponse", s.WorkersListResponseSchema);
  r.register("OperatorsListResponse", s.OperatorsListResponseSchema);
  r.register("AgentsListResponse", s.AgentsListResponseSchema);
  r.register("CreateActorRequest", s.CreateActorRequestSchema);
  r.register("HeartbeatResponse", s.HeartbeatResponseSchema);

  // Provenance
  r.register("ProvenanceResponse", s.ProvenanceResponseSchema);

  // Folders metadata
  r.register("FolderMetadata", s.FolderMetadataSchema);
  r.register("FolderMetadataListResponse", s.FolderMetadataListResponseSchema);
  r.register("FolderMetadataGetResponse", s.FolderMetadataGetResponseSchema);
  r.register("UpsertFolderMetadataRequest", s.UpsertFolderMetadataRequestSchema);
  r.register("DeleteFolderMetadataResponse", s.DeleteFolderMetadataResponseSchema);

  // Permissions / Grants
  r.register("Grant", s.GrantSchema);
  r.register("GrantListResponse", s.GrantListResponseSchema);
  r.register("CreateGrantRequest", s.CreateGrantRequestSchema);
  r.register("CreateGrantResponse", s.CreateGrantResponseSchema);
  r.register("RevokeGrantResponse", s.RevokeGrantResponseSchema);
  r.register("EffectivePermissionsResponse", s.EffectivePermissionsResponseSchema);
  r.register("ExplainPermissionResponse", s.ExplainPermissionResponseSchema);

  // Chat
  r.register("ChatRequest", s.ChatRequestSchema);
  r.register("ChatResponse", s.ChatResponseSchema);

  // Subscriptions
  r.register("ChangeEvent", s.ChangeEventSchema);

  // Health
  r.register("HealthResponse", s.HealthResponseSchema);
}

// ─── Security (bearer auth) ────────────────────────────────────────────────

function registerSecurity(r: OpenAPIRegistry): void {
  r.registerComponent("securitySchemes", "BearerAuth", {
    type: "http",
    scheme: "bearer",
    description:
      "Firebase ID token (humans) or cv_… API key (agents). Sent as `Authorization: Bearer <token>`.",
  });
}

// ─── Paths ─────────────────────────────────────────────────────────────────
//
// Common parameters reused across many routes.

const orgIdHeader = {
  name: "X-Org-Id",
  in: "header" as const,
  description:
    "Workspace this call targets. Required for org-scoped resources (artifacts, edges, catalog, search, chat, provenance, folders). Optional for workers/operators/agents lists.",
  schema: { type: "string" as const },
};

const uriQuery = z.object({ uri: s.CtxUriSchema });
const okResponse = (description: string) => ({
  description,
});
const errorResponses = {
  "400": {
    description: "Bad request — missing field, malformed URI, etc.",
    content: { "application/json": { schema: { $ref: "#/components/schemas/ErrorEnvelope" } } },
  },
  "401": {
    description: "Unauthorized — bearer token missing, invalid, or revoked.",
    content: { "application/json": { schema: { $ref: "#/components/schemas/ErrorEnvelope" } } },
  },
  "403": {
    description: "Forbidden — actor lacks the required grant.",
    content: { "application/json": { schema: { $ref: "#/components/schemas/ErrorEnvelope" } } },
  },
  "404": {
    description: "Not found.",
    content: { "application/json": { schema: { $ref: "#/components/schemas/ErrorEnvelope" } } },
  },
  "409": {
    description: "Conflict — URI exists, soft-deleted, or owner-grant protected.",
    content: { "application/json": { schema: { $ref: "#/components/schemas/ErrorEnvelope" } } },
  },
  "412": {
    description: "Precondition failed — If-Match did not match current head_version.",
    content: { "application/json": { schema: { $ref: "#/components/schemas/ErrorEnvelope" } } },
  },
};

function registerPaths(r: OpenAPIRegistry): void {
  // ── Artifacts ─────────────────────────────────────────────────────────
  r.registerPath({
    method: "post",
    path: "/artifacts",
    summary: "Create an artifact",
    description: "Creates a new artifact at the given URI. Returns 409 if the URI exists — use PUT /artifacts to update an existing artifact, or the SDK's `client.artifacts.save()` for upsert semantics.",
    tags: ["Artifacts"],
    security: [{ BearerAuth: [] }],
    parameters: [orgIdHeader],
    request: {
      body: { content: { "application/json": { schema: s.CreateArtifactRequestSchema } } },
    },
    responses: {
      "201": {
        description: "Artifact created.",
        content: { "application/json": { schema: s.CreateArtifactResponseSchema } },
      },
      ...errorResponses,
    },
  });

  r.registerPath({
    method: "get",
    path: "/artifacts",
    summary: "Read an artifact",
    description: "Returns the artifact + version metadata + content. For binary types (.docx/.pdf), `content` is the server-side text extract and `extracted: true`.",
    tags: ["Artifacts"],
    security: [{ BearerAuth: [] }],
    parameters: [orgIdHeader],
    request: {
      query: z.object({ uri: s.CtxUriSchema, version: z.number().int().optional() }),
    },
    responses: {
      "200": {
        description: "Artifact + version + content.",
        content: { "application/json": { schema: s.GetArtifactResponseSchema } },
      },
      ...errorResponses,
    },
  });

  r.registerPath({
    method: "put",
    path: "/artifacts",
    summary: "Update an artifact (new version)",
    description: "Bumps head_version with the new content. Optionally honors If-Match: <head_version> for optimistic concurrency.",
    tags: ["Artifacts"],
    security: [{ BearerAuth: [] }],
    parameters: [
      orgIdHeader,
      {
        name: "If-Match",
        in: "header",
        description: "If set, daemon refuses the update unless current head_version equals this value; returns 412 with context.head_version on mismatch.",
        schema: { type: "integer" },
      },
    ],
    request: {
      query: uriQuery,
      body: { content: { "application/json": { schema: s.UpdateArtifactRequestSchema } } },
    },
    responses: {
      "200": {
        description: "Updated; head version bumped.",
        content: { "application/json": { schema: s.UpdateArtifactResponseSchema } },
      },
      ...errorResponses,
    },
  });

  r.registerPath({
    method: "delete",
    path: "/artifacts",
    summary: "Soft-delete an artifact",
    tags: ["Artifacts"],
    security: [{ BearerAuth: [] }],
    parameters: [orgIdHeader],
    request: { query: uriQuery },
    responses: {
      "200": {
        description: "Soft-deleted.",
        content: { "application/json": { schema: s.DeleteArtifactResponseSchema } },
      },
      ...errorResponses,
    },
  });

  r.registerPath({
    method: "get",
    path: "/artifacts/history",
    summary: "List all versions of an artifact",
    tags: ["Artifacts"],
    security: [{ BearerAuth: [] }],
    parameters: [orgIdHeader],
    request: { query: uriQuery },
    responses: {
      "200": {
        description: "Version history, newest first.",
        content: { "application/json": { schema: s.ArtifactHistoryResponseSchema } },
      },
      ...errorResponses,
    },
  });

  r.registerPath({
    method: "get",
    path: "/artifacts/list",
    summary: "Flat list of artifacts",
    tags: ["Artifacts"],
    security: [{ BearerAuth: [] }],
    parameters: [orgIdHeader],
    request: {
      query: z.object({
        domain: z.string().optional(),
        limit: z.number().int().min(1).max(1000).optional(),
      }),
    },
    responses: {
      "200": {
        description: "Artifacts.",
        content: { "application/json": { schema: s.ArtifactListResponseSchema } },
      },
      ...errorResponses,
    },
  });

  r.registerPath({
    method: "get",
    path: "/artifacts/neighborhood",
    summary: "Graph walk from a URI through typed edges",
    description: "BFS up to 3 hops, 256-node cap. Returns nodes (full ArtifactCards) and edges with distance annotations.",
    tags: ["Artifacts"],
    security: [{ BearerAuth: [] }],
    parameters: [orgIdHeader],
    request: {
      query: z.object({
        uri: s.CtxUriSchema,
        hops: z.number().int().min(1).max(3).optional(),
        edge_types: z.string().optional(),
        direction: z.enum(["outbound", "inbound", "both"]).optional(),
      }),
    },
    responses: {
      "200": {
        description: "Subgraph.",
        content: { "application/json": { schema: s.NeighborhoodResponseSchema } },
      },
      ...errorResponses,
    },
  });

  r.registerPath({
    method: "get",
    path: "/artifacts/blob",
    summary: "Download an artifact's raw bytes",
    tags: ["Artifacts"],
    security: [{ BearerAuth: [] }],
    parameters: [orgIdHeader],
    request: {
      query: z.object({ uri: s.CtxUriSchema, version: z.number().int().optional() }),
    },
    responses: {
      "200": {
        description: "Raw bytes; Content-Type is the artifact's MIME type.",
      },
      ...errorResponses,
    },
  });

  r.registerPath({
    method: "post",
    path: "/artifacts/move",
    summary: "Atomically rename an artifact (rewrite URI in artifacts, versions, edges)",
    tags: ["Artifacts"],
    security: [{ BearerAuth: [] }],
    parameters: [orgIdHeader],
    request: {
      body: { content: { "application/json": { schema: s.MoveArtifactRequestSchema } } },
    },
    responses: {
      "200": {
        description: "Moved.",
        content: { "application/json": { schema: s.MoveArtifactResponseSchema } },
      },
      ...errorResponses,
    },
  });

  // ── Search ────────────────────────────────────────────────────────────
  r.registerPath({
    method: "get",
    path: "/search",
    summary: "FTS5 keyword search",
    description: "Weighted across name (4×), headline (3×), first_paragraph (2×), content (1×). Returns ranked hits with snippets.",
    tags: ["Search"],
    security: [{ BearerAuth: [] }],
    parameters: [orgIdHeader],
    request: {
      query: z.object({
        q: z.string(),
        limit: z.number().int().min(1).max(50).optional(),
        dept: z.string().optional(),
        folder: z.string().optional(),
        doc_kind: z.string().optional(),
      }),
    },
    responses: {
      "200": {
        description: "Search hits.",
        content: { "application/json": { schema: s.SearchResponseSchema } },
      },
      ...errorResponses,
    },
  });

  // ── Catalog ───────────────────────────────────────────────────────────
  r.registerPath({
    method: "get",
    path: "/catalog",
    summary: "Workspace catalog — departments + counts + metadata",
    tags: ["Catalog"],
    security: [{ BearerAuth: [] }],
    parameters: [orgIdHeader],
    responses: {
      "200": {
        description: "Catalog.",
        content: { "application/json": { schema: s.WorkspaceCatalogResponseSchema } },
      },
      ...errorResponses,
    },
  });

  r.registerPath({
    method: "get",
    path: "/catalog/stats",
    summary: "Lightweight workspace counts",
    tags: ["Catalog"],
    security: [{ BearerAuth: [] }],
    parameters: [orgIdHeader],
    responses: {
      "200": {
        description: "Stats.",
        content: { "application/json": { schema: s.CatalogStatsResponseSchema } },
      },
      ...errorResponses,
    },
  });

  r.registerPath({
    method: "get",
    path: "/catalog/dept/{dept}",
    summary: "Department catalog",
    tags: ["Catalog"],
    security: [{ BearerAuth: [] }],
    parameters: [
      orgIdHeader,
      { name: "dept", in: "path", required: true, schema: { type: "string" } },
    ],
    responses: {
      "200": {
        description: "Department contents.",
        content: { "application/json": { schema: s.DeptCatalogResponseSchema } },
      },
      ...errorResponses,
    },
  });

  r.registerPath({
    method: "get",
    path: "/catalog/folder/{path}",
    summary: "Folder catalog at arbitrary nesting depth",
    description: "Multi-segment paths supported via wildcard. Returns subfolders + artifacts at that exact level.",
    tags: ["Catalog"],
    security: [{ BearerAuth: [] }],
    parameters: [
      orgIdHeader,
      { name: "path", in: "path", required: true, schema: { type: "string" } },
    ],
    responses: {
      "200": {
        description: "Folder contents.",
        content: { "application/json": { schema: s.FolderCatalogResponseSchema } },
      },
      ...errorResponses,
    },
  });

  // ── Edges ─────────────────────────────────────────────────────────────
  r.registerPath({
    method: "post",
    path: "/edges",
    summary: "Create a typed edge between two artifacts",
    tags: ["Edges"],
    security: [{ BearerAuth: [] }],
    parameters: [orgIdHeader],
    request: {
      body: { content: { "application/json": { schema: s.CreateEdgeRequestSchema } } },
    },
    responses: {
      "201": {
        description: "Edge created.",
        content: { "application/json": { schema: s.CreateEdgeResponseSchema } },
      },
      ...errorResponses,
    },
  });

  r.registerPath({
    method: "get",
    path: "/edges",
    summary: "Query edges by source or target URI",
    tags: ["Edges"],
    security: [{ BearerAuth: [] }],
    parameters: [orgIdHeader],
    request: {
      query: z.object({
        source: s.CtxUriSchema.optional(),
        target: s.CtxUriSchema.optional(),
        type: z.string().optional(),
      }),
    },
    responses: {
      "200": {
        description: "Matching edges.",
        content: { "application/json": { schema: s.EdgeListResponseSchema } },
      },
      ...errorResponses,
    },
  });

  r.registerPath({
    method: "delete",
    path: "/edges",
    summary: "Delete one edge by (source, target, type)",
    tags: ["Edges"],
    security: [{ BearerAuth: [] }],
    parameters: [orgIdHeader],
    request: {
      query: z.object({ source: s.CtxUriSchema, target: s.CtxUriSchema, type: z.string() }),
    },
    responses: {
      "200": okResponse("Edge removed."),
      ...errorResponses,
    },
  });

  r.registerPath({
    method: "get",
    path: "/edges/all",
    summary: "Workspace-wide edge list (paginated)",
    tags: ["Edges"],
    security: [{ BearerAuth: [] }],
    parameters: [orgIdHeader],
    request: {
      query: z.object({
        limit: z.number().int().min(1).max(1000).optional(),
        cursor: z.number().int().optional(),
      }),
    },
    responses: {
      "200": {
        description: "Paginated edges.",
        content: { "application/json": { schema: s.EdgeListAllResponseSchema } },
      },
      ...errorResponses,
    },
  });

  r.registerPath({
    method: "get",
    path: "/edges/neighbors",
    summary: "BFS edge walk from a URI (up to 3 hops)",
    tags: ["Edges"],
    security: [{ BearerAuth: [] }],
    parameters: [orgIdHeader],
    request: {
      query: z.object({
        uri: s.CtxUriSchema,
        hops: z.number().int().min(1).max(3).optional(),
      }),
    },
    responses: {
      "200": {
        description: "Adjacent edges.",
        content: { "application/json": { schema: s.EdgeNeighborsResponseSchema } },
      },
      ...errorResponses,
    },
  });

  // ── Workers / Actors ─────────────────────────────────────────────────
  r.registerPath({
    method: "get",
    path: "/workers",
    summary: "List all actors (humans + agents + operators)",
    tags: ["Workers"],
    security: [{ BearerAuth: [] }],
    parameters: [{ ...orgIdHeader, description: "Optional — filters to actors with grants/provenance on this workspace." }],
    responses: {
      "200": {
        description: "Workers.",
        content: { "application/json": { schema: s.WorkersListResponseSchema } },
      },
    },
  });

  r.registerPath({
    method: "get",
    path: "/operators",
    summary: "List operators (heartbeat-tracked, online state)",
    tags: ["Workers"],
    security: [{ BearerAuth: [] }],
    parameters: [{ ...orgIdHeader, description: "Optional workspace filter." }],
    responses: {
      "200": {
        description: "Operators.",
        content: { "application/json": { schema: s.OperatorsListResponseSchema } },
      },
    },
  });

  r.registerPath({
    method: "get",
    path: "/agents",
    summary: "List agents (with invocation stats)",
    tags: ["Workers"],
    security: [{ BearerAuth: [] }],
    parameters: [{ ...orgIdHeader, description: "Optional workspace filter." }],
    responses: {
      "200": {
        description: "Agents with stats.",
        content: { "application/json": { schema: s.AgentsListResponseSchema } },
      },
    },
  });

  r.registerPath({
    method: "post",
    path: "/actors",
    summary: "Register a new actor",
    tags: ["Actors"],
    security: [{ BearerAuth: [] }],
    request: {
      body: { content: { "application/json": { schema: s.CreateActorRequestSchema } } },
    },
    responses: {
      "201": {
        description: "Actor created.",
        content: { "application/json": { schema: s.ActorSchema } },
      },
      ...errorResponses,
    },
  });

  r.registerPath({
    method: "post",
    path: "/actors/{actor_id}/heartbeat",
    summary: "Operator heartbeat — updates last_seen_at",
    tags: ["Actors"],
    security: [{ BearerAuth: [] }],
    parameters: [{ name: "actor_id", in: "path", required: true, schema: { type: "string" } }],
    responses: {
      "200": {
        description: "Heartbeat recorded.",
        content: { "application/json": { schema: s.HeartbeatResponseSchema } },
      },
      ...errorResponses,
    },
  });

  // ── Provenance ───────────────────────────────────────────────────────
  r.registerPath({
    method: "get",
    path: "/provenance",
    summary: "Query the append-only audit log",
    tags: ["Provenance"],
    security: [{ BearerAuth: [] }],
    parameters: [orgIdHeader],
    request: {
      query: z.object({
        artifact: s.CtxUriSchema.optional(),
        actor: z.string().optional(),
        limit: z.number().int().min(1).max(1000).optional(),
      }),
    },
    responses: {
      "200": {
        description: "Provenance rows, newest first.",
        content: { "application/json": { schema: s.ProvenanceResponseSchema } },
      },
      ...errorResponses,
    },
  });

  // ── Folders metadata ─────────────────────────────────────────────────
  r.registerPath({
    method: "get",
    path: "/folders/metadata",
    summary: "List all folder metadata in the workspace",
    tags: ["Folders"],
    security: [{ BearerAuth: [] }],
    parameters: [orgIdHeader],
    responses: {
      "200": {
        description: "Folder metadata rows.",
        content: { "application/json": { schema: s.FolderMetadataListResponseSchema } },
      },
    },
  });

  r.registerPath({
    method: "get",
    path: "/folders/metadata/{path}",
    summary: "Get one folder's metadata",
    tags: ["Folders"],
    security: [{ BearerAuth: [] }],
    parameters: [
      orgIdHeader,
      { name: "path", in: "path", required: true, schema: { type: "string" } },
    ],
    responses: {
      "200": {
        description: "Folder metadata.",
        content: { "application/json": { schema: s.FolderMetadataGetResponseSchema } },
      },
      ...errorResponses,
    },
  });

  r.registerPath({
    method: "put",
    path: "/folders/metadata/{path}",
    summary: "Upsert folder metadata (owner-only)",
    tags: ["Folders"],
    security: [{ BearerAuth: [] }],
    parameters: [
      orgIdHeader,
      { name: "path", in: "path", required: true, schema: { type: "string" } },
    ],
    request: {
      body: { content: { "application/json": { schema: s.UpsertFolderMetadataRequestSchema } } },
    },
    responses: {
      "200": {
        description: "Upserted.",
        content: { "application/json": { schema: s.FolderMetadataGetResponseSchema } },
      },
      ...errorResponses,
    },
  });

  r.registerPath({
    method: "delete",
    path: "/folders/metadata/{path}",
    summary: "Delete folder metadata (owner-only)",
    tags: ["Folders"],
    security: [{ BearerAuth: [] }],
    parameters: [
      orgIdHeader,
      { name: "path", in: "path", required: true, schema: { type: "string" } },
    ],
    responses: {
      "200": {
        description: "Deleted.",
        content: { "application/json": { schema: s.DeleteFolderMetadataResponseSchema } },
      },
      ...errorResponses,
    },
  });

  // ── Permissions ──────────────────────────────────────────────────────
  r.registerPath({
    method: "post",
    path: "/permissions",
    summary: "Create a grant",
    tags: ["Permissions"],
    security: [{ BearerAuth: [] }],
    request: {
      body: { content: { "application/json": { schema: s.CreateGrantRequestSchema } } },
    },
    responses: {
      "201": {
        description: "Grant created.",
        content: { "application/json": { schema: s.CreateGrantResponseSchema } },
      },
      ...errorResponses,
    },
  });

  r.registerPath({
    method: "get",
    path: "/permissions",
    summary: "List grants",
    tags: ["Permissions"],
    security: [{ BearerAuth: [] }],
    request: {
      query: z.object({
        org_id: z.string().optional(),
        actor_id: z.string().optional(),
        agent_class: z.string().optional(),
        pattern_prefix: z.string().optional(),
      }),
    },
    responses: {
      "200": {
        description: "Matching grants.",
        content: { "application/json": { schema: s.GrantListResponseSchema } },
      },
    },
  });

  r.registerPath({
    method: "delete",
    path: "/permissions/{id}",
    summary: "Revoke a grant",
    tags: ["Permissions"],
    security: [{ BearerAuth: [] }],
    parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
    responses: {
      "200": {
        description: "Revoked.",
        content: { "application/json": { schema: s.RevokeGrantResponseSchema } },
      },
      ...errorResponses,
    },
  });

  r.registerPath({
    method: "get",
    path: "/permissions/effective",
    summary: "Compute effective permissions for an actor in an org",
    tags: ["Permissions"],
    security: [{ BearerAuth: [] }],
    request: {
      query: z.object({
        actor_id: z.string(),
        org_id: z.string(),
        op: s.OperationSchema.optional(),
        limit: z.number().int().optional(),
      }),
    },
    responses: {
      "200": {
        description: "Effective access summary.",
        content: { "application/json": { schema: s.EffectivePermissionsResponseSchema } },
      },
      ...errorResponses,
    },
  });

  r.registerPath({
    method: "get",
    path: "/permissions/explain",
    summary: "Explain a single allow/deny decision",
    tags: ["Permissions"],
    security: [{ BearerAuth: [] }],
    request: {
      query: z.object({
        actor_id: z.string(),
        uri: s.CtxUriSchema,
        op: s.OperationSchema,
      }),
    },
    responses: {
      "200": {
        description: "Allow/deny + grant id.",
        content: { "application/json": { schema: s.ExplainPermissionResponseSchema } },
      },
      ...errorResponses,
    },
  });

  // ── Chat ─────────────────────────────────────────────────────────────
  r.registerPath({
    method: "post",
    path: "/chat",
    summary: "Conversational turn against the workspace's MetisOS agent",
    description: "Claude Haiku 4.5 with prompt caching on the workspace catalog. The agent uses tools to read/write the vault; its writes appear in `writes`.",
    tags: ["Chat"],
    security: [{ BearerAuth: [] }],
    parameters: [orgIdHeader],
    request: {
      body: { content: { "application/json": { schema: s.ChatRequestSchema } } },
    },
    responses: {
      "200": {
        description: "Assistant reply + tool writes + usage.",
        content: { "application/json": { schema: s.ChatResponseSchema } },
      },
      ...errorResponses,
    },
  });

  // ── Subscriptions (SSE) ──────────────────────────────────────────────
  r.registerPath({
    method: "get",
    path: "/subscriptions/stream",
    summary: "SSE stream of workspace change events",
    description: "Server-Sent Events. Each message has `event:`, `id:`, and `data:` (a ChangeEvent JSON object). Heartbeats are sent every 15s as comment lines.",
    tags: ["Subscriptions"],
    security: [{ BearerAuth: [] }],
    parameters: [
      orgIdHeader,
      {
        name: "pattern",
        in: "query",
        description: "Glob pattern on URIs. Empty = workspace-wide.",
        schema: { type: "string" },
      },
    ],
    responses: {
      "200": {
        description: "text/event-stream of ChangeEvent objects.",
        content: {
          "text/event-stream": {
            schema: { $ref: "#/components/schemas/ChangeEvent" },
          },
        },
      },
      ...errorResponses,
    },
  });

  // ── Health ───────────────────────────────────────────────────────────
  r.registerPath({
    method: "get",
    path: "/health",
    summary: "Daemon liveness",
    description: "Public — no auth required.",
    tags: ["Health"],
    responses: {
      "200": {
        description: "OK.",
        content: { "application/json": { schema: s.HealthResponseSchema } },
      },
    },
  });
}
