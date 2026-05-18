// Public TypeScript types for the Context Vault wire surface.
// Inferred 1:1 from the Zod schemas in ./schemas.ts — change the
// schema and the type follows automatically.

import { z } from "zod";
import * as s from "./schemas.js";

export type CtxUri = z.infer<typeof s.CtxUriSchema>;
export type IsoDateTime = z.infer<typeof s.IsoDateTimeSchema>;
export type ActorType = z.infer<typeof s.ActorTypeSchema>;
export type Operation = z.infer<typeof s.OperationSchema>;
export type ErrorEnvelope = z.infer<typeof s.ErrorEnvelopeSchema>;

// Artifacts
export type Artifact = z.infer<typeof s.ArtifactSchema>;
export type Version = z.infer<typeof s.VersionSchema>;
export type VersionMinimal = z.infer<typeof s.VersionMinimalSchema>;
export type Metadata = z.infer<typeof s.MetadataSchema>;
export type CreateArtifactRequest = z.infer<typeof s.CreateArtifactRequestSchema>;
export type CreateArtifactResponse = z.infer<typeof s.CreateArtifactResponseSchema>;
export type GetArtifactResponse = z.infer<typeof s.GetArtifactResponseSchema>;
export type UpdateArtifactRequest = z.infer<typeof s.UpdateArtifactRequestSchema>;
export type UpdateArtifactResponse = z.infer<typeof s.UpdateArtifactResponseSchema>;
export type DeleteArtifactResponse = z.infer<typeof s.DeleteArtifactResponseSchema>;
export type ArtifactHistoryResponse = z.infer<typeof s.ArtifactHistoryResponseSchema>;
export type ArtifactListResponse = z.infer<typeof s.ArtifactListResponseSchema>;
export type MoveArtifactRequest = z.infer<typeof s.MoveArtifactRequestSchema>;
export type MoveArtifactResponse = z.infer<typeof s.MoveArtifactResponseSchema>;

// Neighborhood
export type NeighborhoodEdge = z.infer<typeof s.NeighborhoodEdgeSchema>;
export type NeighborhoodNode = z.infer<typeof s.NeighborhoodNodeSchema>;
export type NeighborhoodResponse = z.infer<typeof s.NeighborhoodResponseSchema>;

// Search
export type SearchHit = z.infer<typeof s.SearchHitSchema>;
export type SearchResponse = z.infer<typeof s.SearchResponseSchema>;

// Catalog
export type DepartmentSummary = z.infer<typeof s.DepartmentSummarySchema>;
export type FolderSummary = z.infer<typeof s.FolderSummarySchema>;
export type ArtifactCard = z.infer<typeof s.ArtifactCardSchema>;
export type WorkspaceCatalogResponse = z.infer<typeof s.WorkspaceCatalogResponseSchema>;
export type CatalogStatsResponse = z.infer<typeof s.CatalogStatsResponseSchema>;
export type DeptCatalogResponse = z.infer<typeof s.DeptCatalogResponseSchema>;
export type FolderCatalogResponse = z.infer<typeof s.FolderCatalogResponseSchema>;

// Edges
export type Edge = z.infer<typeof s.EdgeSchema>;
export type CreateEdgeRequest = z.infer<typeof s.CreateEdgeRequestSchema>;
export type CreateEdgeResponse = z.infer<typeof s.CreateEdgeResponseSchema>;
export type EdgeListResponse = z.infer<typeof s.EdgeListResponseSchema>;
export type EdgeListAllResponse = z.infer<typeof s.EdgeListAllResponseSchema>;
export type EdgeNeighborsResponse = z.infer<typeof s.EdgeNeighborsResponseSchema>;

// Workers / Actors
export type Actor = z.infer<typeof s.ActorSchema>;
export type Worker = z.infer<typeof s.WorkerSchema>;
export type AgentWorker = z.infer<typeof s.AgentWorkerSchema>;
export type WorkersListResponse = z.infer<typeof s.WorkersListResponseSchema>;
export type OperatorsListResponse = z.infer<typeof s.OperatorsListResponseSchema>;
export type AgentsListResponse = z.infer<typeof s.AgentsListResponseSchema>;
export type CreateActorRequest = z.infer<typeof s.CreateActorRequestSchema>;
export type HeartbeatResponse = z.infer<typeof s.HeartbeatResponseSchema>;

// Provenance
export type ProvenanceRow = z.infer<typeof s.ProvenanceRowSchema>;
export type ProvenanceResponse = z.infer<typeof s.ProvenanceResponseSchema>;

// Folders metadata
export type FolderMetadata = z.infer<typeof s.FolderMetadataSchema>;
export type FolderMetadataListResponse = z.infer<typeof s.FolderMetadataListResponseSchema>;
export type FolderMetadataGetResponse = z.infer<typeof s.FolderMetadataGetResponseSchema>;
export type UpsertFolderMetadataRequest = z.infer<typeof s.UpsertFolderMetadataRequestSchema>;
export type DeleteFolderMetadataResponse = z.infer<typeof s.DeleteFolderMetadataResponseSchema>;

// Permissions / Grants
export type Grant = z.infer<typeof s.GrantSchema>;
export type GrantListResponse = z.infer<typeof s.GrantListResponseSchema>;
export type CreateGrantRequest = z.infer<typeof s.CreateGrantRequestSchema>;
export type CreateGrantResponse = z.infer<typeof s.CreateGrantResponseSchema>;
export type RevokeGrantResponse = z.infer<typeof s.RevokeGrantResponseSchema>;
export type EffectivePermissionsResponse = z.infer<typeof s.EffectivePermissionsResponseSchema>;
export type ExplainPermissionResponse = z.infer<typeof s.ExplainPermissionResponseSchema>;

// Chat
export type ChatMessage = z.infer<typeof s.ChatMessageSchema>;
export type ChatRequest = z.infer<typeof s.ChatRequestSchema>;
export type ChatWrite = z.infer<typeof s.ChatWriteSchema>;
export type ChatUsage = z.infer<typeof s.ChatUsageSchema>;
export type ChatResponse = z.infer<typeof s.ChatResponseSchema>;

// Subscriptions
export type ChangeEventType = z.infer<typeof s.ChangeEventTypeSchema>;
export type ChangeEvent = z.infer<typeof s.ChangeEventSchema>;

// Health
export type HealthResponse = z.infer<typeof s.HealthResponseSchema>;

// USC protocol — SPEC v1.0.0
export type UscTier = z.infer<typeof s.UscTierSchema>;
export type UscSpatial = z.infer<typeof s.UscSpatialSchema>;
export type UscTemporal = z.infer<typeof s.UscTemporalSchema>;
export type UscProvenance = z.infer<typeof s.UscProvenanceSchema>;
export type UscPrimitiveBlock = z.infer<typeof s.UscPrimitiveBlockSchema>;
export type UscQuery = z.infer<typeof s.UscQuerySchema>;
export type UscHit = z.infer<typeof s.UscHitSchema>;
export type UscQueryResponse = z.infer<typeof s.UscQueryResponseSchema>;
export type UscPlatformInfo = z.infer<typeof s.UscPlatformInfoSchema>;
