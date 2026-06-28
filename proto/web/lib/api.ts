"use client";

// Browser-side daemon client. Two transport paths under one set of exports:
//
//   1. Daemon routes (`/api/cv/*`) — routed through the typed CVClient SDK
//      from `contextvault-client`. Single source of truth for wire shapes;
//      bug fixes like cv_push upsert auto-apply here.
//   2. Next.js admin/auth routes (`/api/orgs`, `/api/orgs/{id}/members`, …)
//      — plain fetch against the local Next.js server (no daemon hop).
//
// ApiError preserves its old shape so existing `instanceof ApiError`
// branches and the `error.status` / `error.code` reads keep working.

import { auth } from "@/lib/firebase";
import { CVClient, CVError } from "contextvault-client";
import type {
  AgentCapabilities,
  AgentPermissions,
  ApiKey,
  ApiKeyGrant,
  Artifact,
  Edge,
  Grant,
  Invite,
  Member,
  MemberRole,
  Org,
  ProvenanceRow,
  Version,
  Worker,
} from "@/lib/types";

async function getToken(): Promise<string> {
  if (!auth?.currentUser) throw new Error("not_authenticated");
  return auth.currentUser.getIdToken();
}

/** Build a fresh CVClient with the current Firebase ID token. Construction
 *  is cheap; we rebuild per call so token refresh is automatic. */
async function getSdkClient(orgId?: string): Promise<CVClient> {
  const token = await getToken();
  return new CVClient({
    baseUrl: "/api/cv",
    token,
    workspaceId: orgId,
  });
}

/** Translate a CVError thrown by the SDK into the ApiError shape consumer
 *  code already catches. */
function translateError(e: unknown): ApiError {
  if (e instanceof CVError) {
    return new ApiError(e.status, e.code, e.response ?? e.reason);
  }
  if (e instanceof Error) {
    return new ApiError(0, "transport_error", e.message);
  }
  return new ApiError(0, "unknown_error", String(e));
}

/** Wrap an SDK call so it throws ApiError instead of CVError. Used by every
 *  daemon-backed export below. */
async function runSdk<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    throw translateError(e);
  }
}

export class ApiError extends Error {
  constructor(public status: number, public code: string, public detail?: unknown) {
    super(`${status} ${code}`);
    this.name = "ApiError";
  }
}

// ---- Orgs (Firestore-backed Next.js routes, no daemon hop) ----
export const orgs = {
  list: () => fetchSelf<{ orgs: Org[] }>("/api/orgs"),
  create: (body: { name: string; description?: string }) =>
    fetchSelf<{ org: Org }>("/api/orgs", { method: "POST", body }),
  get: (orgId: string) => fetchSelf<{ org: Org }>(`/api/orgs/${encodeURIComponent(orgId)}`),
  update: (
    orgId: string,
    body: {
      name?: string;
      description?: string;
      aboutMission?: string;
      voiceConventions?: string;
      glossary?: string;
      extraMarkdown?: string;
    },
  ) =>
    fetchSelf<{ org: Org }>(`/api/orgs/${encodeURIComponent(orgId)}`, {
      method: "PATCH",
      body,
    }),
};

async function fetchSelf<T>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  const token = await getToken();
  const res = await fetch(path, {
    method: init.method || "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  if (!res.ok) {
    let detail: unknown;
    try { detail = await res.json(); } catch { /* ignore */ }
    throw new ApiError(res.status, (detail as { error?: string })?.error || `http_${res.status}`, detail);
  }
  return res.json() as Promise<T>;
}

// ---- Daemon-backed endpoints (via CVClient) ----

