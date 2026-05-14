// Artifacts resource — every operation against an individual artifact.
//
// `save(uri, content)` is the upsert convenience: tries POST first, falls
// back to PUT on 409 conflict. This is what fixes the "DO can't edit"
// failure mode that started the resilience plan.

import type { CVRequest } from "./client.js";
import * as s from "./schemas.js";
import type {
  Artifact,
  ArtifactHistoryResponse,
  ArtifactListResponse,
  CreateArtifactResponse,
  DeleteArtifactResponse,
  GetArtifactResponse,
  MoveArtifactResponse,
  NeighborhoodResponse,
  UpdateArtifactResponse,
} from "./types.js";
import { CVConflictError } from "./errors.js";

export interface CreateArtifactInput {
  uri: string;
  name: string;
  content_type: string;
  content?: string;
  content_b64?: string;
  summary?: string;
  workspaceId?: string;
  /** Idempotency-Key header. Lets safe retries dedupe — see daemon's idempotency middleware. */
  idempotencyKey?: string;
}

export interface UpdateArtifactInput {
  content: string;
  summary?: string;
  /** Send an If-Match header with this head_version. Daemon returns 412 if mismatched. */
  ifMatch?: number;
  workspaceId?: string;
  /** Idempotency-Key header — see daemon's idempotency middleware. */
  idempotencyKey?: string;
}

export interface SaveArtifactInput {
  /** Override name (only used on create). Defaults to URI's last segment. */
  name?: string;
  /** Override content type (only used on create). Defaults to text/markdown. */
  content_type?: string;
  /** Optional version-history summary. */
  summary?: string;
  workspaceId?: string;
  /** Idempotency-Key header — applied to both the POST and the PUT fallback. */
  idempotencyKey?: string;
}

/** Build the Idempotency-Key header object, or undefined if no key was given. */
function idemHeader(key?: string): Record<string, string> | undefined {
  return key ? { "Idempotency-Key": key } : undefined;
}

export interface NeighborhoodInput {
  hops?: 1 | 2 | 3;
  edgeTypes?: string[];
  direction?: "outbound" | "inbound" | "both";
  workspaceId?: string;
}

