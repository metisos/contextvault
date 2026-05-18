// Public surface of contextvault-client. Import from "contextvault-client":
//
//   import { CVClient, CVConflictError } from "contextvault-client";
//   import type { Artifact, SearchResponse } from "contextvault-client";
//   import * as schemas from "contextvault-client/schemas";
//   import * as errors from "contextvault-client/errors";
//
// The CLI in src/cli/ also imports from here — humans and AI consume the
// same SDK.

export { CVClient } from "./client.js";
export type { CVClientOptions, FetchLike, RequestOptions, CVRequest } from "./client.js";

export {
  CVError,
  CVAuthError,
  CVForbiddenError,
  CVNotFoundError,
  CVConflictError,
  CVPreconditionFailedError,
  CVValidationError,
  CVServerError,
  CVNetworkError,
  CVSchemaError,
  errorFromStatus,
} from "./errors.js";

export * from "./types.js";

// Resource-module factories — exposed for callers that want to build
// thinner wrappers (e.g. a Server Action that doesn't want the whole client).
export { makeArtifacts, type ArtifactsResource, type CreateArtifactInput, type UpdateArtifactInput, type SaveArtifactInput, type NeighborhoodInput } from "./artifacts.js";
export { makeSearch, type SearchResource, type SearchInput } from "./search.js";
export { makeCatalog, type CatalogResource } from "./catalog.js";
export { makeEdges, type EdgesResource, type CreateEdgeInput, type QueryEdgesInput } from "./edges.js";
export { makeWorkers, type WorkersResource } from "./workers.js";
export { makeProvenance, type ProvenanceResource } from "./provenance.js";
export { makeFolders, type FoldersResource } from "./folders.js";
export { makeActors, type ActorsResource } from "./actors.js";
export { makePermissions, type PermissionsResource } from "./permissions.js";
export { makeSubscriptions, type SubscriptionsResource, type StreamOptions } from "./subscriptions.js";
export { makeChat, type ChatResource } from "./chat.js";
export { makeHealth, type HealthResource } from "./health.js";
export { makeUsc, type UscResource } from "./usc.js";

// Schemas are exported separately under "contextvault-client/schemas" so
// that consumers who only want types pay no Zod runtime cost in their bundle.
