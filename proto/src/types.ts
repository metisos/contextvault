export type CtxUri = string; // ctx://{org}/{domain}/{id}

export interface ParsedUri {
  org: string;
  domain: string;
  id: string;
}

export function parseUri(uri: string): ParsedUri {
  const m = uri.match(/^ctx:\/\/([^/]+)\/([^/]+)\/(.+)$/);
  if (!m) throw new Error(`invalid ctx:// URI: ${uri}`);
  return { org: m[1], domain: m[2], id: m[3] };
}

export function buildUri(p: ParsedUri): CtxUri {
  return `ctx://${p.org}/${p.domain}/${p.id}`;
}

export interface Artifact {
  uri: CtxUri;
  name: string;
  content_type: string;
  head_version: number;
  /** When the artifact was first created. Stable across version writes. */
  created_at: string;
  /** When the artifact was most recently modified (latest version write OR move
   *  OR soft-delete). Matches the latest version's created_at for new writes;
   *  legacy artifacts have this backfilled to MAX(version.created_at) per V7. */
  updated_at: string;
  deleted_at: string | null;
}

export interface Version {
  uri: CtxUri;
  version: number;
  author_id: string;
  summary: string;
  content_hash: string; // sha256 hex
  content_bytes: number;
  created_at: string;
}

export interface Actor {
  actor_id: string;
  actor_type: "human" | "agent" | "operator";
  name: string;
  agent_class: string | null;
}

export type Operation =
  | "read"
  | "write"
  // Granular artifact write-family ops (a broad "write" grant is a superset of
  // all of them — see proto/src/permissions_policy.ts).
  | "create"
  | "update_own"
  | "update_any"
  | "delete"
  | "move"
  | "suggest"
  | "approve"
  | "admin"
  | "edge_write"
  | "move_out"
  | "move_in";

export interface Grant {
  id: number;
  actor_id: string | null;
  agent_class: string | null;
  artifact_pattern: string;
  operations: Operation[];
  created_at: string;
}

// Proposed §6: typed edges
export interface Edge {
  source_uri: CtxUri;
  target_uri: CtxUri;
  edge_type: string;
  author_id: string;
  summary: string | null;
  created_at: string;
}

export interface ProvenanceRow {
  id: number;
  actor_id: string;
  operation: Operation;
  artifact_uri: CtxUri;
  version: number | null;
  downstream_uri: CtxUri | null;
  created_at: string;
}

export interface ChangeEvent {
  event_id: string;
  event_type:
    | "artifact.created"
    | "artifact.updated"
    | "artifact.deleted"
    | "artifact.moved"
    | "artifact.metadata_extracted"
    | "edge.created"
    | "edge.removed"
    | "folder.metadata_changed";
  artifact_uri?: CtxUri;
  source_uri?: CtxUri;
  target_uri?: CtxUri;
  // For artifact.moved, from_uri is the previous URI and to_uri is the new one.
  // (Distinct from source/target which name the endpoints of an edge.)
  from_uri?: CtxUri;
  to_uri?: CtxUri;
  edge_type?: string;
  version?: number;
  previous_version?: number;
  author_id: string;
  summary?: string;
  created_at: string;
  // For folder.metadata_changed: which folder path
  folder_path?: string;
}