export function makeArtifacts(request: CVRequest) {
  return {
    /** Fetch the head version (or a specific version) of an artifact + its body. */
    async get(uri: string, opts?: { version?: number; workspaceId?: string }): Promise<GetArtifactResponse> {
      return request<GetArtifactResponse>({
        method: "GET",
        path: "/artifacts",
        query: { uri, version: opts?.version },
        workspaceId: opts?.workspaceId,
        responseSchema: s.GetArtifactResponseSchema,
      });
    },

    /** Create a NEW artifact. Throws CVConflictError if the URI already exists —
     *  use `save()` if you want upsert semantics. */
    async create(input: CreateArtifactInput): Promise<CreateArtifactResponse> {
      const { workspaceId, idempotencyKey, ...body } = input;
      return request<CreateArtifactResponse>({
        method: "POST",
        path: "/artifacts",
        body,
        headers: idemHeader(idempotencyKey),
        workspaceId,
        responseSchema: s.CreateArtifactResponseSchema,
      });
    },

    /** UPDATE an existing artifact — bumps head_version. Throws 404 if the
     *  URI doesn't exist (use `save()` for upsert). */
    async update(uri: string, input: UpdateArtifactInput): Promise<UpdateArtifactResponse> {
      const { workspaceId, ifMatch, idempotencyKey, ...body } = input;
      const headers: Record<string, string> = {};
      if (ifMatch !== undefined) headers["If-Match"] = String(ifMatch);
      if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
      return request<UpdateArtifactResponse>({
        method: "PUT",
        path: "/artifacts",
        query: { uri },
        body,
        headers: Object.keys(headers).length > 0 ? headers : undefined,
        workspaceId,
        responseSchema: s.UpdateArtifactResponseSchema,
      });
    },

    /** UPSERT — create if absent, update if present.
     *
     *  Implementation: POST first; if the daemon returns 409 "artifact
     *  already exists," fall back to PUT with the same content. This is the
     *  same fix shipped in agentpattern's cv_push, but now any consumer of
     *  the SDK gets it for free.
     *
     *  Returns the create response on first save, the update response on
     *  subsequent saves — discriminated by the presence of `previous_version`. */
    async save(
      uri: string,
      content: string,
      input?: SaveArtifactInput,
    ): Promise<CreateArtifactResponse | UpdateArtifactResponse> {
      const inferredName =
        input?.name ??
        decodeURIComponent(uri.split("/").filter(Boolean).pop() || "artifact");
      try {
        return await this.create({
          uri,
          name: inferredName,
          content_type: input?.content_type ?? "text/markdown",
          content,
          summary: input?.summary,
          workspaceId: input?.workspaceId,
          idempotencyKey: input?.idempotencyKey,
        });
      } catch (e) {
        if (e instanceof CVConflictError && e.reason.includes("already exists")) {
          return await this.update(uri, {
            content,
            summary: input?.summary,
            workspaceId: input?.workspaceId,
            idempotencyKey: input?.idempotencyKey,
          });
        }
        throw e;
      }
    },

    /** Soft-delete. Sets deleted_at; recoverable directly in SQLite. */
    async remove(uri: string, opts?: { workspaceId?: string; idempotencyKey?: string }): Promise<DeleteArtifactResponse> {
      return request<DeleteArtifactResponse>({
        method: "DELETE",
        path: "/artifacts",
        query: { uri },
        headers: idemHeader(opts?.idempotencyKey),
        workspaceId: opts?.workspaceId,
      });
    },

    /** Atomically rewrite the URI in artifacts, versions, edges. Provenance
     *  rows stay on the old URI but a move_out/move_in pair delineates the
     *  boundary. */
    async move(fromUri: string, toUri: string, opts?: { workspaceId?: string; idempotencyKey?: string }): Promise<MoveArtifactResponse> {
      return request<MoveArtifactResponse>({
        method: "POST",
        path: "/artifacts/move",
        body: { from_uri: fromUri, to_uri: toUri },
        headers: idemHeader(opts?.idempotencyKey),
        workspaceId: opts?.workspaceId,
        responseSchema: s.MoveArtifactResponseSchema,
      });
    },

    /** All versions of an artifact, newest first. */
    async history(uri: string, opts?: { workspaceId?: string }): Promise<ArtifactHistoryResponse> {
      return request<ArtifactHistoryResponse>({
        method: "GET",
        path: "/artifacts/history",
        query: { uri },
        workspaceId: opts?.workspaceId,
        responseSchema: s.ArtifactHistoryResponseSchema,
      });
    },

    /** Flat list of artifacts under a workspace (or one domain/dept). */
    async list(opts?: { domain?: string; limit?: number; workspaceId?: string }): Promise<Artifact[]> {
      const res = await request<ArtifactListResponse>({
        method: "GET",
        path: "/artifacts/list",
        query: { domain: opts?.domain, limit: opts?.limit },
        workspaceId: opts?.workspaceId,
        responseSchema: s.ArtifactListResponseSchema,
      });
      return res.artifacts;
    },

    /** Graph walk from an origin URI through typed edges, up to 3 hops, 256 nodes. */
    async neighborhood(uri: string, opts?: NeighborhoodInput): Promise<NeighborhoodResponse> {
      return request<NeighborhoodResponse>({
        method: "GET",
        path: "/artifacts/neighborhood",
        query: {
          uri,
          hops: opts?.hops,
          edge_types: opts?.edgeTypes?.join(","),
          direction: opts?.direction,
        },
        workspaceId: opts?.workspaceId,
        responseSchema: s.NeighborhoodResponseSchema,
      });
    },

    /** Raw bytes — for binary artifacts (PDF, docx, images). Returns the
     *  Response so the caller can stream it; Content-Type is set by the daemon. */
    async blob(uri: string, opts?: { version?: number; workspaceId?: string }): Promise<Response> {
      return request<Response>({
        method: "GET",
        path: "/artifacts/blob",
        query: { uri, version: opts?.version },
        workspaceId: opts?.workspaceId,
        raw: true,
      });
    },
  };
}

export type ArtifactsResource = ReturnType<typeof makeArtifacts>;