// ---- Agent permissions (daemon-backed) ----
export const agentPermissions = {
  get: (orgId: string, actorId: string) =>
    runSdk(async () => {
      const sdk = await getSdkClient(orgId);
      return sdk.request<AgentPermissions>({
        method: "GET",
        path: `/agent-permissions/${encodeURIComponent(actorId)}`,
      });
    }),
  update: (
    orgId: string,
    actorId: string,
    body: { capabilities: AgentCapabilities; pattern?: string },
  ) =>
    runSdk(async () => {
      const sdk = await getSdkClient(orgId);
      return sdk.request<AgentPermissions>({
        method: "PATCH",
        path: `/agent-permissions/${encodeURIComponent(actorId)}`,
        body,
      });
    }),
};

export const artifacts = {
  list: (orgId: string, opts: { domain?: string; limit?: number } = {}) =>
    runSdk(async () => {
      const sdk = await getSdkClient(orgId);
      const list = await sdk.artifacts.list({ domain: opts.domain, limit: opts.limit });
      return { artifacts: list as unknown as Artifact[] };
    }),
  get: (orgId: string, uri: string, version?: number) =>
    runSdk(async () => {
      const sdk = await getSdkClient(orgId);
      const r = await sdk.artifacts.get(uri, { version });
      return r as unknown as {
        artifact: Artifact;
        version: Version;
        content: string;
        extracted: boolean;
      };
    }),
  create: (
    orgId: string,
    body: { uri: string; name: string; content_type: string; content?: string; content_b64?: string; summary?: string },
  ) =>
    runSdk(async () => {
      const sdk = await getSdkClient(orgId);
      const r = await sdk.artifacts.create(body);
      return { artifact: r.artifact as unknown as Artifact, version: r.version };
    }),
  update: (orgId: string, uri: string, body: { content: string; summary?: string }) =>
    runSdk(async () => {
      const sdk = await getSdkClient(orgId);
      return sdk.artifacts.update(uri, body);
    }),
  remove: (orgId: string, uri: string) =>
    runSdk(async () => {
      const sdk = await getSdkClient(orgId);
      return sdk.artifacts.remove(uri);
    }),
  move: (orgId: string, from_uri: string, to_uri: string) =>
    runSdk(async () => {
      const sdk = await getSdkClient(orgId);
      return sdk.artifacts.move(from_uri, to_uri);
    }),
  history: (orgId: string, uri: string) =>
    runSdk(async () => {
      const sdk = await getSdkClient(orgId);
      const r = await sdk.artifacts.history(uri);
      return { uri: r.uri, versions: r.versions as unknown as Version[] };
    }),
  // Returns a Blob URL the browser can use directly in <img>, <embed>, etc.
  // Caller must URL.revokeObjectURL() when done. Bypasses the SDK because
  // we want the raw Blob (not parsed JSON).
  blobUrl: async (orgId: string, uri: string): Promise<{ url: string; contentType: string; size: number }> => {
    const token = await getToken();
    const qs = new URLSearchParams({ uri });
    const res = await fetch(`/api/cv/artifacts/blob?${qs.toString()}`, {
      headers: { Authorization: `Bearer ${token}`, "X-Org-Id": orgId },
    });
    if (!res.ok) {
      let detail: unknown;
      try { detail = await res.json(); } catch { /* ignore */ }
      throw new ApiError(res.status, (detail as { error?: string })?.error || `http_${res.status}`, detail);
    }
    const blob = await res.blob();
    return {
      url: URL.createObjectURL(blob),
      contentType: res.headers.get("content-type") || blob.type || "application/octet-stream",
      size: blob.size,
    };
  },
};

