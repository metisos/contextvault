// Shared types between browser and server-side route handlers.
// Mirrors the daemon's response shapes.

/** Personal = a user's solo "me" workspace (auto-bootstrapped on first sign-in,
 * single-member, no invites surfaced).  Organization = the shared/team
 * workspace (the existing pattern, supports invites + multi-owner).  Demo =
 * the public read-only "Helios Robotics" sample.  Agent = a Digital Operator's
 * own scratch space; the operator is the primary writer, the human owner gets
 * read-only by default. The same schema underneath; the distinction is UX,
 * auto-bootstrap behavior, and which actor type owns/writes. */
export type WorkspaceType = "personal" | "organization" | "demo" | "agent";

export interface Org {
  id: string;
  userId: string;
  name: string;
  description?: string;
  isDemo?: boolean;
  /** Default "organization" for legacy workspaces; one "personal" per user;
   * "agent" workspaces are created from agentpattern when a DO opts in to
   * having its own notes/decisions store. */
  workspace_type?: WorkspaceType;
  /** For workspace_type === "agent": the operator's actor_id. The operator
   * is the primary writer; member-management UI is hidden client-side. */
  ownerActorId?: string;
  createdAt?: string;
  updatedAt?: string;
  // Company context — admin-edited prose injected into the agent's system prompt.
  aboutMission?: string;
  voiceConventions?: string;
  glossary?: string;
  extraMarkdown?: string;
  // Set by /api/orgs/list when the caller is included in the workspace's
  // members subcollection. Drives owner/member UI affordances on the client.
  myRole?: MemberRole;
}

// Team Members — humans + agents + operators all live under
// workspaces/{orgId}/members/{memberId}. Humans use uid as memberId,
// agents/operators use their actor_id.
export type MemberRole = "owner" | "member";
export type MemberType = "human" | "agent" | "operator";

export interface Member {
  /** uid for humans, actor_id for agents/operators */
  memberId: string;
  member_type: MemberType;
  role: MemberRole;
  email?: string;
  display_name?: string;
  added_by: string;
  added_at: string;
  /** Points at workspaces/{orgId}/apiKeys/{keyId} for agents/operators. */
  api_key_id?: string;
}

export interface Invite {
  /** The opaque URL-safe token; also the Firestore doc id. */
  token: string;
  email: string;
  role: MemberRole;
  invited_by: string;
  invited_by_name?: string;
  invited_at: string;
  expires_at: string;
  accepted_at?: string;
  accepted_by?: string;
}

// API keys for headless agents/operators. The raw token (cv_...) is shown
// exactly once at creation time and hashed at rest. Subsequent reads only
// surface the prefix + metadata.
export interface ApiKeyGrant {
  // "read" | "write" are the legacy ops the create form emits; the permissions
  // editor also persists granular ops. A bare "write" is downgraded by the
  // daemon to create + revise-own for agents.
  op: "read" | "write" | "create" | "update_own" | "update_any" | "delete" | "move";
  pattern: string;
}

/** Toggleable agent capabilities surfaced by the permissions editor. */
export interface AgentCapabilities {
  read: boolean;
  create: boolean;
  update_own: boolean;
  update_any: boolean;
  delete: boolean;
  move: boolean;
}

/** Response shape of GET/PATCH /agent-permissions/:actorId. */
export interface AgentPermissions {
  actor_id: string;
  name: string;
  actor_type: string;
  pattern: string;
  capabilities: AgentCapabilities;
}

/** Where this key was minted. Lets the admin UI group connections by app and
 * lets us reason about cross-app integrations (e.g. "revoke all MetisOS"). */
export type ApiKeySource = "dashboard" | "cli" | "metisos" | "self-host";

export interface ApiKey {
  id: string;
  /** actor_id that this key authenticates as. For agents/operators this is
   * a fresh id; for CLI sessions (member_type='human') it's the user's uid. */
  actor_id: string;
  /** Human label, e.g. "production-curator" or "Christian — laptop". */
  name: string;
  /** Distinguishes user CLI sessions ('human') from agents/operators. */
  member_type: "human" | "agent" | "operator";
  /** First 12 chars (e.g. "cv_abc12345…") for display. Never the full token. */
  prefix: string;
  grants: ApiKeyGrant[];
  created_by: string;
  created_at: string;
  last_used_at?: string;
  expires_at?: string;
  revoked: boolean;
  /** Origin app that minted the key. Defaults to "dashboard" for keys
   * created before this field existed (see backfill script). */
  source: ApiKeySource;
}

