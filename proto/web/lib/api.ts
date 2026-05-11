"use client";

// Browser-side daemon client. Hits /api/cv/* routes on this Next.js server,
// which proxy to the daemon at DAEMON_URL with the user's bearer token and
// org_id. Never talks to localhost:7777 directly.

import { auth } from "@/lib/firebase";
import type {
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

async function call<T>(
  method: string,
  path: string,
  init: { orgId?: string; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  const token = await getToken();
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  };
  if (init.orgId) headers["X-Org-Id"] = init.orgId;
  if (init.body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(`/api/cv${path}`, {
    method,
    headers,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    signal: init.signal,
  });
  if (!res.ok) {
    let detail: unknown;
    try { detail = await res.json(); } catch { /* ignore */ }
    const err = new ApiError(res.status, (detail as { error?: string })?.error || `http_${res.status}`, detail);
    throw err;
  }
  return res.json() as Promise<T>;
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

// ---- Daemon-backed endpoints ----
export const artifacts = {
  list: (orgId: string, opts: { domain?: string; limit?: number } = {}) => {
    const qs = new URLSearchParams();
    if (opts.domain) qs.set("domain", opts.domain);
    if (opts.limit) qs.set("limit", String(opts.limit));
    const q = qs.toString();
    return call<{ artifacts: Artifact[] }>("GET", `/artifacts/list${q ? `?${q}` : ""}`, { orgId });
  },
  get: (orgId: string, uri: string, version?: number) => {
    const qs = new URLSearchParams({ uri });
    if (version != null) qs.set("version", String(version));
    return call<{
      artifact: Artifact;
      version: Version;
      content: string;
      // True when content_type is binary (.docx/.pdf) and `content` is the
      // server-side extracted text rather than the raw blob.
      extracted: boolean;
    }>("GET", `/artifacts?${qs.toString()}`, { orgId });
  },
  create: (
    orgId: string,
    body: { uri: string; name: string; content_type: string; content?: string; content_b64?: string; summary?: string },
  ) => call<{ artifact: Artifact; version: number }>("POST", `/artifacts`, { orgId, body }),
  update: (orgId: string, uri: string, body: { content: string; summary?: string }) =>
    call<{ uri: string; version: number; previous_version: number }>(
      "PUT",
      `/artifacts?${new URLSearchParams({ uri }).toString()}`,
      { orgId, body },
    ),
  remove: (orgId: string, uri: string) =>
    call<{ uri: string; deleted_at: string }>(
      "DELETE",
      `/artifacts?${new URLSearchParams({ uri }).toString()}`,
      { orgId },
    ),
  move: (orgId: string, from_uri: string, to_uri: string) =>
    call<{ from_uri: string; to_uri: string; version: number; moved_at: string }>(
      "POST",
      `/artifacts/move`,
      { orgId, body: { from_uri, to_uri } },
    ),
  history: (orgId: string, uri: string) =>
    call<{ uri: string; versions: Version[] }>(
      "GET",
      `/artifacts/history?${new URLSearchParams({ uri }).toString()}`,
      { orgId },
    ),
  // Returns a Blob URL the browser can use directly in <img>, <embed>, etc.
  // Caller must URL.revokeObjectURL() when done. The returned URL points at
  // an in-memory blob, so the bytes are downloaded once and cached locally.
  blobUrl: async (orgId: string, uri: string): Promise<{ url: string; contentType: string; size: number }> => {
    const token = await (await import("@/lib/firebase")).auth!.currentUser!.getIdToken();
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
  all: (orgId: string, opts: { limit?: number; cursor?: number } = {}) => {
    const qs = new URLSearchParams();
    if (opts.limit) qs.set("limit", String(opts.limit));
    if (opts.cursor != null) qs.set("cursor", String(opts.cursor));
    const q = qs.toString();
    return call<{ edges: Edge[]; next_cursor: number | null }>(
      "GET",
      `/edges/all${q ? `?${q}` : ""}`,
      { orgId },
    );
  },
  forSource: (orgId: string, source: string, type?: string) => {
    const qs = new URLSearchParams({ source });
    if (type) qs.set("type", type);
    return call<{ edges: Edge[] }>("GET", `/edges?${qs.toString()}`, { orgId });
  },
  forTarget: (orgId: string, target: string, type?: string) => {
    const qs = new URLSearchParams({ target });
    if (type) qs.set("type", type);
    return call<{ edges: Edge[] }>("GET", `/edges?${qs.toString()}`, { orgId });
  },
  create: (orgId: string, body: { source_uri: string; target_uri: string; edge_type: string; summary?: string }) =>
    call<{ edge: Edge }>("POST", `/edges`, { orgId, body }),
  remove: (orgId: string, source: string, target: string, type: string) =>
    call<{ removed: boolean }>(
      "DELETE",
      `/edges?${new URLSearchParams({ source, target, type }).toString()}`,
      { orgId },
    ),
};

export const provenance = {
  list: (orgId: string, opts: { limit?: number } = {}) => {
    const qs = new URLSearchParams();
    if (opts.limit) qs.set("limit", String(opts.limit));
    const q = qs.toString();
    return call<{ provenance: ProvenanceRow[] }>(
      "GET",
      `/provenance${q ? `?${q}` : ""}`,
      { orgId },
    );
  },
  forUri: (orgId: string, uri: string) =>
    call<{ provenance: ProvenanceRow[] }>(
      "GET",
      `/provenance?${new URLSearchParams({ uri }).toString()}`,
      { orgId },
    ),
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
    call<ChatReply>("POST", `/chat`, { orgId, body: { messages } }),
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
    call<{ folders: FolderMetadata[] }>("GET", `/folders/metadata`, { orgId }),
  get: (orgId: string, path: string) =>
    call<{ folder: FolderMetadata }>(
      "GET",
      `/folders/metadata/${encodeURIComponent(path)}`,
      { orgId },
    ),
  upsert: (
    orgId: string,
    path: string,
    body: { description?: string; owner_actor?: string | null },
  ) =>
    call<{ folder: FolderMetadata }>(
      "PUT",
      `/folders/metadata/${encodeURIComponent(path)}`,
      { orgId, body },
    ),
  remove: (orgId: string, path: string) =>
    call<{ ok: boolean; removed_path: string }>(
      "DELETE",
      `/folders/metadata/${encodeURIComponent(path)}`,
      { orgId },
    ),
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
    call<{
      org_id: string;
      generated_at: string;
      workspace: { name: string; description?: string };
      artifact_count: number;
      edge_count: number;
      departments: Array<{ name: string; description?: string; artifact_count: number; folder_count: number }>;
    }>("GET", `/catalog`, { orgId }),
  dept: (orgId: string, dept: string) =>
    call<{
      org_id: string;
      dept: string;
      generated_at: string;
      metadata: { description?: string; owner_actor?: string; artifact_count: number; folder_count: number };
      folders: Array<{ path: string; name: string; description?: string; artifact_count: number; subfolder_count: number }>;
      artifacts: CatalogArtifactCard[];
    }>("GET", `/catalog/dept/${encodeURIComponent(dept)}`, { orgId }),
  folder: (orgId: string, path: string) =>
    call<{
      org_id: string;
      folder_path: string;
      generated_at: string;
      metadata: { description?: string; owner_actor?: string; artifact_count: number; direct_artifact_count: number };
      subfolders: Array<{ path: string; name: string; description?: string; artifact_count: number }>;
      artifacts: CatalogArtifactCard[];
    }>("GET", `/catalog/folder/${path.split("/").map(encodeURIComponent).join("/")}`, { orgId }),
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
  list: (orgId: string, opts: { actor_id?: string; pattern_prefix?: string } = {}) => {
    const qs = new URLSearchParams({ org_id: orgId });
    if (opts.actor_id) qs.set("actor_id", opts.actor_id);
    if (opts.pattern_prefix) qs.set("pattern_prefix", opts.pattern_prefix);
    return call<{ grants: Grant[] }>("GET", `/permissions?${qs.toString()}`);
  },
  create: (
    orgId: string,
    body: {
      actor_id?: string | null;
      agent_class?: string | null;
      artifact_pattern: string;
      operations: string[];
    },
  ) =>
    call<{ grant_id: number }>("POST", `/permissions`, {
      body: { ...body, org_id: orgId },
    }),
  remove: (id: number) =>
    call<{ ok: boolean; removed_id: number }>("DELETE", `/permissions/${encodeURIComponent(String(id))}`),
  effective: (orgId: string, actorId: string, op: "read" | "write" = "read") => {
    const qs = new URLSearchParams({ org_id: orgId, actor_id: actorId, op });
    return call<EffectiveAccess>("GET", `/permissions/effective?${qs.toString()}`);
  },
  explain: (actorId: string, uri: string, op: string) => {
    const qs = new URLSearchParams({ actor_id: actorId, uri, op });
    return call<{ allowed: boolean; reason: string; grant_id: number | null }>(
      "GET",
      `/permissions/explain?${qs.toString()}`,
    );
  },
};

export const workers = {
  list: (orgId: string) => call<{ workers: Worker[] }>("GET", `/workers`, { orgId }),
  operators: (orgId: string) =>
    call<{ operators: Worker[] }>("GET", `/operators`, { orgId }),
  agents: (orgId: string) =>
    call<{
      agents: Array<Worker & { invocations_24h: number; ok_24h: number; avg_latency_ms: number | null }>;
    }>("GET", `/agents`, { orgId }),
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