export const edges = {
  all: (orgId: string, opts: { limit?: number; cursor?: number } = {}) =>
    runSdk(async () => {
      const sdk = await getSdkClient(orgId);
      const r = await sdk.edges.listAll(opts);
      return { edges: r.edges as unknown as Edge[], next_cursor: r.next_cursor };
    }),
  forSource: (orgId: string, source: string, type?: string) =>
    runSdk(async () => {
      const sdk = await getSdkClient(orgId);
      const list = await sdk.edges.query({ source, type });
      return { edges: list as unknown as Edge[] };
    }),
  forTarget: (orgId: string, target: string, type?: string) =>
    runSdk(async () => {
      const sdk = await getSdkClient(orgId);
      const list = await sdk.edges.query({ target, type });
      return { edges: list as unknown as Edge[] };
    }),
  create: (orgId: string, body: { source_uri: string; target_uri: string; edge_type: string; summary?: string }) =>
    runSdk(async () => {
      const sdk = await getSdkClient(orgId);
      const r = await sdk.edges.create(body);
      return { edge: r.edge as unknown as Edge };
    }),
  remove: (orgId: string, source: string, target: string, type: string) =>
    runSdk(async () => {
      const sdk = await getSdkClient(orgId);
      const r = await sdk.edges.remove(source, target, type);
      return { removed: r.removed };
    }),
};

export const provenance = {
  list: (orgId: string, opts: { limit?: number } = {}) =>
    runSdk(async () => {
      const sdk = await getSdkClient(orgId);
      const rows = await sdk.provenance.query({ limit: opts.limit });
      return { provenance: rows as unknown as ProvenanceRow[] };
    }),
  forUri: (orgId: string, uri: string) =>
    runSdk(async () => {
      const sdk = await getSdkClient(orgId);
      const rows = await sdk.provenance.forUri(uri);
      return { provenance: rows as unknown as ProvenanceRow[] };
    }),
};

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  ts?: string;
  writes?: Array<{ tool: string; ok: boolean; uri?: string; detail?: unknown }>;
  error?: string;
}

export interface ChatReply {
  reply: string;
  context_artifacts: number;
  context_edges: number;
  model: string;
  writes: Array<{ tool: string; ok: boolean; uri?: string; detail?: unknown }>;
  usage?: {
    input_tokens: number;
    output_tokens: number;
    cache_read_input_tokens: number;
    cache_creation_input_tokens: number;
  };
}

export const chat = {
  send: (orgId: string, messages: Array<{ role: "user" | "assistant"; content: string }>) =>
    runSdk(async () => {
      const sdk = await getSdkClient(orgId);
      return sdk.chat.send(messages) as unknown as Promise<ChatReply>;
    }),
  history: {
    get: (orgId: string) =>
      fetchSelf<{ messages: ChatMessage[] }>(`/api/chat/history?org_id=${encodeURIComponent(orgId)}`),
    put: (orgId: string, messages: ChatMessage[]) =>
      fetchSelf<{ ok: boolean; count: number }>(
        `/api/chat/history?org_id=${encodeURIComponent(orgId)}`,
        { method: "PUT", body: { messages } },
      ),
    clear: (orgId: string) =>
      fetchSelf<{ ok: boolean }>(`/api/chat/history?org_id=${encodeURIComponent(orgId)}`, {
        method: "DELETE",
      }),
  },
};

// Folder metadata (per-folder description + owner)
export interface FolderMetadata {
  org_id: string;
  folder_path: string;
  description: string | null;
  owner_actor: string | null;
  created_at: string;
  updated_at: string;
}

export const folders = {
  list: (orgId: string) =>
    runSdk(async () => {
      const sdk = await getSdkClient(orgId);
      const list = await sdk.folders.list();
      return { folders: list as unknown as FolderMetadata[] };
    }),
  get: (orgId: string, path: string) =>
    runSdk(async () => {
      const sdk = await getSdkClient(orgId);
      const folder = await sdk.folders.get(path);
      return { folder: folder as unknown as FolderMetadata };
    }),
  upsert: (
    orgId: string,
    path: string,
    body: { description?: string; owner_actor?: string | null },
  ) =>
    runSdk(async () => {
      const sdk = await getSdkClient(orgId);
      const folder = await sdk.folders.upsert(path, body);
      return { folder: folder as unknown as FolderMetadata };
    }),
  remove: (orgId: string, path: string) =>
    runSdk(async () => {
      const sdk = await getSdkClient(orgId);
      return sdk.folders.remove(path);
    }),
};