export interface Artifact {
  uri: string;
  name: string;
  content_type: string;
  head_version: number;
  created_at: string;
  deleted_at: string | null;
}

export interface Edge {
  source_uri: string;
  target_uri: string;
  edge_type: string;
  author_id: string;
  summary: string | null;
  created_at: string;
}

export type Op = "read" | "write" | "admin" | "edge_write" | "move_out" | "move_in";

export interface Grant {
  id: number;
  actor_id: string | null;
  agent_class: string | null;
  artifact_pattern: string;
  operations: Op[];
  created_at: string;
}

export interface ProvenanceRow {
  actor_id: string;
  operation: "read" | "write" | "edge_write" | "move_out" | "move_in";
  artifact_uri: string;
  version?: number | null;
  created_at: string;
}

export interface Worker {
  actor_id: string;
  actor_type: "human" | "agent" | "operator";
  name: string;
  agent_class: string | null;
  description: string | null;
  watch_pattern: string | null;
  last_seen_at: string | null;
  created_at: string;
  online: boolean | null;
  /**
   * Built-in system actor (e.g. the MetisOS chat assistant). Their grants are
   * auto-provisioned per workspace by the daemon; the admin UI surfaces a
   * "system" badge and disables revoke to prevent accidental lockouts.
   */
  is_system?: boolean;
}

export interface Version {
  version: number;
  author_id: string;
  summary: string;
  content_hash: string;
  content_bytes: number;
  created_at: string;
}

export interface ChangeEvent {
  event_id: string;
  event_type:
    | "artifact.created"
    | "artifact.updated"
    | "artifact.deleted"
    | "artifact.moved"
    | "edge.created"
    | "edge.removed";
  artifact_uri?: string;
  source_uri?: string;
  target_uri?: string;
  // For artifact.moved: from_uri = previous URI, to_uri = new URI.
  from_uri?: string;
  to_uri?: string;
  edge_type?: string;
  version?: number;
  previous_version?: number;
  author_id: string;
  summary?: string;
  created_at: string;
}

// Parsed pieces of a ctx:// URI: ctx://{workspace_id}/{dept}/{folders*}/{slug}
export interface ParsedUri {
  workspace_id: string;
  dept: string;
  folders: string[];
  slug: string;
  folder_path: string; // dept/folders.../  (without slug)
}

// Lightweight glob matcher for the patterns the admin UI generates.
// Mirrors the daemon's `minimatch` semantics for the small subset we emit:
//   `**` matches any sequence (including slashes)
//   `*`  matches one path segment
//   plain text matches literally
// Used for the DetailPanel's "Who has access" view so we don't need a server
// round-trip per actor. Daemon `can()` is still authoritative.
export function matchUriPattern(pattern: string, uri: string): boolean {
  const stripCtx = (s: string) => s.replace(/^ctx:\/\//, "");
  const p = stripCtx(pattern);
  const u = stripCtx(uri);
  // Escape regex specials except `*`, then translate ** and *
  let re = "";
  let i = 0;
  while (i < p.length) {
    const c = p[i];
    if (c === "*") {
      if (p[i + 1] === "*") {
        re += ".*";
        i += 2;
        // consume an optional trailing /
        if (p[i] === "/") i++;
        // allow empty trailing path
        if (re.endsWith(".*")) re = re.slice(0, -2) + "(?:.*)?";
      } else {
        re += "[^/]*";
        i += 1;
      }
    } else if (".+?^$()[]{}|\\".includes(c)) {
      re += "\\" + c;
      i += 1;
    } else {
      re += c;
      i += 1;
    }
  }
  return new RegExp("^" + re + "$").test(u);
}

export function parseCtxUri(uri: string): ParsedUri | null {
  const m = uri.match(/^ctx:\/\/([^/]+)\/(.+)$/);
  if (!m) return null;
  const [, workspace_id, rest] = m;
  const parts = rest.split("/").filter(Boolean);
  if (parts.length < 2) return null;
  const slug = parts[parts.length - 1];
  const dept = parts[0];
  const folders = parts.slice(1, -1);
  const folder_path = parts.slice(0, -1).join("/");
  return { workspace_id, dept, folders, slug, folder_path };
}