// Hierarchical catalog (workspace → dept → folder)
export interface CatalogArtifactCard {
  uri: string;
  name: string;
  headline: string | null;
  first_paragraph: string | null;
  doc_kind: string;
  word_count: number | null;
  content_type: string;
  head_version: number;
  byte_count: number;
  created_at: string;
  updated_at: string;
  edges: {
    outbound: Array<{ type: string; target_uri: string }>;
    inbound: Array<{ type: string; source_uri: string }>;
  };
}

export const catalog = {
  workspace: (orgId: string) =>
    runSdk(async () => {
      const sdk = await getSdkClient(orgId);
      const r = await sdk.catalog.workspace();
      return r as unknown as {
        org_id: string;
        generated_at: string;
        workspace: { name: string; description?: string };
        artifact_count: number;
        edge_count: number;
        departments: Array<{ name: string; description?: string; artifact_count: number; folder_count: number }>;
      };
    }),
  dept: (orgId: string, dept: string) =>
    runSdk(async () => {
      const sdk = await getSdkClient(orgId);
      const r = await sdk.catalog.dept(dept);
      return r as unknown as {
        org_id: string;
        dept: string;
        generated_at: string;
        metadata: { description?: string; owner_actor?: string; artifact_count: number; folder_count: number };
        folders: Array<{ path: string; name: string; description?: string; artifact_count: number; subfolder_count: number }>;
        artifacts: CatalogArtifactCard[];
      };
    }),
  folder: (orgId: string, path: string) =>
    runSdk(async () => {
      const sdk = await getSdkClient(orgId);
      const r = await sdk.catalog.folder(path);
      return r as unknown as {
        org_id: string;
        folder_path: string;
        generated_at: string;
        metadata: { description?: string; owner_actor?: string; artifact_count: number; direct_artifact_count: number };
        subfolders: Array<{ path: string; name: string; description?: string; artifact_count: number }>;
        artifacts: CatalogArtifactCard[];
      };
    }),
};

// Permissions (the daemon's /permissions route is auth-only, NOT org-scoped, so
// we pass org_id as a query param rather than X-Org-Id header)
export interface EffectiveAccess {
  actor_id: string;
  org_id: string;
  op: "read" | "write";
  total_artifacts: number;
  matched: number;
  sample: Array<{ uri: string; name: string }>;
}

export const permissions = {
  list: (orgId: string, opts: { actor_id?: string; pattern_prefix?: string } = {}) =>
    runSdk(async () => {
      const sdk = await getSdkClient(orgId);
      const grants = await sdk.permissions.list({
        org_id: orgId,
        actor_id: opts.actor_id,
        pattern_prefix: opts.pattern_prefix,
      });
      return { grants: grants as unknown as Grant[] };
    }),
  create: (
    orgId: string,
    body: {
      actor_id?: string | null;
      agent_class?: string | null;
      artifact_pattern: string;
      operations: string[];
    },
  ) =>
    runSdk(async () => {
      const sdk = await getSdkClient(orgId);
      const ops = body.operations as Array<"read" | "write">;
      return sdk.permissions.create({
        artifact_pattern: body.artifact_pattern,
        operations: ops,
        actor_id: body.actor_id ?? undefined,
        agent_class: body.agent_class ?? undefined,
        org_id: orgId,
      });
    }),
  remove: (id: number) =>
    runSdk(async () => {
      const sdk = await getSdkClient();
      return sdk.permissions.revoke(id);
    }),
  effective: (orgId: string, actorId: string, op: "read" | "write" = "read") =>
    runSdk(async () => {
      const sdk = await getSdkClient();
      return sdk.permissions.effective({ actor_id: actorId, org_id: orgId, op }) as unknown as Promise<EffectiveAccess>;
    }),
  explain: (actorId: string, uri: string, op: string) =>
    runSdk(async () => {
      const sdk = await getSdkClient();
      return sdk.permissions.explain({ actor_id: actorId, uri, op: op as "read" | "write" });
    }),
};

export const workers = {
  list: (orgId: string) =>
    runSdk(async () => {
      const sdk = await getSdkClient(orgId);
      const list = await sdk.workers.list();
      return { workers: list as unknown as Worker[] };
    }),
  operators: (orgId: string) =>
    runSdk(async () => {
      const sdk = await getSdkClient(orgId);
      const list = await sdk.workers.operators();
      return { operators: list as unknown as Worker[] };
    }),
  agents: (orgId: string) =>
    runSdk(async () => {
      const sdk = await getSdkClient(orgId);
      const list = await sdk.workers.agents();
      return {
        agents: list as unknown as Array<
          Worker & { invocations_24h: number; ok_24h: number; avg_latency_ms: number | null }
        >,
      };
    }),
};

// ---- Members (Next.js routes; Firestore-backed) ----

export const members = {
  list: (orgId: string) =>
    fetchSelf<{ members: Member[] }>(
      `/api/orgs/${encodeURIComponent(orgId)}/members`,
    ),
  add: (
    orgId: string,
    body: { uid: string; email?: string; display_name?: string; role?: MemberRole },
  ) =>
    fetchSelf<{ ok: true }>(
      `/api/orgs/${encodeURIComponent(orgId)}/members`,
      { method: "POST", body },
    ),
  setRole: (orgId: string, uid: string, role: MemberRole) =>
    fetchSelf<{ ok: true }>(
      `/api/orgs/${encodeURIComponent(orgId)}/members/${encodeURIComponent(uid)}`,
      { method: "PATCH", body: { role } },
    ),
  remove: (orgId: string, uid: string) =>
    fetchSelf<{ ok: true }>(
      `/api/orgs/${encodeURIComponent(orgId)}/members/${encodeURIComponent(uid)}`,
      { method: "DELETE" },
    ),
};

// ---- Invites (Next.js routes; Firestore-backed) ----

export const invites = {
  list: (orgId: string) =>
    fetchSelf<{ invites: Invite[] }>(
      `/api/orgs/${encodeURIComponent(orgId)}/invites`,
    ),
  create: (orgId: string, body: { email: string; role?: MemberRole }) =>
    fetchSelf<{ invite: Invite }>(
      `/api/orgs/${encodeURIComponent(orgId)}/invites`,
      { method: "POST", body },
    ),
  revoke: (orgId: string, token: string) =>
    fetchSelf<{ ok: true }>(
      `/api/orgs/${encodeURIComponent(orgId)}/invites/${encodeURIComponent(token)}`,
      { method: "DELETE" },
    ),
  preview: (token: string) =>
    fetchSelf<{
      invite: Invite;
      org: { id: string; name: string; description?: string };
      inviter?: { display_name?: string; email?: string };
    }>(`/api/invites/${encodeURIComponent(token)}`),
  accept: (token: string) =>
    fetchSelf<{ ok: true; orgId: string }>(`/api/invites/accept`, {
      method: "POST",
      body: { token },
    }),
};

// ---- API keys (Next.js routes; for headless agents/operators) ----

export const apiKeys = {
  list: (orgId: string) =>
    fetchSelf<{ apiKeys: ApiKey[] }>(
      `/api/orgs/${encodeURIComponent(orgId)}/api-keys`,
    ),
  create: (
    orgId: string,
    body: {
      name: string;
      actor_id: string;
      member_type: "agent" | "operator";
      grants: ApiKeyGrant[];
      expires_at?: string;
      /** Where this key was minted. Dashboard callers omit; defaults to
       * "dashboard" server-side. MetisOS-side / CLI / self-host callers
       * stamp their own. */
      source?: "dashboard" | "cli" | "metisos" | "self-host";
    },
  ) =>
    fetchSelf<{ apiKey: ApiKey; raw_token: string }>(
      `/api/orgs/${encodeURIComponent(orgId)}/api-keys`,
      { method: "POST", body },
    ),
  revoke: (orgId: string, keyId: string) =>
    fetchSelf<{ ok: true }>(
      `/api/orgs/${encodeURIComponent(orgId)}/api-keys/${encodeURIComponent(keyId)}`,
      { method: "PATCH" },
    ),
  delete: (orgId: string, keyId: string) =>
    fetchSelf<{ ok: true }>(
      `/api/orgs/${encodeURIComponent(orgId)}/api-keys/${encodeURIComponent(keyId)}`,
      { method: "DELETE" },
    ),
};

// ---- Connectors (Next.js routes; per-org Arcade.dev OAuth) ----

export type ConnectorType = "google_drive";

export interface OrgConnector {
  type: ConnectorType;
  arcadeUserId: string;
  connectedBy: string;
  connectedByName?: string;
  status: "connected" | "expired" | "pending";
  connectedAt: string;
}

export interface ArcadeAuthInit {
  authUrl?: string;
  authId?: string;
  arcadeUserId: string;
  alreadyAuthorized?: boolean;
}

export const connectors = {
  list: (orgId: string) =>
    fetchSelf<{ connectors: OrgConnector[] }>(
      `/api/orgs/${encodeURIComponent(orgId)}/connectors`,
    ),
  initAuth: (orgId: string, type: ConnectorType) =>
    fetchSelf<ArcadeAuthInit>(
      `/api/orgs/${encodeURIComponent(orgId)}/connectors/${type}/auth`,
    ),
  pollAuth: (orgId: string, type: ConnectorType, authId: string) =>
    fetchSelf<{ status: "completed" | "pending" | "failed" }>(
      `/api/orgs/${encodeURIComponent(orgId)}/connectors/${type}/status?authId=${encodeURIComponent(authId)}`,
    ),
  disconnect: (orgId: string, type: ConnectorType) =>
    fetchSelf<{ ok: true }>(
      `/api/orgs/${encodeURIComponent(orgId)}/connectors/${type}`,
      { method: "DELETE" },
    ),
};

// ---- Drive import ----

export interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  parents?: string[];
  size?: number | string;
  modifiedTime?: string;
  webViewLink?: string;
  isFolder?: boolean;
}

export interface ImportFileSpec {
  source_id: string;
  name: string;
  mime_type: string;
  rel_path: string;
}

export type FileStatus = "pending" | "running" | "done" | "skipped" | "failed";

export interface ImportFileResult {
  source_id: string;
  rel_path: string;
  status: FileStatus;
  uri?: string;
  error?: string;
  byte_count?: number;
}

export interface ImportJob {
  id: string;
  org_id: string;
  source: ConnectorType;
  arcade_user_id: string;
  destination_root: string;
  status: "pending" | "running" | "done" | "failed";
  total: number;
  done: number;
  failed: number;
  skipped: number;
  files: ImportFileResult[];
  started_at: string;
  finished_at?: string;
  error?: string;
}

export const importDrive = {
  list: (orgId: string, folderId?: string) => {
    const q = folderId ? `?folderId=${encodeURIComponent(folderId)}` : "";
    return fetchSelf<{ files: DriveFile[] }>(
      `/api/orgs/${encodeURIComponent(orgId)}/import/drive/list${q}`,
    );
  },
  pickerUrl: (orgId: string) =>
    fetchSelf<{ url: string; instructions?: string }>(
      `/api/orgs/${encodeURIComponent(orgId)}/import/drive/picker`,
    ),
  start: (
    orgId: string,
    body: { destinationRoot: string; files: ImportFileSpec[] },
  ) =>
    fetchSelf<{ jobId: string }>(
      `/api/orgs/${encodeURIComponent(orgId)}/import/drive/start`,
      { method: "POST", body },
    ),
  job: (orgId: string, jobId: string) =>
    fetchSelf<{ job: ImportJob }>(
      `/api/orgs/${encodeURIComponent(orgId)}/import/jobs/${encodeURIComponent(jobId)}`,
    ),
};
